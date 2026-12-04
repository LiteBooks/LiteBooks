"""Credit card payment reminders posted to chat apps.

A card's due dates come from two places: a recurring day of the month on its
CardReminder, and payment due dates entered with its statements. A statement
due date replaces the recurring date of the same cycle (any recurring date
within OVERRIDE_WINDOW_DAYS of it), so a card can run on the recurring day
alone, on statements alone, or on both.

For each due date, a reminder is posted days_before[i] days ahead at the
reminder's time of day, in the server's time zone (DJANGO_TIME_ZONE). The
scheduler loop (manage.py send_reminders --loop) calls run_reminders() about
once a minute. If it was down when a reminder was due, it catches up as long as
the due date has not passed, posting only the most recent missed reminder
rather than every one in a burst.
"""

import json
from calendar import monthrange
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils import timezone

from .models import Account, CardReminder, NotificationChannel, ReminderDelivery, ReminderSchedulerState, StatementBalance
from .sync import book_balance


OVERRIDE_WINDOW_DAYS = 15
HTTP_TIMEOUT = 10
RETRY_BACKOFF = timedelta(minutes=5)
SCHEDULER_STALE_AFTER = timedelta(minutes=10)
DISCORD_HOSTS = {"discord.com", "discordapp.com", "ptb.discord.com", "canary.discord.com"}


class NotificationError(Exception):
    pass


# -- Due dates -----------------------------------------------------------------


def recurring_due_date(year, month, due_day):
    return date(year, month, min(due_day, monthrange(year, month)[1]))


def _months(start, end):
    year, month = start.year, start.month
    while (year, month) <= (end.year, end.month):
        yield year, month
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)


def due_dates_between(reminder, start, end):
    """Due dates for the reminder's card from start to end inclusive, oldest first.

    Returns (due_date, statement) pairs; statement is the StatementBalance that
    set the date, or None for a recurring date.
    """
    window = timedelta(days=OVERRIDE_WINDOW_DAYS)
    statements = {}
    for statement in StatementBalance.objects.filter(account_id=reminder.account_id, payment_due_date__range=(start - window, end + window)).order_by("entered_at", "pk"):
        statements[statement.payment_due_date] = statement  # latest entry for a date wins
    found = {day: statement for day, statement in statements.items() if start <= day <= end}
    if reminder.due_day:
        for year, month in _months(start, end):
            day = recurring_due_date(year, month, reminder.due_day)
            if start <= day <= end and not any(abs((day - other).days) <= OVERRIDE_WINDOW_DAYS for other in statements):
                found.setdefault(day, None)
    return sorted(found.items())


def fire_time(due_date, days_before, remind_at):
    return timezone.make_aware(datetime.combine(due_date - timedelta(days=days_before), remind_at))


# -- Messages ------------------------------------------------------------------


def _money(value):
    return None if value is None else f"${value:,.2f}"


def _when(days_before):
    if days_before == 0:
        return "today"
    if days_before == 1:
        return "tomorrow"
    return f"in {days_before} days"


def reminder_details(reminder, due_date, days_before, statement):
    account = reminder.account
    details = {
        "event": "card_payment_due",
        "account": {"id": account.pk, "code": account.code, "name": account.name},
        "due_date": due_date.isoformat(),
        "days_before": days_before,
        "statement_balance": None,
        "minimum_payment": None,
        "statement_end_date": None,
        "book_balance": f"{book_balance(account):.2f}",
    }
    if statement is not None:
        details["statement_balance"] = f"{statement.statement_ending_balance:.2f}"
        details["statement_end_date"] = statement.statement_end_date.isoformat()
        if statement.minimum_payment is not None:
            details["minimum_payment"] = f"{statement.minimum_payment:.2f}"
    return details


def format_message(details, style="plain"):
    """Render the reminder for a channel. style: plain, discord, or slack."""
    bold = {"discord": "**{}**", "slack": "*{}*"}.get(style, "{}")
    due = date.fromisoformat(details["due_date"])
    headline = f"💳 {bold.format(details['account']['name'])} payment due {bold.format(f'{due:%a, %b} {due.day}')} ({_when(details['days_before'])})"
    lines = [headline]
    if details["statement_balance"] is not None:
        amounts = f"Statement balance {_money(Decimal(details['statement_balance']))}"
        if details["minimum_payment"] is not None:
            amounts += f" · minimum {_money(Decimal(details['minimum_payment']))}"
        lines.append(amounts)
    else:
        lines.append(f"Balance owed on the books: {_money(Decimal(details['book_balance']))}")
    return "\n".join(lines)


