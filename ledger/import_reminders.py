"""When a bank, cash, or credit card statement is due to be imported.

LiteBooks is synced by hand, so the books quietly fall behind unless someone
is reminded. Each account has a schedule (ImportReminder, or the defaults when
it has no row):

- monthly on day N: the statement is expected on day N of each month,
  clamped to the last day of shorter months. Day N is usually the day after
  the bank's statement closes.
- every N days: expected N days after the last completed import.

An account is due when its schedule date has arrived and no import has
completed since that date, and overdue grace_days later. Whether an import has
completed comes only from AccountSyncState.last_synced_at, which every import
stamps even when it adds nothing, so any completed import clears the
reminder. How far behind the books are comes from the latest posted
transaction date. An account that has never been synced is due.

"Today" is the date in the app's time zone (DJANGO_TIME_ZONE).
"""

from calendar import monthrange
from datetime import date, timedelta

from django.core.exceptions import ValidationError
from django.db.models import Max
from django.utils import timezone

from .models import Account, AccountSyncState, ImportReminder, JournalEntry, JournalLine


REMINDER_SUBTYPES = (Account.Subtype.BANK, Account.Subtype.CASH, Account.Subtype.CREDIT_CARD)
ENABLED_BY_DEFAULT = frozenset({Account.Subtype.BANK, Account.Subtype.CREDIT_CARD})


def today_local(now=None):
    return timezone.localtime(now or timezone.now()).date()


def settings_for(account):
    """The account's ImportReminder, or an unsaved one holding the defaults."""
    found = ImportReminder.objects.filter(account=account).first()
    if found is not None:
        return found
    return ImportReminder(
        account=account,
        reminder_enabled=account.subtype in ENABLED_BY_DEFAULT,
        schedule=ImportReminder.Schedule.EVERY_N_DAYS,
        every_days=ImportReminder.DEFAULT_EVERY_DAYS,
        grace_days=ImportReminder.DEFAULT_GRACE_DAYS,
    )


# -- Dates ---------------------------------------------------------------------


def monthly_date(year, month, day):
    return date(year, month, min(day, monthrange(year, month)[1]))


def latest_monthly_date(today, day):
    """The most recent day-N date on or before today."""
    this_month = monthly_date(today.year, today.month, day)
    if this_month <= today:
        return this_month
    year, month = (today.year - 1, 12) if today.month == 1 else (today.year, today.month - 1)
    return monthly_date(year, month, day)


def next_monthly_date(today, day):
    """The next day-N date after today."""
    this_month = monthly_date(today.year, today.month, day)
    if this_month > today:
        return this_month
    year, month = (today.year + 1, 1) if today.month == 12 else (today.year, today.month + 1)
    return monthly_date(year, month, day)


def synced(account):
    """(local date, timestamp) of the last completed import, or (None, None)."""
    state = AccountSyncState.objects.filter(account=account).first()
    return (timezone.localtime(state.last_synced_at).date(), state.last_synced_at) if state else (None, None)


def latest_transaction_date(account):
    return JournalLine.objects.filter(account=account, entry__status=JournalEntry.Status.POSTED).aggregate(latest=Max("entry__date"))["latest"]


# -- Status --------------------------------------------------------------------


def evaluate(account, today=None, reminder=None):
    """The account's import reminder as of `today`, or None when reminders are off for it."""
    today = today or today_local()
    reminder = reminder or settings_for(account)
    if not reminder.reminder_enabled or not account.is_active or account.subtype not in REMINDER_SUBTYPES:
        return None
    synced_date, synced_at = synced(account)
    last_date = latest_transaction_date(account)

    due_date = None
    if reminder.schedule == ImportReminder.Schedule.MONTHLY and reminder.day_of_month:
        due_date = latest_monthly_date(today, reminder.day_of_month)
        is_due = synced_date is None or synced_date < due_date
        next_date = due_date if is_due else next_monthly_date(today, reminder.day_of_month)
    else:
        every = reminder.every_days or ImportReminder.DEFAULT_EVERY_DAYS
        if synced_date is None:
            is_due, next_date = True, None
        else:
            due_date = synced_date + timedelta(days=every)
            is_due = today >= due_date
            next_date = due_date

    status = "ok"
    overdue_on = None
    if is_due:
        status = "due"
        # Never synced is due, not overdue: there is no missed date to count grace from.
        if synced_date is not None and due_date is not None:
            overdue_on = due_date + timedelta(days=reminder.grace_days)
            if today >= overdue_on:
                status = "overdue"

    return {
        "account": account,
        "status": status,
        "due_date": next_date,
        "overdue_on": overdue_on,
        "last_synced_at": synced_at,
        "last_transaction_date": last_date,
        "days_behind": (today - last_date).days if last_date else None,
        "suggested_start_date": last_date + timedelta(days=1) if last_date else None,
        "reminder": reminder,
    }


