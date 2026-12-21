"""Statement import reminders: schedules, status, MCP, and the API.

All names, amounts, and webhook URLs here are fictional.
"""

from datetime import date, datetime
from decimal import Decimal
from unittest import mock
from zoneinfo import ZoneInfo

from django.test import override_settings
from django.urls import reverse

from ledger import import_reminders
from ledger.models import Account, ApiToken, AuditEvent, ImportReminder, UserProfile
from ledger.services import create_entry
from ledger.sync import mark_synced

from .test_mcp import McpTestCase, make_user


LA = ZoneInfo("America/Los_Angeles")
D = date.fromisoformat


def at(year, month, day, hour=12, minute=0):
    return datetime(year, month, day, hour, minute, tzinfo=LA)


@override_settings(TIME_ZONE="America/Los_Angeles")
class ImportReminderTestCase(McpTestCase):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.sample_card = Account.objects.create(code="2110", name="Sample Card", type=Account.Type.LIABILITY, subtype=Account.Subtype.CREDIT_CARD)
        cls.petty = Account.objects.create(code="1020", name="Sample Petty Cash", type=Account.Type.ASSET, subtype=Account.Subtype.CASH)

    def monthly(self, account=None, day=6, grace=3, **extra):
        return ImportReminder.objects.create(account=account or self.sample_card, schedule=ImportReminder.Schedule.MONTHLY, day_of_month=day, grace_days=grace, **extra)

    def every(self, account=None, days=30, grace=3, **extra):
        return ImportReminder.objects.create(account=account or self.sample_card, schedule=ImportReminder.Schedule.EVERY_N_DAYS, every_days=days, grace_days=grace, **extra)

    def spend(self, day, account=None, amount="12.00"):
        account = account or self.sample_card
        return create_entry(entry_date=D(day), description="Sample charge", user=self.user, lines=[
            {"account": self.software, "debit": Decimal(amount), "credit": 0, "owner": None},
            {"account": account, "debit": 0, "credit": Decimal(amount), "owner": None},
        ])

    def synced(self, day, account=None, hour=12):
        y, m, d = map(int, day.split("-"))
        mark_synced(account or self.sample_card, at(y, m, d, hour))

    def status(self, day, account=None):
        item = import_reminders.evaluate(account or self.sample_card, D(day))
        return item and item["status"]

    def item(self, day, account=None):
        return import_reminders.evaluate(account or self.sample_card, D(day))


class MonthlyScheduleTests(ImportReminderTestCase):
    def setUp(self):
        super().setUp()
        self.spend("2026-02-03")
        self.synced("2026-02-03")
        self.monthly()

    def test_acceptance_due_on_the_day_and_overdue_after_grace(self):
        self.assertEqual(self.status("2026-03-06"), "due")
        self.assertEqual(self.status("2026-03-08"), "due")
        self.assertEqual(self.status("2026-03-09"), "overdue")
        item = self.item("2026-03-06")
        self.assertEqual((item["due_date"], item["overdue_on"], item["days_behind"], item["suggested_start_date"]), (D("2026-03-06"), D("2026-03-09"), 31, D("2026-02-04")))

    def test_acceptance_an_import_clears_it(self):
        self.spend("2026-03-05")
        self.synced("2026-03-09")
        self.assertEqual(self.status("2026-03-09"), "ok")

    def test_acceptance_an_import_with_zero_new_rows_clears_it(self):
        row = {"date": "2026-02-03", "description": "Sample charge", "amount": "-12.00", "category_account_id": self.software.pk}
        with mock.patch("django.utils.timezone.now", return_value=at(2026, 3, 1)):
            first = self.call("import_transactions", statement_account_id=self.sample_card.pk, rows=[row], dry_run=False)["structuredContent"]
        self.assertEqual(first["counts"]["posted"], 1)
        self.assertEqual(self.status("2026-03-09"), "overdue")
        with mock.patch("django.utils.timezone.now", return_value=at(2026, 3, 9)):
            again = self.call("import_transactions", statement_account_id=self.sample_card.pk, rows=[row], dry_run=False)["structuredContent"]
        self.assertEqual(again["counts"].get("posted"), 0)
        self.assertEqual(self.status("2026-03-09"), "ok")

    def test_an_import_on_the_schedule_day_counts(self):
        self.synced("2026-03-06", hour=8)
        self.assertEqual(self.status("2026-03-06"), "ok")
        self.assertEqual(self.item("2026-03-06")["due_date"], D("2026-04-06"))
        self.assertEqual(self.status("2026-04-06"), "due")