def _title(details):
    return f"{details['account']['name']} payment due {_when(details['days_before'])}"


# -- Sending -------------------------------------------------------------------


def _http_error_text(error):
    """A short reason for a rejected post: the service's own message when it
    sends one (Discord and Slack do), never a whole HTML error page."""
    text = f"HTTP {error.code} {error.reason}".strip()
    if "html" in (error.headers.get("Content-Type") or "").lower():
        return text
    detail = error.read(500).decode("utf-8", "replace").strip()
    try:
        parsed = json.loads(detail)
        detail = str(parsed.get("message") or parsed.get("error") or detail) if isinstance(parsed, dict) else detail
    except ValueError:
        pass
    detail = " ".join(detail.split())[:160]
    return f"{text}: {detail}" if detail else text


def _post(url, body, content_type, headers=None):
    request_headers = {"Content-Type": content_type, "User-Agent": f"LiteBooks/{settings.LITEBOOKS_GIT_SHA[:12]} (+https://github.com/LiteBooks/LiteBooks)"}
    request_headers.update(headers or {})
    try:
        with urlopen(Request(url, data=body, headers=request_headers, method="POST"), timeout=HTTP_TIMEOUT) as response:
            response.read()
    except HTTPError as error:
        raise NotificationError(_http_error_text(error)) from error
    except (URLError, OSError) as error:
        raise NotificationError(f"Could not connect: {getattr(error, 'reason', error)}") from error


def send(channel, details):
    """Post one reminder (or a test, when details["event"] == "test") to a channel."""
    kind = channel.kind
    if kind == NotificationChannel.Kind.DISCORD:
        payload = {"username": "LiteBooks", "content": format_message(details, "discord") if details["event"] != "test" else details["text"], "allowed_mentions": {"parse": []}}
        if settings.LITEBOOKS_NOTIFICATION_ICON_URL:
            payload["avatar_url"] = settings.LITEBOOKS_NOTIFICATION_ICON_URL
        _post(channel.url, json.dumps(payload).encode(), "application/json")
    elif kind == NotificationChannel.Kind.SLACK:
        payload = {"text": format_message(details, "slack") if details["event"] != "test" else details["text"]}
        _post(channel.url, json.dumps(payload).encode(), "application/json")
    elif kind == NotificationChannel.Kind.NTFY:
        text = format_message(details) if details["event"] != "test" else details["text"]
        title = _title(details) if details["event"] != "test" else "LiteBooks"
        headers = {"Title": title.encode("ascii", "ignore").decode(), "Tags": "credit_card"}
        if settings.LITEBOOKS_NOTIFICATION_ICON_URL:
            headers["Icon"] = settings.LITEBOOKS_NOTIFICATION_ICON_URL
        _post(channel.url, text.encode(), "text/plain; charset=utf-8", headers)
    elif kind == NotificationChannel.Kind.WEBHOOK:
        payload = dict(details)
        payload.setdefault("text", format_message(details) if details["event"] != "test" else "")
        _post(channel.url, json.dumps(payload).encode(), "application/json")
    else:
        raise NotificationError(f"Unknown channel type {kind!r}.")


def _record_channel_result(channel, error=None):
    channel.last_error = error or ""
    if error is None:
        channel.last_sent_at = timezone.now()
    NotificationChannel.objects.filter(pk=channel.pk).update(last_error=channel.last_error, last_sent_at=channel.last_sent_at)


def send_test(channel):
    details = {"event": "test", "text": "✅ LiteBooks can post payment reminders here."}
    try:
        send(channel, details)
    except NotificationError as error:
        _record_channel_result(channel, str(error))
        raise
    _record_channel_result(channel)


# -- Scheduler -----------------------------------------------------------------


