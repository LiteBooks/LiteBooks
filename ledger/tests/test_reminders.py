"""Credit card payment reminders: due dates, scheduling, delivery, and the API.

All names, amounts, and webhook URLs here are fictional.
"""

import json
from datetime import date, datetime, time
from decimal import Decimal
from io import StringIO
from unittest import mock
from zoneinfo import ZoneInfo

from django.core.management import call_command
from django.test import TestCase, override_settings
from django.urls import reverse

from ledger import reminders
from ledger.models import Account, CardReminder, NotificationChannel, ReminderDelivery, ReminderSchedulerState, UserProfile
from ledger.services import create_entry
from ledger.sync import record_statement_balance

from .test_mcp import make_user


LA = ZoneInfo("America/Los_Angeles")
DISCORD_URL = "https://discord.com/api/webhooks/123/sample-token-abcd"


def at(year, month, day, hour=0, minute=0):
    return datetime(year, month, day, hour, minute, tzinfo=LA)


@override_settings(TIME_ZONE="America/Los_Angeles")
class ReminderTestCase(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.admin = make_user("admin", UserProfile.Role.ADMIN)
        cls.bookkeeper = make_user("books", UserProfile.Role.BOOKKEEPER)
        cls.viewer = make_user("viewer", UserProfile.Role.VIEWER)
        cls.bank = Account.objects.create(code="1000", name="Checking", type=Account.Type.ASSET, subtype=Account.Subtype.BANK)
        cls.card = Account.objects.create(code="2100", name="Sample Visa", type=Account.Type.LIABILITY, subtype=Account.Subtype.CREDIT_CARD)
        cls.software = Account.objects.create(code="6100", name="Software", type=Account.Type.EXPENSE, subtype=Account.Subtype.OPERATING_EXPENSE)
        cls.discord = NotificationChannel.objects.create(name="#finance", kind=NotificationChannel.Kind.DISCORD, url=DISCORD_URL)

    def make_reminder(self, due_day=15, days_before=(3,), remind_at=time(9, 0), channels=None):
        reminder = CardReminder.objects.create(account=self.card, due_day=due_day, days_before=list(days_before), remind_at=remind_at)
        reminder.channels.set(channels or [self.discord])
        return reminder

    def run_at(self, when):
        with mock.patch("ledger.reminders._post") as post:
            deliveries = reminders.run_reminders(now=when)
        return deliveries, post


class DueDateTests(ReminderTestCase):
    def test_a_recurring_due_day_is_clamped_to_short_months(self):
        reminder = self.make_reminder(due_day=31)
        dates = [day for day, _ in reminders.due_dates_between(reminder, date(2027, 1, 1), date(2027, 4, 30))]
        self.assertEqual(dates, [date(2027, 1, 31), date(2027, 2, 28), date(2027, 3, 31), date(2027, 4, 30)])

    def test_a_statement_due_date_replaces_the_recurring_date_of_that_cycle(self):
        reminder = self.make_reminder(due_day=15)
        statement = record_statement_balance(account=self.card, statement_end_date=date(2027, 1, 20), statement_ending_balance=Decimal("250.00"), payment_due_date=date(2027, 2, 17))
        found = reminders.due_dates_between(reminder, date(2027, 1, 1), date(2027, 3, 31))
        self.assertEqual(found, [(date(2027, 1, 15), None), (date(2027, 2, 17), statement), (date(2027, 3, 15), None)])

    def test_statement_due_dates_alone_work_without_a_due_day(self):
        reminder = self.make_reminder(due_day=None)
        record_statement_balance(account=self.card, statement_end_date=date(2027, 1, 20), statement_ending_balance=Decimal("250.00"), payment_due_date=date(2027, 2, 17))
        self.assertEqual([day for day, _ in reminders.due_dates_between(reminder, date(2027, 1, 1), date(2027, 3, 31))], [date(2027, 2, 17)])


class SchedulerTests(ReminderTestCase):
    def test_nothing_is_sent_before_the_reminder_time(self):
        self.make_reminder()
        deliveries, post = self.run_at(at(2027, 1, 12, 8, 59))
        self.assertEqual(deliveries, [])
        post.assert_not_called()

    def test_a_reminder_is_posted_once_at_its_time(self):
        create_entry(entry_date=date(2027, 1, 3), description="Sample software", user=self.bookkeeper, lines=[
            {"account": self.software, "debit": Decimal("42.50"), "credit": 0},
            {"account": self.card, "debit": 0, "credit": Decimal("42.50")},
        ])
        self.make_reminder()
        deliveries, post = self.run_at(at(2027, 1, 12, 9, 0))
        self.assertEqual([item.status for item in deliveries], ["sent"])
        url, body, content_type = post.call_args.args[:3]
        self.assertEqual((url, content_type), (DISCORD_URL, "application/json"))
        payload = json.loads(body)
        self.assertEqual(payload["content"], "💳 **Sample Visa** payment due **Fri, Jan 15** (in 3 days)\nBalance owed on the books: $42.50")
        self.assertEqual(payload["allowed_mentions"], {"parse": []})
        _, post = self.run_at(at(2027, 1, 12, 9, 5))
        post.assert_not_called()
        self.discord.refresh_from_db()
        self.assertIsNotNone(self.discord.last_sent_at)
        self.assertIsNotNone(ReminderSchedulerState.load().last_run_at)

    def test_discord_and_ntfy_show_the_litebooks_icon_unless_turned_off(self):
        ntfy = NotificationChannel.objects.create(name="Phones", kind=NotificationChannel.Kind.NTFY, url="https://ntfy.sh/sample-topic")
        self.make_reminder(channels=[self.discord, ntfy])
        with override_settings(LITEBOOKS_NOTIFICATION_ICON_URL="https://example.com/icon.png"):
            _, post = self.run_at(at(2027, 1, 12, 9, 0))
        calls = {call.args[0]: call.args for call in post.call_args_list}
        self.assertEqual(json.loads(calls[DISCORD_URL][1])["avatar_url"], "https://example.com/icon.png")
        self.assertEqual(calls[ntfy.url][3]["Icon"], "https://example.com/icon.png")
        with override_settings(LITEBOOKS_NOTIFICATION_ICON_URL=""), mock.patch("ledger.reminders._post") as post:
            reminders.send_test(self.discord)
            reminders.send_test(ntfy)
        self.assertNotIn("avatar_url", json.loads(post.call_args_list[0].args[1]))
        self.assertNotIn("Icon", post.call_args_list[1].args[3])

    def test_the_message_uses_the_statement_balance_and_minimum(self):
        self.make_reminder(due_day=None, days_before=(0,))
        record_statement_balance(account=self.card, statement_end_date=date(2027, 1, 20), statement_ending_balance=Decimal("1234.56"), payment_due_date=date(2027, 2, 17), minimum_payment=Decimal("35.00"))
        _, post = self.run_at(at(2027, 2, 17, 9, 0))
        self.assertEqual(json.loads(post.call_args.args[1])["content"], "💳 **Sample Visa** payment due **Wed, Feb 17** (today)\nStatement balance $1,234.56 · minimum $35.00")

    def test_after_downtime_only_the_latest_missed_reminder_is_sent(self):
        reminder = self.make_reminder(days_before=(5, 1))
        deliveries, post = self.run_at(at(2027, 1, 14, 12, 0))
        self.assertEqual(post.call_count, 1)
        self.assertEqual(deliveries[0].days_before, 1)
        self.assertEqual(dict(reminder.deliveries.values_list("days_before", "status")), {5: "skipped", 1: "sent"})
        _, post = self.run_at(at(2027, 1, 14, 12, 1))
        post.assert_not_called()

    def test_nothing_is_sent_once_the_due_date_has_passed(self):
        self.make_reminder()
        _, post = self.run_at(at(2027, 1, 16, 9, 0))
        post.assert_not_called()

    def test_each_channel_gets_its_own_delivery(self):
        ntfy = NotificationChannel.objects.create(name="Phones", kind=NotificationChannel.Kind.NTFY, url="https://ntfy.sh/sample-topic")
        self.make_reminder(channels=[self.discord, ntfy])
        deliveries, post = self.run_at(at(2027, 1, 12, 9, 0))
        self.assertEqual(len(deliveries), 2)
        ntfy_call = next(call for call in post.call_args_list if call.args[0] == ntfy.url)
        self.assertEqual(ntfy_call.args[2], "text/plain; charset=utf-8")
        self.assertEqual(ntfy_call.args[3]["Title"], "Sample Visa payment due in 3 days")
        self.assertTrue(ntfy_call.args[1].decode().startswith("💳 Sample Visa payment due Fri, Jan 15"))

    def test_inactive_reminders_cards_and_channels_send_nothing(self):
        reminder = self.make_reminder()
        reminder.is_active = False
        reminder.save()
        self.assertEqual(self.run_at(at(2027, 1, 12, 9, 0))[0], [])
        reminder.is_active = True
        reminder.save()
        NotificationChannel.objects.filter(pk=self.discord.pk).update(is_active=False)
        self.assertEqual(self.run_at(at(2027, 1, 12, 9, 0))[0], [])

    def test_a_failed_post_is_retried_after_a_backoff_and_then_succeeds(self):
        reminder = self.make_reminder()
        with mock.patch("ledger.reminders._post", side_effect=reminders.NotificationError("HTTP 500")):
            reminders.run_reminders(now=at(2027, 1, 12, 9, 0))
        delivery = reminder.deliveries.get()
        self.assertEqual((delivery.status, delivery.attempts, delivery.error), ("failed", 1, "HTTP 500"))
        self.discord.refresh_from_db()
        self.assertEqual(self.discord.last_error, "HTTP 500")
        ReminderDelivery.objects.filter(pk=delivery.pk).update(updated_at=at(2027, 1, 12, 9, 0))
        _, post = self.run_at(at(2027, 1, 12, 9, 1))
        post.assert_not_called()  # still backing off
        _, post = self.run_at(at(2027, 1, 12, 9, 6))
        post.assert_called_once()
        delivery.refresh_from_db()
        self.assertEqual((delivery.status, delivery.attempts), ("sent", 2))

    def test_http_errors_report_the_service_message_not_an_html_page(self):
        from email.message import Message
        from io import BytesIO
        from urllib.error import HTTPError

        def error(content_type, body):
            headers = Message()
            headers["Content-Type"] = content_type
            return HTTPError("https://discord.com/api/webhooks/1/x", 404, "Not Found", headers, BytesIO(body))

        self.assertEqual(reminders._http_error_text(error("application/json", b'{"message": "Unknown Webhook", "code": 10015}')), "HTTP 404 Not Found: Unknown Webhook")
        self.assertEqual(reminders._http_error_text(error("text/html", b"<!doctype html><html>" + b"x" * 5000)), "HTTP 404 Not Found")

    def test_the_command_runs_one_pass(self):
        self.make_reminder()
        out = StringIO()
        with mock.patch("ledger.reminders._post"), mock.patch("django.utils.timezone.now", return_value=at(2027, 1, 12, 9, 0)):
            call_command("send_reminders", stdout=out)
        self.assertIn("Reminder sent", out.getvalue())


class ApiTests(ReminderTestCase):
    def post(self, user, name, args, body):
        self.client.force_login(user)
        return self.client.post(reverse(name, args=args), json.dumps(body), content_type="application/json")

    def test_a_bookkeeper_sets_a_card_reminder(self):
        response = self.post(self.bookkeeper, "api-account-reminder", [self.card.pk], {"due_day": "15", "days_before": "1, 5, 1", "remind_at": "08:30", "channels": [self.discord.pk]})
        self.assertEqual(response.status_code, 200, response.content)
        reminder = CardReminder.objects.get(account=self.card)
        self.assertEqual((reminder.due_day, reminder.days_before, reminder.remind_at), (15, [5, 1], time(8, 30)))
        self.assertEqual(response.json()["reminder"]["channels"], [self.discord.pk])
        detail = self.client.get(reverse("api-account", args=[self.card.pk])).json()
        self.assertEqual(detail["reminder"]["remind_at"], "08:30")

    def test_reminder_validation(self):
        cases = [
            (self.bank.pk, {"due_day": 15, "days_before": "3", "channels": [self.discord.pk]}, "account"),
            (self.card.pk, {"due_day": 32, "days_before": "3", "channels": [self.discord.pk]}, "due_day"),
            (self.card.pk, {"due_day": 15, "days_before": "3, 45", "channels": [self.discord.pk]}, "days_before"),
            (self.card.pk, {"due_day": 15, "days_before": "soon", "channels": [self.discord.pk]}, "days_before"),
            (self.card.pk, {"due_day": 15, "days_before": "3", "channels": []}, "channels"),
            (self.card.pk, {"due_day": 15, "days_before": "3", "remind_at": "9am", "channels": [self.discord.pk]}, "remind_at"),
        ]
        for account_id, body, field in cases:
            with self.subTest(field=field, body=body):
                response = self.post(self.bookkeeper, "api-account-reminder", [account_id], body)
                self.assertEqual(response.status_code, 400)
                self.assertIn(field, response.json()["fields"])

    def test_viewers_cannot_set_reminders(self):
        response = self.post(self.viewer, "api-account-reminder", [self.card.pk], {"due_day": 15, "days_before": "3", "channels": [self.discord.pk]})
        self.assertEqual(response.status_code, 403)

    def test_channels_are_listed_with_masked_urls_and_changed_only_by_admins(self):
        self.client.force_login(self.bookkeeper)
        listed = self.client.get(reverse("api-notification-channels")).json()
        self.assertEqual(listed["channels"][0]["url_hint"], "https://discord.com/…abcd")
        self.assertNotIn("sample-token", json.dumps(listed))
        self.assertEqual(self.post(self.bookkeeper, "api-notification-channels", [], {"name": "x", "kind": "discord", "url": DISCORD_URL}).status_code, 403)
        created = self.post(self.admin, "api-notification-channels", [], {"name": "Ops", "kind": "slack", "url": "https://hooks.slack.com/services/T0/B0/sample"})
        self.assertEqual(created.status_code, 201, created.content)

    def test_channel_urls_must_match_their_type(self):
        cases = [("discord", "https://example.com/hook"), ("discord", "http://discord.com/api/webhooks/1/x"), ("slack", "https://example.com/x"), ("ntfy", "ftp://ntfy.sh/x"), ("webhook", "not a url")]
        for kind, url in cases:
            with self.subTest(kind=kind, url=url):
                response = self.post(self.admin, "api-notification-channels", [], {"name": "x", "kind": kind, "url": url})
                self.assertEqual(response.status_code, 400)
                self.assertIn("url", response.json()["fields"])

    def test_editing_a_channel_keeps_its_url_when_none_is_given(self):
        response = self.post(self.admin, "api-notification-channel", [self.discord.pk], {"name": "#bills", "kind": "discord", "is_active": False})
        self.assertEqual(response.status_code, 200, response.content)
        self.discord.refresh_from_db()
        self.assertEqual((self.discord.name, self.discord.url, self.discord.is_active), ("#bills", DISCORD_URL, False))

    def test_sending_a_test_message(self):
        with mock.patch("ledger.reminders._post") as post:
            response = self.post(self.admin, "api-notification-channel-test", [self.discord.pk], {})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(json.loads(post.call_args.args[1])["content"], "✅ LiteBooks can post payment reminders here.")
        with mock.patch("ledger.reminders._post", side_effect=reminders.NotificationError("HTTP 404: Unknown Webhook")):
            response = self.post(self.admin, "api-notification-channel-test", [self.discord.pk], {})
        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.json()["channel"]["last_error"], "HTTP 404: Unknown Webhook")

    def test_card_statements_take_a_due_date_and_minimum_but_bank_statements_do_not(self):
        response = self.post(self.bookkeeper, "api-account-statements", [self.card.pk], {"statement_end_date": "2027-01-20", "statement_ending_balance": "300.00", "payment_due_date": "2027-02-17", "minimum_payment": "25.00"})
        self.assertEqual(response.status_code, 201, response.content)
        self.assertEqual(response.json()["sync"]["latest_statement"], {"statement_end_date": "2027-01-20", "statement_ending_balance": "300.00", "payment_due_date": "2027-02-17", "minimum_payment": "25.00"})
        response = self.post(self.bookkeeper, "api-account-statements", [self.bank.pk], {"statement_end_date": "2027-01-20", "statement_ending_balance": "300.00", "payment_due_date": "2027-02-17"})
        self.assertEqual(response.status_code, 400)
        response = self.post(self.bookkeeper, "api-account-statements", [self.card.pk], {"statement_end_date": "2027-01-20", "statement_ending_balance": "300.00", "payment_due_date": "2027-01-10"})
        self.assertIn("payment_due_date", response.json()["fields"])
