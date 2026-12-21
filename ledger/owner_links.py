"""Tying owner contributions, draws, and loans to their bank statement rows.

Owner money moves through a bank or cash account, so it appears on that
account's statement. Without a link to the statement row, importing the
statement would book the same money a second time, and for a partnership a
doubled contribution misstates the partner's capital account and K-1.

An owner activity is linked to its statement row the same way a transfer is:
the row's import ref is stored as a TransactionImportRef on the activity's
journal entry for the cash account. Import deduplication already checks those
refs, so a linked row is skipped as already imported.

An activity matches a statement row from account S when all of these hold:

1. its journal entry is posted (not draft or deleted) and touches S;
2. its net effect on S (debits minus credits) equals the row's signed amount
   to the cent, so a contribution only matches money in and a draw only
   matches money out;
3. its date is within the transfer match window of the row's date;
4. it has no import ref for S yet;
5. its month is not closed.

A row may also narrow the match by owner, kind, and the owner equity or loan
account it is categorized to; an activity that differs on any of them is not
a candidate.
"""

from datetime import timedelta
from decimal import Decimal

from django.core.exceptions import ValidationError
from django.db import transaction

from .models import Account, AccountingPeriod, Contact, JournalEntry, OwnerActivity, TransactionImportRef
from .services import record_audit
from . import transfers


# The owner equity or loan account subtype each kind posts against.
KIND_SUBTYPES = {
    OwnerActivity.Kind.CONTRIBUTION: Account.Subtype.OWNER_CONTRIBUTION,
    OwnerActivity.Kind.DRAW: Account.Subtype.OWNER_DRAW,
    OwnerActivity.Kind.LOAN_IN: Account.Subtype.OWNER_LOAN_PAYABLE,
    OwnerActivity.Kind.LOAN_REPAYMENT: Account.Subtype.OWNER_LOAN_PAYABLE,
}
OWNER_SUBTYPES = frozenset(KIND_SUBTYPES.values())
# Contributions and owner loans bring money in; draws and repayments take it out.
MONEY_IN_KINDS = frozenset({OwnerActivity.Kind.CONTRIBUTION, OwnerActivity.Kind.LOAN_IN})
OWNER_CASH_SUBTYPES = frozenset({Account.Subtype.BANK, Account.Subtype.CASH})


def is_owner_account(account):
    return account is not None and account.subtype in OWNER_SUBTYPES


def kind_label(kind):
    return OwnerActivity.Kind(kind).label.lower()


def check_row_fields(*, owner, kind, category, amount):
    """Why a statement row's owner fields cannot be booked as given, or None.

    owner and kind are both required once either is given. The category must
    be the owner equity or loan account the kind posts against, and the sign
    of the amount must match the direction the kind moves money.
    """
    if (owner is None) != (kind is None):
        return "owner_id and owner_activity_kind must be given together."
    if owner is None:
        return None
    if owner.kind != Contact.Kind.OWNER:
        return f"owner_id {owner.pk} is {owner.name}, who is not an owner. Call list_contacts to find owners."
    if not owner.is_active:
        return f"owner_id {owner.pk} is {owner.name}, an inactive owner. Reactivate the contact before booking new activity for them."
    if kind not in KIND_SUBTYPES:
        return f"owner_activity_kind must be one of {', '.join(OwnerActivity.Kind.values)}, not {kind!r}."
    expected = KIND_SUBTYPES[kind]
    if category.subtype != expected:
        return (
            f"owner_activity_kind {kind} posts against an {Account.Subtype(expected).label.lower()} account, "
            f"but category_account_id {category.pk} ({category}) is {Account.Subtype(category.subtype).label.lower() if category.subtype else 'not an owner account'}."
        )
    if (amount > 0) != (kind in MONEY_IN_KINDS):
        direction = "money in (a positive amount)" if kind in MONEY_IN_KINDS else "money out (a negative amount)"
        return f"an {kind_label(kind)} is {direction} on the statement, but the row's amount is {amount:.2f}."
    return None


# -- Matching --------------------------------------------------------------------


def activities_queryset():
    return OwnerActivity.objects.select_related("owner", "journal_entry").prefetch_related("journal_entry__lines__account")