def _deliver(reminder, channel, due_date, days_before, statement, now):
    with transaction.atomic():
        delivery, _ = ReminderDelivery.objects.select_for_update().get_or_create(
            reminder=reminder, channel=channel, due_date=due_date, days_before=days_before,
            defaults={"status": ReminderDelivery.Status.FAILED},
        )
        if delivery.status in (ReminderDelivery.Status.SENT, ReminderDelivery.Status.SKIPPED):
            return None
        if delivery.attempts >= ReminderDelivery.MAX_ATTEMPTS:
            return None
        if delivery.attempts and delivery.updated_at > now - RETRY_BACKOFF * delivery.attempts:
            return None
        details = reminder_details(reminder, due_date, days_before, statement)
        delivery.attempts += 1
        delivery.message = format_message(details)
        try:
            send(channel, details)
        except NotificationError as error:
            delivery.status, delivery.error = ReminderDelivery.Status.FAILED, str(error)
            _record_channel_result(channel, str(error))
        else:
            delivery.status, delivery.error = ReminderDelivery.Status.SENT, ""
            _record_channel_result(channel)
        delivery.save()
        return delivery


def _skip(reminder, channel, due_date, days_before):
    ReminderDelivery.objects.get_or_create(
        reminder=reminder, channel=channel, due_date=due_date, days_before=days_before,
        defaults={"status": ReminderDelivery.Status.SKIPPED, "error": "A later reminder for this due date was sent instead."},
    )


def run_reminders(now=None):
    """Post every reminder that has come due. Returns the deliveries attempted."""
    now = timezone.localtime(now or timezone.now())
    today = now.date()
    attempted = []
    reminders = CardReminder.objects.filter(is_active=True, account__is_active=True).select_related("account").prefetch_related("channels")
    for reminder in reminders:
        channels = [channel for channel in reminder.channels.all() if channel.is_active]
        offsets = sorted(set(reminder.days_before or []))
        if not channels or not offsets:
            continue
        for due_date, statement in due_dates_between(reminder, today, today + timedelta(days=max(offsets))):
            fired = [offset for offset in offsets if fire_time(due_date, offset, reminder.remind_at) <= now]
            if not fired:
                continue
            latest = min(fired)
            for channel in channels:
                for offset in fired:
                    if offset != latest:
                        _skip(reminder, channel, due_date, offset)
                delivery = _deliver(reminder, channel, due_date, latest, statement, now)
                if delivery is not None:
                    attempted.append(delivery)
    state = ReminderSchedulerState.load()
    state.last_run_at, state.last_error = timezone.now(), ""
    state.save()
    return attempted


def record_scheduler_error(message):
    state = ReminderSchedulerState.load()
    state.last_error = message[:2000]
    state.save()


# -- Settings and JSON -----------------------------------------------------------


def _validate_url(kind, url):
    parsed = urlparse(url or "")
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValidationError({"url": "Enter a full URL starting with https://."})
    if kind == NotificationChannel.Kind.DISCORD and (parsed.scheme != "https" or parsed.hostname not in DISCORD_HOSTS or not parsed.path.startswith("/api/webhooks/")):
        raise ValidationError({"url": "Paste the Discord webhook URL (https://discord.com/api/webhooks/…) from the channel's Integrations settings."})
    if kind == NotificationChannel.Kind.SLACK and (parsed.scheme != "https" or parsed.hostname != "hooks.slack.com"):
        raise ValidationError({"url": "Paste the Slack incoming webhook URL (https://hooks.slack.com/…)."})


def save_channel(*, data, user, channel=None):
    name = (data.get("name") or "").strip()
    kind = data.get("kind") or (channel.kind if channel else "")
    url = (data.get("url") or "").strip()
    errors = {}
    if not name:
        errors["name"] = "Enter a name."
    if kind not in NotificationChannel.Kind.values:
        errors["kind"] = "Choose a channel type."
    if errors:
        raise ValidationError(errors)
    if channel is None or url:
        _validate_url(kind, url)
    if channel is None:
        channel = NotificationChannel(created_by=user)
    elif kind != channel.kind and not url:
        raise ValidationError({"url": "Enter the URL for the new channel type."})
    channel.name, channel.kind = name[:80], kind
    if url:
        channel.url, channel.last_error = url, ""
    if "is_active" in data:
        channel.is_active = bool(data.get("is_active"))
    channel.full_clean()
    channel.save()
    return channel


def masked_url(url):
    parsed = urlparse(url)
    tail = parsed.path.rstrip("/")[-4:]
    return f"{parsed.scheme}://{parsed.hostname}/…{tail}" if tail else f"{parsed.scheme}://{parsed.hostname}/"


def channel_json(channel):
    return {
        "id": channel.pk,
        "name": channel.name,
        "kind": channel.kind,
        "kind_label": channel.get_kind_display(),
        "url_hint": masked_url(channel.url),
        "is_active": channel.is_active,
        "last_sent_at": channel.last_sent_at.isoformat() if channel.last_sent_at else None,
        "last_error": channel.last_error,
    }