class MonthEdgeTests(ImportReminderTestCase):
    def test_day_31_in_a_30_day_month_is_the_30th(self):
        self.synced("2026-03-31")
        self.monthly(day=31)
        self.assertEqual(self.status("2026-04-29"), "ok")
        self.assertEqual(self.item("2026-04-30")["due_date"], D("2026-04-30"))
        self.assertEqual(self.status("2026-04-30"), "due")

    def test_february_and_leap_years(self):
        self.synced("2027-01-31")
        self.monthly(day=30)
        self.assertEqual(self.item("2027-02-28")["due_date"], D("2027-02-28"))
        self.assertEqual(self.item("2027-03-01")["due_date"], D("2027-02-28"))
        self.assertEqual(self.import_reminders_due_date("2028-02-28"), D("2028-01-30"))
        self.assertEqual(self.import_reminders_due_date("2028-02-29"), D("2028-02-29"))

    def import_reminders_due_date(self, day):
        return import_reminders.latest_monthly_date(D(day), 30)

    def test_january_looks_back_to_december(self):
        self.assertEqual(import_reminders.latest_monthly_date(D("2027-01-03"), 6), D("2026-12-06"))


class EveryNDaysTests(ImportReminderTestCase):
    def test_due_n_days_after_the_last_import(self):
        self.synced("2026-03-01")
        self.every(days=14, grace=2)
        self.assertEqual(self.status("2026-03-14"), "ok")
        self.assertEqual(self.status("2026-03-15"), "due")
        self.assertEqual(self.status("2026-03-17"), "overdue")

    def test_defaults_apply_without_a_saved_row(self):
        self.synced("2026-03-01")
        self.assertEqual(self.status("2026-03-30"), "ok")
        self.assertEqual(self.status("2026-03-31"), "due")
        self.assertEqual(self.status("2026-04-03"), "overdue")
        self.assertFalse(ImportReminder.objects.exists())


class NeverSyncedAndScopeTests(ImportReminderTestCase):
    def test_never_synced_is_due_not_overdue(self):
        self.assertEqual(self.status("2026-03-01"), "due")
        self.assertEqual(self.status("2026-09-01"), "due")
        self.monthly()
        self.assertEqual(self.status("2026-09-01"), "due")
        self.assertIsNone(self.item("2026-09-01")["suggested_start_date"])

    def test_acceptance_disabled_accounts_never_appear(self):
        self.every(reminder_enabled=False)
        self.assertIsNone(self.item("2026-03-01"))
        listed = {item["account"].pk for item in import_reminders.all_reminders(D("2026-03-01"))}
        self.assertNotIn(self.sample_card.pk, listed)
        self.assertIn(self.bank.pk, listed)

    def test_inactive_accounts_are_excluded(self):
        Account.objects.filter(pk=self.sample_card.pk).update(is_active=False)
        self.sample_card.refresh_from_db()
        self.assertIsNone(self.item("2026-03-01"))
        self.assertNotIn(self.sample_card.pk, [item["account"].pk for item in import_reminders.all_reminders(D("2026-03-01"))])

    def test_cash_is_off_by_default_but_can_be_turned_on(self):
        self.assertIsNone(self.item("2026-03-01", self.petty))
        self.every(account=self.petty)
        self.assertEqual(self.status("2026-03-01", self.petty), "due")

    def test_other_accounts_never_get_reminders(self):
        self.assertIsNone(import_reminders.evaluate(self.software, D("2026-03-01")))


@override_settings(TIME_ZONE="America/Los_Angeles")
class TimeZoneTests(ImportReminderTestCase):
    def test_today_is_the_app_time_zone_date(self):
        self.synced("2026-02-03")
        self.monthly()
        utc_morning = datetime(2026, 3, 6, 7, 0, tzinfo=ZoneInfo("UTC"))  # still March 5 in Los Angeles
        self.assertEqual(import_reminders.today_local(utc_morning), D("2026-03-05"))
        with mock.patch("django.utils.timezone.now", return_value=utc_morning):
            listed = self.call("list_import_reminders")["structuredContent"]
        self.assertEqual(listed["as_of"], "2026-03-05")

    def test_the_sync_date_is_read_in_the_app_time_zone(self):
        mark_synced(self.sample_card, datetime(2026, 3, 6, 6, 0, tzinfo=ZoneInfo("UTC")))  # March 5, 10pm in Los Angeles
        self.monthly()
        self.assertEqual(self.status("2026-03-06"), "due")