def offset_account(activity):
    return next((line.account for line in activity.journal_entry.lines.all() if line.account.subtype in OWNER_SUBTYPES), None)


def cash_account(activity):
    return next((line.account for line in activity.journal_entry.lines.all() if line.account.subtype in OWNER_CASH_SUBTYPES), None)


def statement_amount(activity, account_id):
    return transfers.net_effect(activity.journal_entry, account_id)


def candidates(*, statement_account, row, window_days, owner=None, kind=None, category=None, exclude_entry_ids=()):
    """Unlinked owner activities meeting matching rules 1-5 for the row, oldest first."""
    start = row["date"] - timedelta(days=window_days)
    end = row["date"] + timedelta(days=window_days)
    activities = activities_queryset().filter(
        journal_entry__status=JournalEntry.Status.POSTED,
        journal_entry__date__gte=start,
        journal_entry__date__lte=end,
        journal_entry__lines__account=statement_account,
    ).exclude(journal_entry_id__in=exclude_entry_ids).distinct().order_by("journal_entry__date", "pk")
    if owner is not None:
        activities = activities.filter(owner=owner)
    if kind is not None:
        activities = activities.filter(kind=kind)
    closed = transfers.closed_months(start, end)
    found = []
    for activity in activities:
        entry = activity.journal_entry
        if statement_amount(activity, statement_account.pk) != row["amount"]:
            continue
        if (entry.date.year, entry.date.month) in closed:
            continue
        if category is not None and offset_account(activity) != category:
            continue
        found.append(activity)
    linked = transfers.ref_account_ids([activity.journal_entry for activity in found])
    return [activity for activity in found if statement_account.pk not in linked[activity.journal_entry_id]]


def explain_mismatch(*, activity, statement_account, row, window_days, owner=None, kind=None, category=None, check_window=True):
    """Why this owner activity cannot be linked to the row, or None if it can."""
    entry = activity.journal_entry
    name = f"owner activity #{activity.pk} (transaction #{entry.pk})"
    if entry.status != JournalEntry.Status.POSTED:
        return f"{name} is {entry.status}, not posted."
    if statement_account.pk not in {line.account_id for line in entry.lines.all()}:
        return f"{name} moved money through {cash_account(activity) or 'another account'}, not {statement_account}."
    effect = statement_amount(activity, statement_account.pk)
    if effect != row["amount"]:
        return f"{name} changes {statement_account} by {effect:.2f}, not the row's {row['amount']:.2f}."
    if owner is not None and activity.owner_id != owner.pk:
        return f"{name} belongs to {activity.owner.name}, not {owner.name}."
    if kind is not None and activity.kind != kind:
        return f"{name} is an {kind_label(activity.kind)}, not an {kind_label(kind)}."
    if category is not None and offset_account(activity) != category:
        return f"{name} posts to {offset_account(activity)}, not the row's category {category}."
    if check_window and abs((entry.date - row["date"]).days) > window_days:
        return f"{name} is dated {entry.date.isoformat()}, more than {window_days} day(s) from the row."
    if AccountingPeriod.objects.filter(year=entry.date.year, month=entry.date.month, closed_at__isnull=False).exists():
        return f"{name} is in {entry.date:%B %Y}, which is closed."
    if statement_account.pk in transfers.ref_account_ids([entry])[entry.pk]:
        return f"{name} is already linked to a {statement_account} statement row."
    return None


# -- Links -----------------------------------------------------------------------


def statement_links(activities):
    """{activity id: [{"account_id", "import_ref"}, ...]} for each activity's statement rows."""
    activities = list(activities)
    found = {activity.pk: [] for activity in activities}
    by_entry = {activity.journal_entry_id: activity.pk for activity in activities}
    for entry_id, ref in JournalEntry.objects.filter(pk__in=by_entry).exclude(import_ref="").values_list("pk", "import_ref"):
        found[by_entry[entry_id]].append({"account_id": transfers.legacy_ref_account_id(ref), "import_ref": ref})
    for entry_id, account_id, ref in TransactionImportRef.objects.filter(entry_id__in=by_entry).values_list("entry_id", "account_id", "import_ref"):
        refs = found[by_entry[entry_id]]
        if not any(item["import_ref"] == ref for item in refs):
            refs.append({"account_id": account_id, "import_ref": ref})
    return found