def _parse_days_before(value):
    if isinstance(value, str):
        value = [item for item in value.replace(";", ",").split(",") if item.strip()]
    try:
        days = sorted({int(str(item).strip()) for item in value or []}, reverse=True)
    except (TypeError, ValueError) as error:
        raise ValidationError({"days_before": "Enter whole numbers of days, separated by commas."}) from error
    if not days:
        raise ValidationError({"days_before": "Enter at least one number of days, such as 3 (use 0 for the due date itself)."})
    if any(day < 0 or day > CardReminder.MAX_DAYS_BEFORE for day in days):
        raise ValidationError({"days_before": f"Each value must be from 0 to {CardReminder.MAX_DAYS_BEFORE} days."})
    return days


def _parse_time(value):
    try:
        return time.fromisoformat(str(value).strip()).replace(second=0, microsecond=0, tzinfo=None)
    except ValueError as error:
        raise ValidationError({"remind_at": "Enter a time such as 09:00."}) from error


def save_card_reminder(*, account, data, user):
    if account.subtype != Account.Subtype.CREDIT_CARD:
        raise ValidationError({"account": "Payment reminders can only be set on credit card accounts."})
    due_day = data.get("due_day")
    if due_day in (None, ""):
        due_day = None
    else:
        try:
            due_day = int(due_day)
        except (TypeError, ValueError) as error:
            raise ValidationError({"due_day": "Enter a day of the month from 1 to 31."}) from error
        if not 1 <= due_day <= 31:
            raise ValidationError({"due_day": "Enter a day of the month from 1 to 31."})
    channel_ids = data.get("channels") or []
    channels = list(NotificationChannel.objects.filter(pk__in=channel_ids))
    if len(channels) != len(set(int(pk) for pk in channel_ids)):
        raise ValidationError({"channels": "One of the chosen channels no longer exists."})
    is_active = bool(data.get("is_active", True))
    if is_active and not channels:
        raise ValidationError({"channels": "Choose at least one channel to send reminders to."})
    reminder = CardReminder.objects.filter(account=account).first() or CardReminder(account=account)
    reminder.due_day = due_day
    reminder.days_before = _parse_days_before(data.get("days_before"))
    reminder.remind_at = _parse_time(data.get("remind_at") or "09:00")
    reminder.is_active = is_active
    reminder.updated_by = user
    reminder.save()
    reminder.channels.set(channels)
    return reminder


def upcoming(reminder, now=None, limit=3):
    """The next few scheduled reminders, for display."""
    now = timezone.localtime(now or timezone.now())
    found = []
    offsets = sorted(set(reminder.days_before or []), reverse=True)
    if not offsets:
        return found
    for due_date, statement in due_dates_between(reminder, now.date(), now.date() + timedelta(days=75)):
        for offset in offsets:
            at = fire_time(due_date, offset, reminder.remind_at)
            if at > now:
                found.append({"due_date": due_date.isoformat(), "source": "statement" if statement else "recurring", "days_before": offset, "send_at": at.isoformat()})
    return found[:limit]


def card_reminder_json(reminder, now=None):
    deliveries = reminder.deliveries.select_related("channel")[:10]
    return {
        "account_id": reminder.account_id,
        "is_active": reminder.is_active,
        "due_day": reminder.due_day,
        "days_before": reminder.days_before,
        "remind_at": reminder.remind_at.strftime("%H:%M"),
        "channels": [channel.pk for channel in reminder.channels.all()],
        "upcoming": upcoming(reminder, now) if reminder.is_active else [],
        "recent": [
            {"id": item.pk, "due_date": item.due_date.isoformat(), "days_before": item.days_before, "channel": item.channel.name, "status": item.status, "status_label": item.get_status_display(), "error": item.error, "at": item.updated_at.isoformat()}
            for item in deliveries
        ],
    }


def scheduler_json(now=None):
    state = ReminderSchedulerState.objects.filter(pk=1).first()
    now = now or timezone.now()
    last = state.last_run_at if state else None
    return {
        "last_run_at": last.isoformat() if last else None,
        "running": bool(last and now - last <= SCHEDULER_STALE_AFTER),
        "last_error": state.last_error if state else "",
        "time_zone": settings.TIME_ZONE,
    }