class McpTests(ImportReminderTestCase):
    def setUp(self):
        super().setUp()
        self.spend("2026-02-03")
        self.synced("2026-02-03")
        self.monthly()

    def test_list_import_reminders_reports_each_account(self):
        result = self.call("list_import_reminders", as_of="2026-03-09")
        self.assertFalse(result["isError"], result)
        rows = {row["account_id"]: row for row in result["structuredContent"]["accounts"]}
        card = rows[self.sample_card.pk]
        self.assertEqual({key: card[key] for key in ("name", "type", "status", "due_date", "overdue_on", "last_transaction_date", "days_behind", "suggested_start_date")}, {
            "name": "Sample Card", "type": "credit_card", "status": "overdue", "due_date": "2026-03-06", "overdue_on": "2026-03-09",
            "last_transaction_date": "2026-02-03", "days_behind": 34, "suggested_start_date": "2026-02-04",
        })
        self.assertTrue(card["last_synced_at"].startswith("2026-02-03"))
        self.assertEqual(rows[self.bank.pk]["status"], "due")

    def test_viewers_can_list_but_not_set(self):
        _, viewer = ApiToken.issue(user=make_user("viewer", UserProfile.Role.VIEWER), name="read only")
        names = self.tool_names(viewer)
        self.assertIn("list_import_reminders", names)
        self.assertNotIn("set_import_reminder", names)

    def test_set_import_reminder_sets_the_expected_statement_day(self):
        result = self.call("set_import_reminder", account_id=self.bank.pk, schedule="monthly", day_of_month=6, grace_days=2)
        self.assertFalse(result["isError"], result)
        saved = ImportReminder.objects.get(account=self.bank)
        self.assertEqual((saved.schedule, saved.day_of_month, saved.grace_days, saved.updated_by), ("monthly", 6, 2, self.user))
        self.assertEqual(result["structuredContent"]["day_of_month"], 6)
        self.assertTrue(AuditEvent.objects.filter(object_type="ledger.ImportReminder", action="created").exists())
        rows = {row["account_id"]: row for row in self.call("list_import_reminders", as_of="2026-03-08")["structuredContent"]["accounts"]}
        self.assertEqual((rows[self.bank.pk]["due_date"], rows[self.bank.pk]["overdue_on"]), ("2026-03-06", None))

    def test_set_import_reminder_changes_only_what_is_passed(self):
        self.call("set_import_reminder", account_id=self.sample_card.pk, grace_days=5)
        saved = ImportReminder.objects.get(account=self.sample_card)
        self.assertEqual((saved.schedule, saved.day_of_month, saved.grace_days), ("monthly", 6, 5))
        self.call("set_import_reminder", account_id=self.sample_card.pk, schedule="every_n_days", every_days=14)
        saved.refresh_from_db()
        self.assertEqual((saved.schedule, saved.every_days, saved.grace_days), ("every_n_days", 14, 5))
        self.call("set_import_reminder", account_id=self.sample_card.pk, reminder_enabled=False)
        self.assertNotIn(self.sample_card.pk, [row["account_id"] for row in self.call("list_import_reminders", as_of="2026-03-09")["structuredContent"]["accounts"]])

    def test_set_import_reminder_refuses_bad_input(self):
        self.assertIn("day_of_month is required", self.call("set_import_reminder", account_id=self.bank.pk, schedule="monthly")["content"][0]["text"])
        self.assertIn("not a bank, cash, or credit card", self.call("set_import_reminder", account_id=self.software.pk, every_days=10)["content"][0]["text"])
        self.assertTrue(self.call("set_import_reminder", account_id=self.bank.pk, schedule="monthly", day_of_month=40)["isError"])

    def test_account_sync_status_adds_reminder_fields(self):
        with mock.patch("django.utils.timezone.now", return_value=at(2026, 3, 9)):
            rows = self.call("account_sync_status", account_id=self.sample_card.pk)["structuredContent"]["accounts"]
        self.assertEqual((rows[0]["reminder_status"], rows[0]["suggested_start_date"]), ("overdue", "2026-02-04"))
        self.assertIn("difference_vs_statement", rows[0])


class ApiTests(ImportReminderTestCase):
    def setUp(self):
        super().setUp()
        self.synced("2026-02-03")
        self.monthly()
        self.client.force_login(self.user)
        self.clock = mock.patch("django.utils.timezone.now", return_value=at(2026, 3, 9))
        self.clock.start()
        self.addCleanup(self.clock.stop)

    def test_dashboard_lists_reminders_needing_attention(self):
        reminders_shown = self.client.get(reverse("api-dashboard")).json()["import_reminders"]
        self.assertEqual({row["account_id"]: row["status"] for row in reminders_shown}, {self.sample_card.pk: "overdue", self.bank.pk: "due", self.card.pk: "due"})

    def test_settings_are_saved_and_validated(self):
        url = reverse("api-account-import-reminder", args=[self.bank.pk])
        bad = self.client.post(url, {"schedule": "monthly", "day_of_month": 32, "grace_days": 3}, content_type="application/json")
        self.assertEqual(bad.status_code, 400)
        self.assertIn("day_of_month", bad.json()["fields"])
        good = self.client.post(url, {"schedule": "monthly", "day_of_month": 6, "grace_days": 2, "reminder_enabled": True}, content_type="application/json")
        self.assertEqual(good.status_code, 200, good.content)
        saved = ImportReminder.objects.get(account=self.bank)
        self.assertEqual((saved.day_of_month, saved.grace_days, saved.updated_by), (6, 2, self.user))
        self.assertTrue(AuditEvent.objects.filter(object_type="ledger.ImportReminder", action="created").exists())
        detail = self.client.get(reverse("api-account", args=[self.bank.pk])).json()["import_reminder"]
        self.assertEqual((detail["schedule"], detail["current"]["status"]), ("monthly", "due"))

    def test_viewers_can_see_but_not_change(self):
        self.client.force_login(make_user("viewer", UserProfile.Role.VIEWER))
        self.assertEqual(self.client.get(reverse("api-import-reminders")).status_code, 200)
        self.assertEqual(self.client.post(reverse("api-account-import-reminder", args=[self.bank.pk]), {"schedule": "monthly", "day_of_month": 1}, content_type="application/json").status_code, 403)