def unlinked(*, start, end, account=None, owner=None):
    """Posted owner activities in [start, end] whose cash side has no statement row linked yet."""
    activities = activities_queryset().filter(
        journal_entry__status=JournalEntry.Status.POSTED,
        journal_entry__date__gte=start,
        journal_entry__date__lte=end,
    )
    if account is not None:
        activities = activities.filter(journal_entry__lines__account=account)
    if owner is not None:
        activities = activities.filter(owner=owner)
    activities = list(activities.distinct().order_by("journal_entry__date", "pk"))
    linked = transfers.ref_account_ids([activity.journal_entry for activity in activities])
    closed = transfers.closed_months(start, end)
    items = []
    for activity in activities:
        cash = cash_account(activity)
        if cash is None or cash.pk in linked[activity.journal_entry_id]:
            continue
        entry = activity.journal_entry
        items.append({
            "activity": activity,
            "cash_account": cash,
            "statement_amount": statement_amount(activity, cash.pk),
            "period_closed": (entry.date.year, entry.date.month) in closed,
        })
    return items


@transaction.atomic
def link(*, activity, account, ref, user, row):
    """Record that statement row `ref` on `account` is this activity's money. Posts nothing."""
    transfers.link_import_ref(entry=activity.journal_entry, account=account, ref=ref, user=user, row=row)
    record_audit(user, "linked_import_ref", activity, after={"account_id": account.pk, "import_ref": ref, "journal_entry_id": activity.journal_entry_id})


def link_to_statement_row(*, activity, statement_account, row_date, description, amount, user, reference="", occurrence=0, dry_run=True):
    """Link an existing owner activity to a statement row given by hand.

    The row's import ref is computed exactly as an import would, so importing
    that statement later skips the row as already imported. The amount and
    account must match the activity; a date outside the match window is only
    a warning, since the person linking by hand knows which row it was.
    Raises ValidationError when the link is refused.
    """
    description = " ".join(str(description or "").split())[:240]
    if not description:
        raise ValidationError({"description": "Enter the statement row's description exactly as the statement shows it."})
    if not amount:
        raise ValidationError({"amount": "The amount cannot be zero."})
    if statement_account.subtype not in OWNER_CASH_SUBTYPES:
        raise ValidationError({"statement_account_id": f"{statement_account} is not a bank or cash account, so it cannot hold an owner activity's statement row."})
    if occurrence < 0:
        raise ValidationError({"occurrence": "occurrence counts identical rows from 0."})
    row = {"date": row_date, "description": description, "amount": amount, "reference": str(reference or "").strip()}
    ref = transfers.statement_import_ref(statement_account, row, occurrence)
    window_days = transfers.match_window_days()
    if statement_account.pk in transfers.ref_account_ids([activity.journal_entry])[activity.journal_entry_id]:
        raise ValidationError(f"Owner activity #{activity.pk} is already linked to a {statement_account} statement row.")
    problem = explain_mismatch(activity=activity, statement_account=statement_account, row=row, window_days=window_days, check_window=False)
    if problem:
        raise ValidationError(problem[0].upper() + problem[1:])
    existing = transfers.entry_for_ref(ref)
    if existing is not None:
        raise ValidationError(f"That statement row is already booked by transaction #{existing.pk} ({existing.number}). If the statement has identical rows on this date, pass occurrence to pick which one.")
    warnings = []
    days_apart = abs((activity.journal_entry.date - row_date).days)
    if days_apart > window_days:
        warnings.append(f"The row is {days_apart} day(s) from the activity's date, outside the {window_days}-day match window.")
    if not dry_run:
        link(activity=activity, account=statement_account, ref=ref, user=user, row=row)
    return {"import_ref": ref, "row": row, "warnings": warnings}


def statement_row_amount(value):
    """Parse a signed amount from a form or tool argument."""
    try:
        amount = Decimal(str(value).replace(",", "").replace("$", "").strip())
    except Exception as exc:
        raise ValidationError({"amount": "Enter the amount as the statement shows it, such as 250.00 or -75.00."}) from exc
    if not amount.is_finite() or amount != amount.quantize(Decimal("0.01")):
        raise ValidationError({"amount": "Use at most two decimal places."})
    return amount