def reminder_accounts():
    return Account.objects.filter(subtype__in=REMINDER_SUBTYPES, is_active=True).order_by("code")


def all_reminders(today=None, include_ok=True):
    today = today or today_local()
    saved = {item.account_id: item for item in ImportReminder.objects.all()}
    found = []
    for account in reminder_accounts():
        item = evaluate(account, today, saved.get(account.pk) or settings_for(account))
        if item is not None and (include_ok or item["status"] != "ok"):
            found.append(item)
    return found


def _iso(value):
    return value.isoformat() if value else None


def reminder_json(item):
    account = item["account"]
    return {
        "account_id": account.pk,
        "code": account.code,
        "name": account.name,
        "type": account.subtype,
        "status": item["status"],
        "due_date": _iso(item["due_date"]),
        "overdue_on": _iso(item["overdue_on"]),
        "last_synced_at": _iso(item["last_synced_at"]),
        "last_transaction_date": _iso(item["last_transaction_date"]),
        "days_behind": item["days_behind"],
        "suggested_start_date": _iso(item["suggested_start_date"]),
    }


def status_fields(account, today=None):
    """reminder_status and suggested_start_date for account_sync_status."""
    item = evaluate(account, today)
    if item is None:
        last = latest_transaction_date(account)
        return {"reminder_status": None, "suggested_start_date": _iso(last + timedelta(days=1)) if last else None}
    return {"reminder_status": item["status"], "suggested_start_date": _iso(item["suggested_start_date"])}


# -- Settings ------------------------------------------------------------------


def _whole(value, field, low, high, message):
    try:
        number = int(value)
    except (TypeError, ValueError) as exc:
        raise ValidationError({field: message}) from exc
    if not low <= number <= high:
        raise ValidationError({field: message})
    return number


def save_settings(*, account, data, user):
    if account.subtype not in REMINDER_SUBTYPES:
        raise ValidationError({"account": "Import reminders can only be set on bank, cash, and credit card accounts."})
    reminder = settings_for(account)
    reminder.reminder_enabled = bool(data.get("reminder_enabled", reminder.reminder_enabled))
    schedule = data.get("schedule") or reminder.schedule
    if schedule not in ImportReminder.Schedule.values:
        raise ValidationError({"schedule": "Choose monthly or every N days."})
    reminder.schedule = schedule
    if schedule == ImportReminder.Schedule.MONTHLY:
        reminder.day_of_month = _whole(data.get("day_of_month"), "day_of_month", 1, 31, "Enter a day of the month from 1 to 31.")
    else:
        reminder.every_days = _whole(data.get("every_days"), "every_days", 1, ImportReminder.MAX_EVERY_DAYS, f"Enter a number of days from 1 to {ImportReminder.MAX_EVERY_DAYS}.")
    reminder.grace_days = _whole(data.get("grace_days", reminder.grace_days), "grace_days", 0, ImportReminder.MAX_GRACE_DAYS, f"Enter a number of days from 0 to {ImportReminder.MAX_GRACE_DAYS}.")
    reminder.updated_by = user
    reminder.save()
    return reminder


def audit_snapshot(reminder):
    return {
        "account": reminder.account.code, "reminder_enabled": reminder.reminder_enabled, "schedule": reminder.schedule,
        "day_of_month": reminder.day_of_month, "every_days": reminder.every_days, "grace_days": reminder.grace_days,
    }


def settings_json(reminder, today=None):
    item = evaluate(reminder.account, today, reminder)
    return {
        "account_id": reminder.account_id,
        "saved": reminder.pk is not None,
        "reminder_enabled": reminder.reminder_enabled,
        "schedule": reminder.schedule,
        "day_of_month": reminder.day_of_month,
        "every_days": reminder.every_days,
        "grace_days": reminder.grace_days,
        "current": reminder_json(item) if item else None,
    }
