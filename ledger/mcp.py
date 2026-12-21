"""Model Context Protocol endpoint for AI assistants.

This speaks the stateless form of MCP's Streamable HTTP transport: every
JSON-RPC request arrives as its own POST and is answered with one JSON
response, so there are no sessions or event streams to keep alive under
gunicorn. Clients authenticate with an ApiToken and act with exactly the role
of the token's user; every write goes through the same services, period locks,
and audit trail as the web app.

The assistant is the one that reads the statement and decides categories. The
tools give it what it needs to do that well -- the chart of accounts, how
similar transactions were booked before, and an import that can be checked
before anything is posted.
"""

import json
import re
from base64 import b64decode, b64encode
from binascii import Error as Base64Error
from dataclasses import dataclass
from datetime import date, timedelta
from difflib import get_close_matches
from decimal import Decimal, InvalidOperation
from hashlib import sha256
from pathlib import PurePath
from secrets import token_urlsafe

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured, ObjectDoesNotExist, ValidationError
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import transaction
from django.db.models import DecimalField, Q, Sum, Value
from django.db.models.functions import Coalesce
from django.http import HttpResponse, JsonResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt

from .api import account_json, accounts_with_balances, contact_json, money, validation_payload
from .forms import AccountForm, BusinessDocumentForm, ContactForm
from .models import (
    Account,
    AccountingPeriod,
    ApiToken,
    AuditEvent,
    BusinessDocument,
    Contact,
    FounderExpense,
    FounderExpenseReceipt,
    FounderExpenseSettings,
    ImportReminder,
    JournalEntry,
    JournalLine,
    McpSession,
    OwnerActivity,
    OwnerInterestPeriod,
    PartnershipSettings,
    Payment,
    ReservedInterestPeriod,
    TransactionImportRef,
    UserProfile,
)
from .partnership import capital_account_rollforward, owner_interest_json, ownership_as_of, partner_allocation_report, reserved_interest_json
from .permissions import ROLE_LEVEL, user_role
from .reporting import aging, balance_sheet, income_statement, owner_balances, trial_balance
from .apps import PROCESS_STARTED_AT
from .sync import is_synced_account, mark_synced, sync_status, synced_accounts
from . import founder, import_reminders, mcp_schema, owner_links, transfers
from .services import (
    collect_audit_events,
    create_document,
    create_entry,
    create_owner_activity,
    create_payment,
    delete_entry,
    record_audit,
    restore_entry,
    update_document,
    update_entry,
    update_owner_activity,
)


PROTOCOL_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
MAX_IMPORT_ROWS = 500

INSTRUCTIONS = """\
LiteBooks is a double-entry general ledger for one business. To import a bank or credit card statement:

1. Call list_accounts. Find the account the statement belongs to (a bank, cash, or credit card account). If it does not exist, ask the user before creating it.
2. Read the CSV and express every amount as signed from that account's point of view: negative for money out (purchases, charges, fees, withdrawals), positive for money in (deposits, refunds, payments received onto a card).
3. Call categorization_history with the descriptions so you can book merchants the way they were booked before. Choose a category account for every row from list_accounts. Propose new accounts to the user instead of creating them silently.
4. Call import_transactions with dry_run=true. Show the user the proposed categories and any errors or possible duplicates. Transfers between two of the business's own accounts appear on both statements, so book them only once: categorize a transfer row to the other bank, cash, or credit card account, and LiteBooks links it to the transaction already recording that transfer (status matched_transfer) instead of posting it again. For ambiguous_transfer rows, ask the user which candidate is the same money, then pass match_transaction_id (or force_new if none is) on that row. Treat a possible_transfer warning as a likely miscategorized transfer and ask the user. list_unlinked_transfers shows transfers whose other statement row has not been imported yet.
5. Only after the user approves, call import_transactions again with the same rows and dry_run=false. Rows already imported are skipped, so re-running an overlapping statement is safe.

For reporting and review, use the report tools (trial_balance, balance_sheet, income_statement, aging_report, owner_balances, general_ledger) rather than adding up search_transactions results yourself. get_transaction shows one entry in full, including its attachments and source document.

Adjusting, accrual, reclassification, and depreciation entries are posted with create_journal_entry. Show the user the proposed lines and get their approval before posting.

Invoices (money owed to the business) and bills (money it owes) are documents: create them with create_document, never as journal entries, and record what is paid against them with record_payment. Each posts its own journal entry, so the ledger, the document's status, and the aging report stay in step.

Money moving between an owner and the business (equity contributions, draws, loans to the business, and loan repayments) is recorded with record_owner_activity, which tags the owner so owner_balances stays right. When that money shows up on a bank statement being imported, give the row owner_id and owner_activity_kind instead, so it is posted as owner activity and tied to its statement row. A row that matches owner activity already recorded comes back matched_owner_activity and is linked rather than posted again; resolve ambiguous_owner_activity like ambiguous_transfer, and ask the user about possible_owner_activity warnings. list_unlinked_owner_activity shows owner activity with no statement row yet, and link_owner_activity_to_statement ties one to its row by hand (dry run first, then only with the user's approval).

For partnership tax work, ownership percentages over time come from list_owner_interests and ownership_as_of. partner_allocation_report splits income among owners when ownership changes mid-year, and capital_account_rollforward builds each owner's capital account. Ownership is entered in the web app only, and allocations are reports: they are never posted to the ledger.

Founder-borne expenses are business expenses an owner paid personally and agreed not to be reimbursed for. They are NOT company expenses: never add them to company totals, financial statements, or the company's tax return, and never book them with create_journal_entry or import_transactions. They support each owner's personal return (unreimbursed partnership expenses), and a timely entry is the owner's evidence, so log them promptly. Use log_founder_expense with dry_run=true first, show the user the preview (deadline, timely or late, warnings), and log with dry_run=false only after they approve; for possible_duplicate, ask before passing confirm_duplicate=true. update_founder_expense, withdraw_founder_expense (confirm first; it cannot be undone), and attach_founder_expense_receipt change entries; list_founder_expenses, founder_expense_summary, get_founder_expense_settings, and get_founder_expense_receipt read them. The logging window settings are changed in the web app only.

Before relying on totals, call account_sync_status to see when each bank and card account was last synced and how its book balance compares with the latest statement, and say how current the books are. list_import_reminders says which accounts are due or overdue for a statement import and from what date to download each one. When the user says when an account's statement comes out, set it with set_import_reminder (monthly on the day after the statement closes, or every N days); confirm the schedule with them first. server_info reports which LiteBooks build you are connected to and which tools it offers.

If a tool these instructions mention is missing from your tool list, or its arguments seem out of date, your list was loaded before the server changed. Call litebooks_describe to see every tool available now with its current schema, then run it with litebooks_call_read (read tools) or litebooks_call_write (write tools), passing its arguments unchanged. They behave exactly like calling the tool directly, including dry_run defaults, so follow the tool's own description.

Amounts are decimal strings with two places. Dates are ISO 8601 (YYYY-MM-DD). Months that are closed in LiteBooks reject postings; call list_periods to see which are closed. To trace who changed a record and when, use search_audit_log.
"""


class ToolError(Exception):
    """A problem the assistant can fix by calling the tool differently."""


READ, WRITE = "read", "write"
ACCESS_LEVELS = (READ, WRITE)


@dataclass(frozen=True)
class Tool:
    """One MCP tool. access is the single source of truth for whether it changes data.

    A tool that does not declare access is a write tool, so a forgotten
    declaration can only make a tool harder to reach, never easier.
    """

    name: str
    description: str
    input_schema: dict
    handler: object
    minimum_role: str = UserProfile.Role.VIEWER
    access: str = WRITE
    destructive: bool = False
    output_schema: dict | None = None

    @property
    def read_only(self):
        return self.access == READ

    def definition(self):
        return {
            "name": self.name,
            "description": self.description,
            "inputSchema": self.input_schema,
            "annotations": {"readOnlyHint": self.read_only, "destructiveHint": self.destructive, "idempotentHint": self.read_only},
        }


TOOLS = {}


def register_tool(item):
    """Add or replace a tool at runtime. Sessions learn of it through tools/list_changed."""
    problems = mcp_schema.tool_problems(item, ACCESS_LEVELS)
    if problems:
        raise ImproperlyConfigured(f"MCP tool {item.name!r} cannot be registered: " + "; ".join(problems))
    TOOLS[item.name] = item
    return item


def unregister_tool(name):
    return TOOLS.pop(name, None)


def tool(name, description, properties, required=(), minimum_role=UserProfile.Role.VIEWER, access=WRITE, destructive=False, output_schema=None):
    schema = {"type": "object", "properties": properties, "required": list(required), "additionalProperties": False}

    def register(handler):
        register_tool(Tool(name, description, schema, handler, minimum_role, access, destructive, output_schema))
        return handler

    return register


def registry_problems():
    """Every reason the registry is unfit to serve. Checked at startup (ledger.checks) and in CI."""
    return [f"{item.name}: {problem}" for item in TOOLS.values() for problem in mcp_schema.tool_problems(item, ACCESS_LEVELS)]


def tools_fingerprint(tools):
    """Changes whenever a tool is added, removed, or has its definition changed."""
    definitions = sorted((item.definition() for item in tools), key=lambda item: item["name"])
    return sha256(json.dumps(definitions, sort_keys=True).encode()).hexdigest()


def allowed_tools(user):
    level = ROLE_LEVEL[user_role(user)]
    return [item for item in TOOLS.values() if level >= ROLE_LEVEL[item.minimum_role]]


# -- Argument helpers ---------------------------------------------------------


def required(args, key):
    value = args.get(key)
    if value in (None, ""):
        raise ToolError(f"{key} is required.")
    return value


def parse_date(value, field="date"):
    try:
        return date.fromisoformat(str(value))
    except ValueError as exc:
        raise ToolError(f"{field} must be a date in YYYY-MM-DD form, not {value!r}.") from exc


def parse_amount(value, field="amount"):
    try:
        amount = Decimal(str(value).replace(",", "").replace("$", "").strip())
    except InvalidOperation as exc:
        raise ToolError(f"{field} must be a number, not {value!r}.") from exc
    if amount != amount.quantize(Decimal("0.01")):
        raise ToolError(f"{field} has more than two decimal places: {value!r}.")
    return amount


def get_account(pk, field="account_id"):
    try:
        return Account.objects.get(pk=pk)
    except (Account.DoesNotExist, ValueError, TypeError) as exc:
        raise ToolError(f"{field} {pk!r} is not an account. Call list_accounts for valid ids.") from exc


def get_contact(pk, field="contact_id"):
    if pk in (None, ""):
        return None
    try:
        return Contact.objects.get(pk=pk)
    except (Contact.DoesNotExist, ValueError, TypeError) as exc:
        raise ToolError(f"{field} {pk!r} is not a contact. Call list_contacts for valid ids.") from exc


def error_text(error):
    if isinstance(error, ValidationError):
        messages = validation_payload(error)
        return "; ".join(f"{field}: {' '.join(items)}" if field != "__all__" else " ".join(items) for field, items in messages.items())
    return str(error)


def entry_summary(entry):
    return {
        "id": entry.pk,
        "number": entry.number,
        "date": entry.date.isoformat(),
        "description": entry.description,
        "memo": entry.memo,
        "status": entry.status,
        "source": entry.source,
        "contact": {"id": entry.contact_id, "name": entry.contact.name} if entry.contact else None,
        "import_ref": entry.import_ref,
        "import_refs": transfers.entry_import_refs(entry),
        "lines": [{
            "account_id": line.account_id,
            "account": str(line.account),
            "description": line.description,
            "debit": money(line.debit),
            "credit": money(line.credit),
        } for line in entry.lines.all()],
    }


def entries_queryset():
    return JournalEntry.objects.select_related("contact").prefetch_related("lines__account", "import_refs")


def account_ref(account):
    return {"id": account.pk, "code": account.code, "name": account.name, "type": account.type, "subtype": account.subtype}


def optional_date(args, key):
    return parse_date(args[key], key) if args.get(key) else None


# -- Accounts and contacts ----------------------------------------------------

ACCOUNT_FIELDS = {
    "code": {"type": "string", "description": "Unique account code, e.g. 6100."},
    "name": {"type": "string"},
    "type": {"type": "string", "enum": Account.Type.values},
    "subtype": {"type": "string", "enum": ["", *Account.Subtype.values], "description": "Must belong to the type: bank, cash, accounts_receivable, fixed_asset, other_asset are assets; credit_card, accounts_payable, owner_loan_payable, other_liability are liabilities; owner_contribution, owner_draw, retained_earnings are equity; sales, other_revenue are revenue; cost_of_goods, operating_expense, other_expense are expenses."},
    "description": {"type": "string", "description": "What belongs in this account. Good descriptions make future categorization easier."},
}


@tool(
    "list_accounts",
    "List the chart of accounts with each account's id, code, type, subtype, description, and current balance. Call this before categorizing anything.",
    {"include_inactive": {"type": "boolean", "default": False}},
    access="read",
)
def list_accounts(user, args):
    accounts = Account.objects.order_by("code")
    if not args.get("include_inactive"):
        accounts = accounts.filter(is_active=True)
    return {"accounts": [account_json(account, balance) for account, balance in accounts_with_balances(accounts)]}


def save_account(user, form, before=None):
    if not form.is_valid():
        raise ValidationError(form.errors.as_data())
    account = form.save()
    if before is None:
        record_audit(user, "created", account, after={"code": account.code, "name": account.name, "type": account.type, "subtype": account.subtype})
    else:
        record_audit(user, "updated", account, before=before, after=account_json(account))
    return account


@tool(
    "create_account",
    "Add an account to the chart of accounts. Ask the user before creating accounts they did not request.",
    ACCOUNT_FIELDS,
    required=("code", "name", "type"),
    minimum_role=UserProfile.Role.ADMIN,
    access="write",
)
def create_account(user, args):
    data = {key: args.get(key, "") for key in ACCOUNT_FIELDS}
    data["is_active"] = True
    account = save_account(user, AccountForm(data))
    return {"account": account_json(account, Decimal("0.00"))}


@tool(
    "update_account",
    "Rename, renumber, describe, deactivate, or reactivate an account. Only the fields you pass change. Type and subtype are locked once the account has activity.",
    {"account_id": {"type": "integer"}, **ACCOUNT_FIELDS, "is_active": {"type": "boolean"}},
    required=("account_id",),
    minimum_role=UserProfile.Role.ADMIN,
    access="write",
)
def update_account(user, args):
    account = get_account(required(args, "account_id"))
    before = account_json(account)
    data = {key: args.get(key, before[key]) for key in [*ACCOUNT_FIELDS, "is_active"]}
    account = save_account(user, AccountForm(data, instance=account), before=before)
    return {"account": account_json(account)}


@tool(
    "list_contacts",
    "List customers, vendors, and owners. Attach a contact to imported transactions when the counterparty is a known one.",
    {"kind": {"type": "string", "enum": Contact.Kind.values}, "include_inactive": {"type": "boolean", "default": False}},
    access="read",
)
def list_contacts(user, args):
    contacts = Contact.objects.all()
    if args.get("kind"):
        contacts = contacts.filter(kind=args["kind"])
    if not args.get("include_inactive"):
        contacts = contacts.filter(is_active=True)
    return {"contacts": [contact_json(item) for item in contacts]}


@tool(
    "create_contact",
    "Add a customer, vendor, or owner.",
    {"name": {"type": "string"}, "kind": {"type": "string", "enum": Contact.Kind.values}, "email": {"type": "string"}, "phone": {"type": "string"}, "notes": {"type": "string"}},
    required=("name", "kind"),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
)
def create_contact(user, args):
    form = ContactForm({"name": args.get("name", ""), "kind": args.get("kind", ""), "email": args.get("email", ""), "phone": args.get("phone", ""), "notes": args.get("notes", ""), "address": "", "is_active": True})
    if not form.is_valid():
        raise ValidationError(form.errors.as_data())
    contact = form.save()
    record_audit(user, "created", contact, after=contact_json(contact))
    return {"contact": contact_json(contact)}


CONTACT_FIELDS = ("name", "kind", "email", "phone", "address", "notes", "is_active")


@tool(
    "update_contact",
    "Edit a customer, vendor, or owner; only the fields you pass change. Set is_active=false to retire a contact without losing its history.",
    {
        "contact_id": {"type": "integer"},
        "name": {"type": "string"},
        "kind": {"type": "string", "enum": Contact.Kind.values},
        "email": {"type": "string"},
        "phone": {"type": "string"},
        "address": {"type": "string"},
        "notes": {"type": "string"},
        "is_active": {"type": "boolean"},
    },
    required=("contact_id",),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
)
def update_contact(user, args):
    contact = get_contact(required(args, "contact_id"))
    before = contact_json(contact)
    data = {field: args.get(field, getattr(contact, field)) for field in CONTACT_FIELDS}
    form = ContactForm(data, instance=contact)
    if not form.is_valid():
        raise ValidationError(form.errors.as_data())
    contact = form.save()
    record_audit(user, "updated", contact, before=before, after=contact_json(contact))
    return {"contact": contact_json(contact)}


# -- Transactions -------------------------------------------------------------


@tool(
    "search_transactions",
    "Find transactions by text, account, or date range, newest first. Each result lists its lines with accounts, debits, and credits.",
    {
        "query": {"type": "string", "description": "Matches number, description, memo, or contact name."},
        "account_id": {"type": "integer"},
        "start": {"type": "string", "description": "YYYY-MM-DD"},
        "end": {"type": "string", "description": "YYYY-MM-DD"},
        "include_deleted": {"type": "boolean", "default": False},
        "limit": {"type": "integer", "default": 50, "minimum": 1, "maximum": 200},
    },
    access="read",
)
def search_transactions(user, args):
    entries = entries_queryset()
    if not args.get("include_deleted"):
        entries = entries.exclude(status=JournalEntry.Status.DELETED)
    if args.get("query"):
        query = args["query"].strip()
        entries = entries.filter(Q(number__icontains=query) | Q(description__icontains=query) | Q(memo__icontains=query) | Q(contact__name__icontains=query))
    if args.get("account_id"):
        entries = entries.filter(lines__account_id=args["account_id"])
    if args.get("start"):
        entries = entries.filter(date__gte=parse_date(args["start"], "start"))
    if args.get("end"):
        entries = entries.filter(date__lte=parse_date(args["end"], "end"))
    limit = min(max(int(args.get("limit") or 50), 1), 200)
    return {"transactions": [entry_summary(item) for item in entries.distinct()[:limit]]}


# Words that say how a payment was made rather than who it was made to.
NOISE_WORDS = {
    "ach", "card", "checkcard", "com", "debit", "credit", "inc", "llc", "ltd", "online", "pending", "pos",
    "purchase", "recurring", "the", "visa", "mastercard", "amex", "www", "pmt", "ppd", "web", "id",
}
CASH_SUBTYPES = {Account.Subtype.BANK, Account.Subtype.CASH, Account.Subtype.CREDIT_CARD}


def merchant_words(description):
    """The first two words that name the counterparty, e.g. 'SQ *BLUE BOTTLE #42' -> ['blue', 'bottle']."""
    words = re.findall(r"[a-z]{3,}", description.lower())
    meaningful = [word for word in words if word not in NOISE_WORDS]
    return (meaningful or words)[:2]


@tool(
    "categorization_history",
    "For each statement description, show which accounts similar past transactions were booked to, most used first. Use it to keep categorization consistent with the business's history.",
    {
        "descriptions": {"type": "array", "items": {"type": "string"}, "maxItems": 200},
        "bank_account_id": {"type": "integer", "description": "The statement's own account, left out of the results. Without it, bank, cash, and credit card accounts are left out."},
    },
    required=("descriptions",),
    access="read",
)
def categorization_history(user, args):
    descriptions = args.get("descriptions") or []
    if not isinstance(descriptions, list) or len(descriptions) > 200:
        raise ToolError("descriptions must be a list of at most 200 strings.")
    excluded = args.get("bank_account_id")
    results = []
    cache = {}
    for description in descriptions:
        words = tuple(merchant_words(str(description)))
        if words not in cache:
            cache[words] = history_for(words, excluded)
        results.append({"description": description, "matched_on": " ".join(words), "accounts": cache[words]})
    return {"history": results}


def history_for(words, excluded_account_id):
    if not words:
        return []
    entries = entries_queryset().filter(status=JournalEntry.Status.POSTED)
    for word in words:
        entries = entries.filter(description__icontains=word)
    tally = {}
    for entry in entries.order_by("-date")[:200]:
        lines = [line for line in entry.lines.all() if line.account_id != excluded_account_id]
        if excluded_account_id is None:
            lines = [line for line in lines if line.account.subtype not in CASH_SUBTYPES] or lines
        for account in {line.account for line in lines}:
            row = tally.setdefault(account.pk, {"account_id": account.pk, "account": str(account), "times_used": 0, "last_used": entry.date.isoformat(), "example": entry.description})
            row["times_used"] += 1
    return sorted(tally.values(), key=lambda row: -row["times_used"])[:5]


IMPORT_ROW = {
    "type": "object",
    "properties": {
        "date": {"type": "string", "description": "YYYY-MM-DD"},
        "description": {"type": "string", "description": "The statement description as written. Without a reference, re-imports are matched on it, so do not reword it."},
        "amount": {"type": "string", "description": "Signed from the statement account's view: negative is money out or a charge, positive is money in."},
        "category_account_id": {"type": "integer", "description": "The account on the other side, e.g. an expense or revenue account. For a transfer between two of the business's own accounts, the other bank, cash, or credit card account."},
        "contact_id": {"type": "integer"},
        "memo": {"type": "string"},
        "reference": {"type": "string", "description": "The bank's own transaction id, if the CSV has one. Otherwise LiteBooks fingerprints the row."},
        "match_transaction_id": {"type": "integer", "description": "Resolves an ambiguous_transfer or ambiguous_owner_activity: link the row to this existing transaction (one of its candidate_transaction_ids) instead of posting a new one."},
        "force_new": {"type": "boolean", "description": "Resolves an ambiguous_transfer, an ambiguous_owner_activity, or a wrong match: post the row as a new transaction without looking for an existing one to link."},
        "owner_id": {"type": "integer", "description": "For owner money: the owner contact (kind owner) the row belongs to. Give with owner_activity_kind; the row is then posted as owner activity tagged to this owner, exactly as record_owner_activity would."},
        "owner_activity_kind": {"type": "string", "enum": OwnerActivity.Kind.values, "description": "With owner_id. contribution (money in, category an owner_contribution account), draw (money out, owner_draw account), loan_in (money in, owner_loan_payable account), or loan_repayment (money out, owner_loan_payable account, no more than the business owes the owner). Bank and cash statements only."},
    },
    "required": ["date", "description", "amount", "category_account_id"],
    "additionalProperties": False,
}


normalized = transfers.normalized
import_ref = transfers.statement_import_ref


def possible_duplicates(statement_account, row, batch_refs):
    side = "debit" if row["amount"] > 0 else "credit"
    entries = JournalEntry.objects.filter(
        status=JournalEntry.Status.POSTED,
        date=row["date"],
        lines__account=statement_account,
        **{f"lines__{side}": abs(row["amount"])},
    ).exclude(import_ref__in=batch_refs).distinct()[:3]
    return [{"id": entry.pk, "number": entry.number, "description": entry.description, "import_ref": entry.import_ref} for entry in entries]


def transfer_ref(entry):
    return {"id": entry.pk, "number": entry.number, "date": entry.date.isoformat(), "description": entry.description}


def owner_activity_candidate(activity):
    entry = activity.journal_entry
    return {
        "owner_activity_id": activity.pk,
        "transaction_id": entry.pk,
        "number": entry.number,
        "date": entry.date.isoformat(),
        "owner": {"id": activity.owner_id, "name": activity.owner.name},
        "kind": activity.kind,
        "amount": money(activity.amount),
    }


def chosen_transfer(pk, claimed):
    try:
        entry = JournalEntry.objects.prefetch_related("lines").get(pk=pk)
    except (JournalEntry.DoesNotExist, ValueError, TypeError) as exc:
        raise ToolError(f"match_transaction_id {pk!r} is not a transaction.") from exc
    if entry.pk in claimed:
        raise ToolError(f"match_transaction_id: another row in this batch is already linked to transaction #{entry.pk}.")
    return entry


@tool(
    "import_transactions",
    "Book statement rows against one bank, cash, or credit card account, one transaction per row. Run with dry_run=true first and show the user the result; nothing is posted unless dry_run is false and every row is valid. Rows already imported are skipped. "
    "A row categorized to another bank, cash, or credit card account is a transfer: if exactly one existing transaction already records it (same two accounts, same amount to the cent, dated within the transfer match window, not yet linked to this statement, in an open month), the row comes back matched_transfer and is linked to that transaction instead of being posted again. "
    "If several match, the row comes back ambiguous_transfer with candidate_transaction_ids and is not posted; import it again with match_transaction_id or force_new on that row. "
    "Rows not categorized as transfers that look like one carry a possible_transfer warning. "
    "Owner money: give owner_id and owner_activity_kind on a row to post it as owner activity tagged to that owner (category must be the matching owner equity or loan account). "
    "A row categorized to an owner equity or loan account whose amount matches an existing owner activity with no statement link yet (same bank or cash account, same amount and direction to the cent, dated within the transfer match window, open month, and the same owner and kind when given) comes back matched_owner_activity and is linked to it instead of being posted; several matches come back ambiguous_owner_activity with candidate_transaction_ids, resolved like ambiguous_transfer. "
    "Other rows that match such an unlinked owner activity carry a possible_owner_activity warning.",
    {
        "statement_account_id": {"type": "integer", "description": "The bank, cash, or credit card account the statement belongs to."},
        "rows": {"type": "array", "items": IMPORT_ROW, "maxItems": MAX_IMPORT_ROWS},
        "dry_run": {"type": "boolean", "default": True},
    },
    required=("statement_account_id", "rows"),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
)
def import_transactions(user, args):
    statement_account = get_account(required(args, "statement_account_id"), "statement_account_id")
    if statement_account.type not in {Account.Type.ASSET, Account.Type.LIABILITY}:
        raise ToolError(f"{statement_account} is not an asset or liability account, so it cannot hold a statement.")
    raw_rows = args.get("rows") or []
    if not isinstance(raw_rows, list) or not raw_rows:
        raise ToolError("rows must be a non-empty list.")
    if len(raw_rows) > MAX_IMPORT_ROWS:
        raise ToolError(f"Send at most {MAX_IMPORT_ROWS} rows per call.")
    dry_run = args.get("dry_run", True) is not False
    window_days = transfers.match_window_days()

    results = []
    seen_rows = {}
    seen_refs = set()
    # Existing transfers linked to a row earlier in this batch, so two rows never claim one transfer.
    claimed = set()
    with transaction.atomic():
        for index, raw in enumerate(raw_rows):
            result = {"row": index}
            results.append(result)
            try:
                row = clean_import_row(raw)
                key = (row["date"], row["amount"], normalized(row["description"]))
                occurrence = seen_rows.get(key, 0)
                seen_rows[key] = occurrence + 1
                ref = import_ref(statement_account, {**raw, **row}, occurrence)
                result["import_ref"] = ref
                if ref in seen_refs:
                    raise ToolError("Another row in this batch has the same reference.")
                seen_refs.add(ref)
                existing = transfers.entry_for_ref(ref)
                if existing:
                    result.update(status="already_imported", entry={"id": existing.pk, "number": existing.number, "status": existing.status})
                    continue
                # An unknown category is reported below, after the duplicate check, as it always was.
                try:
                    category = get_account(row["category_account_id"], "category_account_id")
                except ToolError:
                    category = None

                owner = get_contact(row["owner_id"], "owner_id") if row["owner_id"] is not None else None
                kind = row["owner_activity_kind"]
                has_owner_fields = owner is not None or kind is not None
                if has_owner_fields:
                    if category is None:
                        get_account(row["category_account_id"], "category_account_id")
                    problem = owner_links.check_row_fields(owner=owner, kind=kind, category=category, amount=row["amount"])
                    if problem:
                        raise ToolError(problem)
                    if statement_account.subtype not in owner_links.OWNER_CASH_SUBTYPES:
                        raise ToolError(f"Owner activity moves through a bank or cash account, and {statement_account} is not one. Book this row without owner_id and owner_activity_kind.")
                    if row["contact_id"] not in (None, "") and str(row["contact_id"]) != str(owner.pk):
                        raise ToolError("contact_id must be left out or equal owner_id on an owner activity row.")
                owner_row = has_owner_fields or owner_links.is_owner_account(category)

                matched = None
                matched_activity = None
                if row["match_transaction_id"] is not None:
                    if category is None:
                        get_account(row["category_account_id"], "category_account_id")
                    chosen = chosen_transfer(row["match_transaction_id"], claimed)
                    chosen_activity = owner_links.activities_queryset().filter(journal_entry=chosen).first()
                    if chosen_activity is not None:
                        problem = owner_links.explain_mismatch(activity=chosen_activity, statement_account=statement_account, row=row, window_days=window_days, owner=owner, kind=kind, category=category)
                        matched_activity = chosen_activity
                    elif has_owner_fields:
                        problem = f"transaction #{chosen.pk} is not an owner activity. Call list_unlinked_owner_activity for ones that can be linked."
                    else:
                        problem = transfers.explain_mismatch(entry=chosen, statement_account=statement_account, category=category, row=row, window_days=window_days)
                        matched = chosen
                    if problem:
                        raise ToolError(f"match_transaction_id: {problem}")
                elif category is not None and not row["force_new"] and owner_row:
                    found = owner_links.candidates(statement_account=statement_account, row=row, window_days=window_days, owner=owner, kind=kind, category=category, exclude_entry_ids=claimed)
                    if len(found) > 1:
                        result.update(
                            status="ambiguous_owner_activity",
                            category=str(category),
                            candidate_transaction_ids=[activity.journal_entry_id for activity in found],
                            candidates=[owner_activity_candidate(activity) for activity in found],
                        )
                        continue
                    matched_activity = found[0] if found else None
                elif category is not None and not row["force_new"] and transfers.is_cash_account(category) and category != statement_account:
                    candidates = transfers.transfer_candidates(statement_account=statement_account, row=row, window_days=window_days, other_account=category, exclude_ids=claimed)
                    if len(candidates) > 1:
                        result.update(
                            status="ambiguous_transfer",
                            category=str(category),
                            candidate_transaction_ids=[entry.pk for entry in candidates],
                            candidates=[transfer_ref(entry) for entry in candidates],
                        )
                        continue
                    matched = candidates[0] if candidates else None
                if matched is not None:
                    claimed.add(matched.pk)
                    if not dry_run:
                        transfers.link_import_ref(entry=matched, account=statement_account, ref=ref, user=user, row=row)
                    result.update(status="matched_transfer", category=str(category), matched_transaction_id=matched.pk, entry=transfer_ref(matched))
                    continue
                if matched_activity is not None:
                    claimed.add(matched_activity.journal_entry_id)
                    if not dry_run:
                        owner_links.link(activity=matched_activity, account=statement_account, ref=ref, user=user, row=row)
                    result.update(
                        status="matched_owner_activity",
                        category=str(category),
                        matched_transaction_id=matched_activity.journal_entry_id,
                        owner_activity=owner_activity_candidate(matched_activity),
                        entry=transfer_ref(matched_activity.journal_entry),
                    )
                    continue

                warnings = []
                if category is not None and not row["force_new"] and not transfers.is_cash_account(category):
                    lookalikes = transfers.transfer_candidates(statement_account=statement_account, row=row, window_days=window_days, exclude_ids=claimed)
                    warnings = [f"possible_transfer: matches transaction #{entry.pk}" for entry in lookalikes]
                if category is not None and not row["force_new"] and not owner_row and not transfers.is_cash_account(category):
                    for activity in owner_links.candidates(statement_account=statement_account, row=row, window_days=window_days, exclude_entry_ids=claimed):
                        warnings.append(f"possible_owner_activity: matches owner activity #{activity.pk} (transaction #{activity.journal_entry_id}, {activity.get_kind_display().lower()} by {activity.owner.name} on {activity.journal_entry.date.isoformat()}), which has no statement row linked yet")
                duplicates = possible_duplicates(statement_account, row, seen_refs)
                if duplicates:
                    result["possible_duplicates"] = duplicates
                if category is None:
                    category = get_account(row["category_account_id"], "category_account_id")
                if has_owner_fields:
                    with transaction.atomic():
                        activity = create_owner_activity(
                            owner=owner,
                            kind=kind,
                            activity_date=row["date"],
                            amount=abs(row["amount"]),
                            cash_account=statement_account,
                            offset_account=category,
                            memo=row["memo"] or f"Statement: {row['description']}",
                            user=user,
                            import_ref=ref,
                        )
                    result.update(status="ready", category=str(category), owner={"id": owner.pk, "name": owner.name}, owner_activity_kind=kind)
                    if warnings:
                        result["warnings"] = warnings
                    if not dry_run:
                        result["entry"] = {"id": activity.journal_entry.pk, "number": activity.journal_entry.number}
                        result["owner_activity_id"] = activity.pk
                    continue
                amount = abs(row["amount"])
                statement_side = {"debit": amount, "credit": 0} if row["amount"] > 0 else {"debit": 0, "credit": amount}
                category_side = {"debit": statement_side["credit"], "credit": statement_side["debit"]}
                with transaction.atomic():
                    entry = create_entry(
                        entry_date=row["date"],
                        description=row["description"],
                        memo=row["memo"],
                        contact=get_contact(raw.get("contact_id")),
                        user=user,
                        import_ref=ref,
                        lines=[
                            {"account": statement_account, "owner": None, **statement_side},
                            {"account": category, "owner": None, **category_side},
                        ],
                    )
                    TransactionImportRef.objects.create(entry=entry, account=statement_account, import_ref=ref)
                result.update(status="ready", category=str(category))
                if warnings:
                    result["warnings"] = warnings
                if not dry_run:
                    result["entry"] = {"id": entry.pk, "number": entry.number}
            except (ToolError, ValidationError, ObjectDoesNotExist) as error:
                result.update(status="error", error=error_text(error))

        counts = {}
        for result in results:
            counts[result["status"]] = counts.get(result["status"], 0) + 1
        counts["possible_duplicate"] = sum(1 for result in results if result.get("possible_duplicates"))
        counts.setdefault("matched_transfer", 0)
        counts.setdefault("ambiguous_transfer", 0)
        # Present only when a row has one, so imports without owner money report exactly as before.
        failed = counts.get("error", 0)
        if dry_run or failed:
            transaction.set_rollback(True)

    if dry_run:
        outcome = "Dry run only: nothing was posted."
    elif failed:
        outcome = f"Nothing was posted because {failed} row(s) have errors. Fix them and import again."
    else:
        for result in results:
            if result["status"] == "ready":
                result["status"] = "posted"
        counts["posted"] = counts.pop("ready", 0)
        outcome = f"Posted {counts['posted']} transaction(s)."
        if counts["matched_transfer"]:
            outcome += f" Linked {counts['matched_transfer']} row(s) to transfers already on the books."
        if counts["ambiguous_transfer"]:
            outcome += f" {counts['ambiguous_transfer']} row(s) match more than one existing transfer and were not posted: import them again with match_transaction_id or force_new."
        if counts.get("matched_owner_activity"):
            outcome += f" Linked {counts['matched_owner_activity']} row(s) to owner activity already on the books."
        if counts.get("ambiguous_owner_activity"):
            outcome += f" {counts['ambiguous_owner_activity']} row(s) match more than one existing owner activity and were not posted: import them again with match_transaction_id or force_new."
        # The account is up to date through this statement even when every row was already booked.
        mark_synced(statement_account)
    return {"outcome": outcome, "dry_run": dry_run, "statement_account": str(statement_account), "transfer_match_window_days": window_days, "counts": counts, "rows": results}


@tool(
    "list_unlinked_transfers",
    "List transfers between two bank, cash, or credit card accounts where at least one side has not been linked to a statement row yet. "
    "Each unlinked side's statement row still needs importing (it will come back matched_transfer, categorized to the other account) or skipping. "
    "statement_amount is what that row should show, signed from that account's view. Nothing is changed.",
    {
        "account_id": {"type": "integer", "description": "Only transfers touching this account."},
        "start": {"type": "string", "description": "YYYY-MM-DD"},
        "end": {"type": "string", "description": "YYYY-MM-DD"},
    },
    required=("start", "end"),
    access="read",
)
def list_unlinked_transfers(user, args):
    start = parse_date(required(args, "start"), "start")
    end = parse_date(required(args, "end"), "end")
    if start > end:
        raise ToolError("start must be on or before end.")
    account = get_account(args["account_id"]) if args.get("account_id") is not None else None
    items = []
    for item in transfers.unlinked_transfers(start=start, end=end, account=account):
        entry = item["entry"]
        sides = [{"account": account_ref(side["account"]), "linked": side["linked"], "statement_amount": money(side["statement_amount"])} for side in item["sides"]]
        items.append({
            "transaction_id": entry.pk,
            "number": entry.number,
            "date": entry.date.isoformat(),
            "description": entry.description,
            "amount": money(sum((line.debit for line in entry.lines.all()), Decimal("0.00"))),
            "accounts": [side["account"] for side in sides],
            "sides": sides,
            "unlinked_account_ids": [side["account"]["id"] for side in sides if not side["linked"]],
            "period_closed": item["period_closed"],
        })
    return {"start": start.isoformat(), "end": end.isoformat(), "transfer_match_window_days": transfers.match_window_days(), "transfers": items}


@tool(
    "list_unlinked_owner_activity",
    "List owner contributions, draws, loans, and loan repayments that have no bank or cash statement row linked yet. "
    "Importing that statement row (categorized to the activity's owner equity or loan account) links it as matched_owner_activity; link_owner_activity_to_statement links one by hand. "
    "statement_amount is what the bank row should show, signed from the cash account's view: positive for money in, negative for money out. Deleted activity is left out. Nothing is changed.",
    {
        "start": {"type": "string", "description": "YYYY-MM-DD"},
        "end": {"type": "string", "description": "YYYY-MM-DD"},
        "account_id": {"type": "integer", "description": "Only activity through this bank or cash account."},
        "owner_id": {"type": "integer", "description": "Only this owner's activity."},
    },
    required=("start", "end"),
    access="read",
)
def list_unlinked_owner_activity(user, args):
    start = parse_date(required(args, "start"), "start")
    end = parse_date(required(args, "end"), "end")
    if start > end:
        raise ToolError("start must be on or before end.")
    account = get_account(args["account_id"]) if args.get("account_id") is not None else None
    owner = get_owner(args["owner_id"]) if args.get("owner_id") is not None else None
    items = []
    for item in owner_links.unlinked(start=start, end=end, account=account, owner=owner):
        activity = item["activity"]
        entry = activity.journal_entry
        items.append({
            "id": activity.pk,
            "transaction_id": entry.pk,
            "number": entry.number,
            "date": entry.date.isoformat(),
            "owner": {"id": activity.owner_id, "name": activity.owner.name},
            "kind": activity.kind,
            "amount": money(activity.amount),
            "cash_account": account_ref(item["cash_account"]),
            "offset_account": account_ref(owner_links.offset_account(activity)) if owner_links.offset_account(activity) else None,
            "memo": entry.memo,
            "statement_amount": money(item["statement_amount"]),
            "period_closed": item["period_closed"],
        })
    return {"start": start.isoformat(), "end": end.isoformat(), "transfer_match_window_days": transfers.match_window_days(), "activities": items}


@tool(
    "link_owner_activity_to_statement",
    "Tie an existing owner activity to its bank or cash statement row without posting anything: the row's import ref is computed exactly as import_transactions would and stored on the activity's transaction, so importing that statement later skips the row as already imported. "
    "Give the row as the statement shows it. Refused when the account or signed amount does not match the activity, the activity is already linked to that account's statement, the row is already booked, or the activity's month is closed. "
    "Run with dry_run=true first and link only after the user approves.",
    {
        "owner_activity_id": {"type": "integer", "description": "From list_unlinked_owner_activity or list_owner_activity."},
        "statement_account_id": {"type": "integer", "description": "The bank or cash account whose statement shows the row."},
        "date": {"type": "string", "description": "The row's date, YYYY-MM-DD."},
        "description": {"type": "string", "description": "The row's description exactly as on the statement, as it would be sent to import_transactions."},
        "amount": {"type": "string", "description": "Signed from the statement account's view, as import_transactions takes it: positive for a contribution or owner loan, negative for a draw or repayment."},
        "reference": {"type": "string", "description": "The bank's own transaction id, if the statement has one."},
        "occurrence": {"type": "integer", "default": 0, "minimum": 0, "description": "Only for rows without a reference: when the statement has several identical rows (same date, amount, and description), which one this is, counting from 0 in statement order."},
        "dry_run": {"type": "boolean", "default": True},
    },
    required=("owner_activity_id", "statement_account_id", "date", "description", "amount"),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
)
def link_owner_activity_to_statement(user, args):
    try:
        activity = owner_links.activities_queryset().get(pk=required(args, "owner_activity_id"))
    except (OwnerActivity.DoesNotExist, ValueError, TypeError) as exc:
        raise ToolError(f"owner_activity_id {args.get('owner_activity_id')!r} is not an owner activity. Call list_unlinked_owner_activity for valid ids.") from exc
    statement_account = get_account(required(args, "statement_account_id"), "statement_account_id")
    occurrence = args.get("occurrence", 0)
    if isinstance(occurrence, bool) or not isinstance(occurrence, int):
        raise ToolError("occurrence must be a whole number.")
    dry_run = args.get("dry_run", True) is not False
    with transaction.atomic():
        linked = owner_links.link_to_statement_row(
            activity=activity,
            statement_account=statement_account,
            row_date=parse_date(required(args, "date")),
            description=required(args, "description"),
            amount=parse_amount(required(args, "amount")),
            reference=args.get("reference") or "",
            occurrence=occurrence,
            user=user,
            dry_run=dry_run,
        )
    return {
        "outcome": "Dry run only: nothing was linked." if dry_run else f"Linked owner activity #{activity.pk} to the {statement_account} statement row.",
        "dry_run": dry_run,
        "status": "ready" if dry_run else "linked",
        "import_ref": linked["import_ref"],
        "warnings": linked["warnings"],
        "activity": owner_activity_summary(get_owner_activity(activity.pk)),
    }


def clean_import_row(raw):
    if not isinstance(raw, dict):
        raise ToolError("Each row must be an object.")
    description = " ".join(str(raw.get("description") or "").split())
    if not description:
        raise ToolError("description is required.")
    amount = parse_amount(required(raw, "amount"))
    if not amount:
        raise ToolError("amount cannot be zero.")
    match_id = raw.get("match_transaction_id")
    if match_id is not None and (isinstance(match_id, bool) or not isinstance(match_id, int)):
        raise ToolError(f"match_transaction_id must be a transaction id, not {match_id!r}.")
    force_new = raw.get("force_new", False)
    if not isinstance(force_new, bool):
        raise ToolError("force_new must be true or false.")
    if match_id is not None and force_new:
        raise ToolError("Pass match_transaction_id or force_new, not both.")
    owner_id = raw.get("owner_id")
    if owner_id is not None and (isinstance(owner_id, bool) or not isinstance(owner_id, int)):
        raise ToolError(f"owner_id must be a contact id, not {owner_id!r}.")
    owner_kind = raw.get("owner_activity_kind")
    if owner_kind is not None and owner_kind not in OwnerActivity.Kind.values:
        raise ToolError(f"owner_activity_kind must be one of {', '.join(OwnerActivity.Kind.values)}, not {owner_kind!r}.")
    return {
        "date": parse_date(required(raw, "date")),
        "description": description[:240],
        "amount": amount,
        "category_account_id": required(raw, "category_account_id"),
        "memo": str(raw.get("memo") or "").strip(),
        "match_transaction_id": match_id,
        "force_new": force_new,
        "contact_id": raw.get("contact_id"),
        "owner_id": owner_id,
        "owner_activity_kind": owner_kind,
    }


LINE = {
    "type": "object",
    "properties": {
        "account_id": {"type": "integer"},
        "debit": {"type": "string"},
        "credit": {"type": "string"},
        "description": {"type": "string"},
        "owner_id": {"type": ["integer", "null"], "description": "The owner contact this line belongs to, for owner contribution, draw, and loan accounts. Owner balances are tracked by it."},
    },
    "required": ["account_id"],
    "additionalProperties": False,
}


def parse_lines(raw_lines):
    lines = []
    for index, line in enumerate(raw_lines):
        owner = get_contact(line.get("owner_id"), f"lines.{index}.owner_id")
        if owner and owner.kind != Contact.Kind.OWNER:
            raise ToolError(f"lines.{index}.owner_id {owner.pk} is not an owner contact.")
        lines.append({
            "account": get_account(line.get("account_id"), f"lines.{index}.account_id"),
            "description": str(line.get("description") or ""),
            "debit": parse_amount(line.get("debit") or 0, f"lines.{index}.debit"),
            "credit": parse_amount(line.get("credit") or 0, f"lines.{index}.credit"),
            "owner": owner,
        })
    return lines


@tool(
    "update_transaction",
    "Edit a general journal transaction, for example to recategorize it. Only the fields you pass change; lines, when given, replace all existing lines and must balance. Invoice and bill entries are edited with update_document and owner entries with update_owner_activity; payment entries are edited in the web app.",
    {
        "transaction_id": {"type": "integer"},
        "date": {"type": "string", "description": "YYYY-MM-DD"},
        "description": {"type": "string"},
        "memo": {"type": "string"},
        "contact_id": {"type": ["integer", "null"], "description": "null removes the contact."},
        "lines": {"type": "array", "items": LINE, "minItems": 2},
    },
    required=("transaction_id",),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
)
def update_transaction(user, args):
    entry = entries_queryset().get(pk=required(args, "transaction_id"))
    if "lines" in args:
        lines = parse_lines(args["lines"])
    else:
        lines = [{"account": line.account, "description": line.description, "debit": line.debit, "credit": line.credit, "owner": line.owner} for line in entry.lines.all()]
    entry = update_entry(
        entry=entry,
        entry_date=parse_date(args["date"]) if "date" in args else entry.date,
        description=str(args.get("description", entry.description)).strip(),
        memo=str(args.get("memo", entry.memo)).strip(),
        contact=get_contact(args["contact_id"]) if "contact_id" in args else entry.contact,
        linked_entry=entry.linked_entry,
        user=user,
        lines=lines,
    )
    return {"transaction": entry_summary(entries_queryset().get(pk=entry.pk))}


@tool(
    "delete_transaction",
    "Delete a general journal transaction. It stays in the audit history and can be brought back with restore_transaction.",
    {"transaction_id": {"type": "integer"}, "reason": {"type": "string"}},
    required=("transaction_id", "reason"),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
    destructive=True,
)
def delete_transaction(user, args):
    entry = entries_queryset().get(pk=required(args, "transaction_id"))
    entry = delete_entry(entry=entry, user=user, reason=str(args.get("reason") or ""))
    return {"transaction": entry_summary(entry)}


@tool(
    "restore_transaction",
    "Bring back a deleted transaction exactly as it was. Its month must still be open and its accounts active.",
    {"transaction_id": {"type": "integer"}},
    required=("transaction_id",),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
)
def restore_transaction(user, args):
    entry = entries_queryset().get(pk=required(args, "transaction_id"))
    entry = restore_entry(entry=entry, user=user)
    return {"transaction": entry_summary(entries_queryset().get(pk=entry.pk))}


@tool(
    "create_journal_entry",
    "Post a general journal entry: adjusting, accrual, reclassification, depreciation, or correcting entries. Lines must balance and touch at least two accounts; each line has a debit or a credit, not both. Propose the entry to the user before posting it. Use create_document for invoices and bills, record_payment for their payments, and record_owner_activity for owner contributions, draws, and loans, so those stay tied to their source records.",
    {
        "date": {"type": "string", "description": "YYYY-MM-DD. The month must be open."},
        "description": {"type": "string"},
        "memo": {"type": "string", "description": "Why the entry was made, for the reviewer."},
        "contact_id": {"type": ["integer", "null"]},
        "lines": {"type": "array", "items": LINE, "minItems": 2},
    },
    required=("date", "description", "lines"),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
)
def create_journal_entry(user, args):
    entry = create_entry(
        entry_date=parse_date(required(args, "date")),
        description=str(required(args, "description")).strip()[:240],
        memo=str(args.get("memo") or "").strip(),
        contact=get_contact(args.get("contact_id")),
        lines=parse_lines(args.get("lines") or []),
        user=user,
    )
    return {"transaction": entry_summary(entries_queryset().get(pk=entry.pk))}


@tool(
    "get_transaction",
    "Show one transaction in full: its lines, who created, posted, or deleted it, its attachments, the invoice, bill, payment, or owner activity it came from, and any linked transaction.",
    {"transaction_id": {"type": "integer"}},
    required=("transaction_id",),
    access="read",
)
def get_transaction(user, args):
    entry = (
        JournalEntry.objects
        .select_related("contact", "linked_entry", "created_by", "posted_by", "deleted_by")
        .prefetch_related("lines__account", "lines__owner", "attachments")
        .get(pk=required(args, "transaction_id"))
    )
    result = entry_summary(entry)
    for line, data in zip(entry.lines.all(), result["lines"]):
        data["owner"] = {"id": line.owner_id, "name": line.owner.name} if line.owner else None
    result.update({
        "created_by": entry.created_by.username,
        "posted_by": entry.posted_by.username if entry.posted_by else None,
        "posted_at": entry.posted_at.isoformat() if entry.posted_at else None,
        "deleted_by": entry.deleted_by.username if entry.deleted_by else None,
        "deleted_at": entry.deleted_at.isoformat() if entry.deleted_at else None,
        "deleted_reason": entry.deleted_reason,
        "linked_transaction": {"id": entry.linked_entry_id, "number": entry.linked_entry.number} if entry.linked_entry else None,
        "attachments": [{
            "id": item.pk,
            "name": item.original_name,
            "content_type": item.content_type,
            "size": item.size,
            "download_path": f"/attachments/{item.pk}/download/",
        } for item in entry.attachments.all()],
        "source_record": source_record(entry),
    })
    return {"transaction": result}


def source_record(entry):
    if hasattr(entry, "business_document"):
        document = entry.business_document
        return {"type": document.kind, "id": document.pk, "number": document.number, "status": document.status, "amount": money(document.amount), "balance_due": money(document.balance_due)}
    if hasattr(entry, "payment"):
        payment = entry.payment
        return {"type": "payment", "id": payment.pk, "amount": money(payment.amount), "document": {"id": payment.document_id, "kind": payment.document.kind, "number": payment.document.number}}
    if hasattr(entry, "owner_activity"):
        activity = entry.owner_activity
        return {"type": "owner_activity", "id": activity.pk, "kind": activity.kind, "owner": {"id": activity.owner_id, "name": activity.owner.name}}
    return None


# -- Invoices, bills, and payments --------------------------------------------

PAID = Coalesce(Sum("payments__amount"), Value(Decimal("0.00"), output_field=DecimalField(max_digits=15, decimal_places=2)))
UNPAID_STATUSES = (BusinessDocument.Status.OPEN, BusinessDocument.Status.PARTIAL)


def documents_queryset():
    return BusinessDocument.objects.select_related("contact", "journal_entry", "control_account", "category_account").annotate(paid=PAID)


def document_summary(document):
    paid = getattr(document, "paid", None)
    paid = document.amount_paid if paid is None else paid
    return {
        "id": document.pk,
        "kind": document.kind,
        "number": document.number,
        "contact": {"id": document.contact_id, "name": document.contact.name},
        "issue_date": document.issue_date.isoformat(),
        "due_date": document.due_date.isoformat(),
        "description": document.description,
        "amount": money(document.amount),
        "amount_paid": money(paid),
        "balance_due": money(document.amount - paid),
        "status": document.status,
        "control_account": account_ref(document.control_account),
        "category_account": account_ref(document.category_account),
        "transaction": {"id": document.journal_entry_id, "number": document.journal_entry.number},
    }


def document_detail(document):
    result = document_summary(document)
    result["can_edit"] = document.status != BusinessDocument.Status.VOID and not document.journal_entry.is_deleted
    result["payments"] = [{
        "id": payment.pk,
        "date": payment.date.isoformat(),
        "amount": money(payment.amount),
        "cash_account": account_ref(payment.cash_account),
        "transaction": {"id": payment.journal_entry_id, "number": payment.journal_entry.number, "memo": payment.journal_entry.memo},
    } for payment in document.payments.select_related("cash_account", "journal_entry").order_by("date", "pk")]
    return result


def get_document(pk, field="document_id"):
    try:
        return documents_queryset().get(pk=pk)
    except (BusinessDocument.DoesNotExist, ValueError, TypeError) as exc:
        raise ToolError(f"{field} {pk!r} is not an invoice or bill. Call list_documents for valid ids.") from exc


DOCUMENT_FIELDS = {
    "number": {"type": "string", "description": "Unique per kind, e.g. INV-1042."},
    "contact_id": {"type": "integer", "description": "A customer for invoices, a vendor for bills (contacts of kind both work for either)."},
    "issue_date": {"type": "string", "description": "YYYY-MM-DD. The document's journal entry posts on this date, so its month must be open."},
    "due_date": {"type": "string", "description": "YYYY-MM-DD, on or after issue_date."},
    "description": {"type": "string"},
    "amount": {"type": "string", "description": "Total, a positive decimal string."},
    "control_account_id": {"type": "integer", "description": "Accounts receivable for invoices, accounts payable for bills."},
    "category_account_id": {"type": "integer", "description": "A revenue account for invoices, an expense account for bills."},
}
DOCUMENT_FORM_FIELDS = {
    "number": "number", "contact_id": "contact", "issue_date": "issue_date", "due_date": "due_date",
    "description": "description", "amount": "amount", "control_account_id": "control_account", "category_account_id": "category_account",
}


def validated_document_fields(kind, data, instance=None):
    """Run the web app's form so the MCP tools enforce exactly the same rules."""
    if "amount" in data:
        data["amount"] = parse_amount(data["amount"])
    form = BusinessDocumentForm({DOCUMENT_FORM_FIELDS[key]: value for key, value in data.items()}, instance=instance, kind=kind)
    if not form.is_valid():
        errors = form.errors.as_data()
        renamed = {next((key for key, name in DOCUMENT_FORM_FIELDS.items() if name == field), field): items for field, items in errors.items()}
        raise ValidationError(renamed)
    cleaned = dict(form.cleaned_data)
    cleaned.pop("attachment", None)
    return cleaned


@tool(
    "list_documents",
    "List invoices and bills with amount, paid, balance due, and status, newest first. Filter by kind, status, contact, date range, or text.",
    {
        "kind": {"type": "string", "enum": BusinessDocument.Kind.values},
        "status": {"type": "string", "enum": [*BusinessDocument.Status.values, "unpaid"], "description": "unpaid means open or partially paid."},
        "contact_id": {"type": "integer"},
        "query": {"type": "string", "description": "Matches number, description, or contact name."},
        "start": {"type": "string", "description": "Issue date on or after, YYYY-MM-DD."},
        "end": {"type": "string", "description": "Issue date on or before, YYYY-MM-DD."},
        "due_before": {"type": "string", "description": "Due date before this day, YYYY-MM-DD. With status=unpaid this lists what is overdue."},
        "limit": {"type": "integer", "default": 100, "minimum": 1, "maximum": 500},
    },
    access="read",
)
def list_documents(user, args):
    documents = documents_queryset()
    if args.get("kind"):
        documents = documents.filter(kind=args["kind"])
    status = args.get("status")
    if status == "unpaid":
        documents = documents.filter(status__in=UNPAID_STATUSES)
    elif status:
        documents = documents.filter(status=status)
    if args.get("contact_id"):
        documents = documents.filter(contact_id=args["contact_id"])
    if args.get("query"):
        query = args["query"].strip()
        documents = documents.filter(Q(number__icontains=query) | Q(description__icontains=query) | Q(contact__name__icontains=query))
    if args.get("start"):
        documents = documents.filter(issue_date__gte=parse_date(args["start"], "start"))
    if args.get("end"):
        documents = documents.filter(issue_date__lte=parse_date(args["end"], "end"))
    if args.get("due_before"):
        documents = documents.filter(due_date__lt=parse_date(args["due_before"], "due_before"))
    limit = min(max(int(args.get("limit") or 100), 1), 500)
    return {"documents": [document_summary(item) for item in documents[:limit]]}


@tool(
    "get_document",
    "Show one invoice or bill in full, including every payment recorded against it and whether it can still be edited.",
    {"document_id": {"type": "integer"}},
    required=("document_id",),
    access="read",
)
def get_document_tool(user, args):
    return {"document": document_detail(get_document(required(args, "document_id")))}


@tool(
    "create_document",
    "Create an invoice or bill and post its journal entry (debit receivable and credit revenue for an invoice; debit expense and credit payable for a bill). Confirm the details with the user before creating it.",
    {"kind": {"type": "string", "enum": BusinessDocument.Kind.values}, **DOCUMENT_FIELDS},
    required=("kind", *DOCUMENT_FIELDS),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
)
def create_document_tool(user, args):
    kind = args.get("kind")
    if kind not in BusinessDocument.Kind.values:
        raise ToolError("kind must be invoice or bill.")
    fields = validated_document_fields(kind, {key: args.get(key, "") for key in DOCUMENT_FIELDS})
    document = create_document(kind=kind, user=user, **fields)
    return {"document": document_detail(get_document(document.pk))}


@tool(
    "update_document",
    "Edit an invoice or bill; only the fields you pass change, and its journal entry is rewritten to match. Once a payment is recorded, the contact and control account are fixed and the amount cannot drop below what has been paid. Void documents cannot be edited.",
    {"document_id": {"type": "integer"}, **DOCUMENT_FIELDS},
    required=("document_id",),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
)
def update_document_tool(user, args):
    document = get_document(required(args, "document_id"))
    current = {
        "number": document.number, "contact_id": document.contact_id, "issue_date": document.issue_date.isoformat(),
        "due_date": document.due_date.isoformat(), "description": document.description, "amount": str(document.amount),
        "control_account_id": document.control_account_id, "category_account_id": document.category_account_id,
    }
    changes = {key: args[key] for key in DOCUMENT_FIELDS if key in args}
    # The form writes cleaned values onto its instance, so give it a fresh copy and let the service work from the stored row.
    fields = validated_document_fields(document.kind, {**current, **changes}, instance=BusinessDocument.objects.get(pk=document.pk))
    update_document(document=document, user=user, **fields)
    return {"document": document_detail(get_document(document.pk))}


@tool(
    "record_payment",
    "Record money received against an invoice or paid against a bill, from or into a bank or cash account. The amount cannot exceed the balance due; partial payments are fine and the document's status follows.",
    {
        "document_id": {"type": "integer"},
        "date": {"type": "string", "description": "YYYY-MM-DD. The month must be open."},
        "amount": {"type": "string", "description": "Positive decimal string, at most the balance due."},
        "cash_account_id": {"type": "integer", "description": "A bank or cash account."},
        "memo": {"type": "string", "description": "e.g. check number or transfer reference."},
    },
    required=("document_id", "date", "amount", "cash_account_id"),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
)
def record_payment(user, args):
    document = get_document(required(args, "document_id"))
    payment = create_payment(
        document=document,
        payment_date=parse_date(required(args, "date")),
        amount=parse_amount(required(args, "amount")),
        cash_account=get_account(required(args, "cash_account_id"), "cash_account_id"),
        memo=str(args.get("memo") or "").strip(),
        user=user,
    )
    return {"payment_transaction_id": payment.journal_entry_id, "document": document_detail(get_document(document.pk))}


# -- Owner activity -----------------------------------------------------------

CASH_ONLY = {Account.Subtype.BANK, Account.Subtype.CASH}


def owner_activities_queryset():
    return OwnerActivity.objects.select_related("owner", "journal_entry").prefetch_related("journal_entry__lines__account")


def owner_activity_accounts(activity):
    lines = list(activity.journal_entry.lines.all())
    cash = next((line.account for line in lines if line.account.subtype in CASH_ONLY), None)
    offset = next((line.account for line in lines if line.account != cash), None)
    return cash, offset


def owner_activity_summary(activity, links=None):
    """links: this activity's statement links, when already fetched for a whole list."""
    entry = activity.journal_entry
    cash, offset = owner_activity_accounts(activity)
    return {
        "id": activity.pk,
        "owner": {"id": activity.owner_id, "name": activity.owner.name},
        "kind": activity.kind,
        "date": entry.date.isoformat(),
        "amount": money(activity.amount),
        "cash_account": account_ref(cash) if cash else None,
        "offset_account": account_ref(offset) if offset else None,
        "memo": entry.memo,
        "transaction": {"id": entry.pk, "number": entry.number, "status": entry.status},
        "statement_links": links if links is not None else owner_links.statement_links([activity])[activity.pk],
    }


def get_owner_activity(pk):
    try:
        return owner_activities_queryset().get(pk=pk)
    except (OwnerActivity.DoesNotExist, ValueError, TypeError) as exc:
        raise ToolError(f"activity_id {pk!r} is not an owner activity. Call list_owner_activity for valid ids.") from exc


def get_owner(pk):
    owner = get_contact(required({"owner_id": pk}, "owner_id"), "owner_id")
    if owner.kind != Contact.Kind.OWNER:
        raise ToolError(f"owner_id {pk!r} is {owner.name}, who is not an owner. Call list_contacts to find owners.")
    return owner


OWNER_ACTIVITY_FIELDS = {
    "owner_id": {"type": "integer", "description": "A contact of kind owner."},
    "kind": {"type": "string", "enum": OwnerActivity.Kind.values, "description": "contribution: owner puts equity in. draw: owner takes money out. loan_in: owner lends the business money. loan_repayment: the business repays an owner loan (no more than it owes them)."},
    "date": {"type": "string", "description": "YYYY-MM-DD. The month must be open."},
    "amount": {"type": "string", "description": "Positive decimal string."},
    "cash_account_id": {"type": "integer", "description": "The bank or cash account the money moved through."},
    "offset_account_id": {"type": "integer", "description": "owner_contribution account for contributions, owner_draw for draws, owner_loan_payable for loans and repayments."},
    "memo": {"type": "string"},
}


@tool(
    "list_owner_activity",
    "List owner contributions, draws, loans, and loan repayments, newest first, with the accounts each used. Deleted ones are left out unless asked for.",
    {
        "owner_id": {"type": "integer"},
        "kind": {"type": "string", "enum": OwnerActivity.Kind.values},
        "start": {"type": "string", "description": "YYYY-MM-DD"},
        "end": {"type": "string", "description": "YYYY-MM-DD"},
        "include_deleted": {"type": "boolean", "default": False},
        "limit": {"type": "integer", "default": 100, "minimum": 1, "maximum": 500},
    },
    access="read",
)
def list_owner_activity(user, args):
    activities = owner_activities_queryset()
    if not args.get("include_deleted"):
        activities = activities.exclude(journal_entry__status=JournalEntry.Status.DELETED)
    if args.get("owner_id"):
        activities = activities.filter(owner_id=args["owner_id"])
    if args.get("kind"):
        activities = activities.filter(kind=args["kind"])
    if args.get("start"):
        activities = activities.filter(journal_entry__date__gte=parse_date(args["start"], "start"))
    if args.get("end"):
        activities = activities.filter(journal_entry__date__lte=parse_date(args["end"], "end"))
    limit = min(max(int(args.get("limit") or 100), 1), 500)
    activities = list(activities[:limit])
    links = owner_links.statement_links(activities)
    return {"activities": [owner_activity_summary(item, links[item.pk]) for item in activities]}


@tool(
    "record_owner_activity",
    "Record money moving between an owner and the business and post its journal entry, tagged to the owner. Confirm the details with the user first.",
    OWNER_ACTIVITY_FIELDS,
    required=("owner_id", "kind", "date", "amount", "cash_account_id", "offset_account_id"),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
)
def record_owner_activity(user, args):
    activity = create_owner_activity(
        owner=get_owner(args.get("owner_id")),
        kind=required(args, "kind"),
        activity_date=parse_date(required(args, "date")),
        amount=parse_amount(required(args, "amount")),
        cash_account=get_account(required(args, "cash_account_id"), "cash_account_id"),
        offset_account=get_account(required(args, "offset_account_id"), "offset_account_id"),
        memo=str(args.get("memo") or "").strip(),
        user=user,
    )
    return {"activity": owner_activity_summary(get_owner_activity(activity.pk))}


@tool(
    "update_owner_activity",
    "Edit an owner contribution, draw, loan, or repayment; only the fields you pass change, and its journal entry is rewritten to match. An edit may not leave an owner repaid more than they lent.",
    {"activity_id": {"type": "integer"}, **OWNER_ACTIVITY_FIELDS},
    required=("activity_id",),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
)
def update_owner_activity_tool(user, args):
    activity = get_owner_activity(required(args, "activity_id"))
    cash, offset = owner_activity_accounts(activity)
    update_owner_activity(
        activity=activity,
        owner=get_owner(args["owner_id"]) if "owner_id" in args else activity.owner,
        kind=args.get("kind", activity.kind),
        activity_date=parse_date(args["date"]) if "date" in args else activity.journal_entry.date,
        amount=parse_amount(args["amount"]) if "amount" in args else activity.amount,
        cash_account=get_account(args["cash_account_id"], "cash_account_id") if "cash_account_id" in args else cash,
        offset_account=get_account(args["offset_account_id"], "offset_account_id") if "offset_account_id" in args else offset,
        memo=str(args.get("memo", activity.journal_entry.memo)).strip(),
        user=user,
    )
    return {"activity": owner_activity_summary(get_owner_activity(activity.pk))}


# -- Closing and review -------------------------------------------------------


def period_json(year, month, period=None):
    closed = period is not None and period.is_closed
    return {
        "year": year,
        "month": month,
        "label": date(year, month, 1).strftime("%B %Y"),
        "is_closed": closed,
        "closed_at": period.closed_at.isoformat() if closed else None,
        "closed_by": period.closed_by.username if closed and period.closed_by else None,
    }


def period_args(args):
    try:
        year, month = int(required(args, "year")), int(required(args, "month"))
        date(year, month, 1)
    except (ValueError, TypeError) as exc:
        raise ToolError("year and month must name a real month, e.g. year=2026, month=3.") from exc
    return year, month


@tool(
    "list_periods",
    "Show which months are closed. Closed months reject every posting, edit, delete, and restore dated in them. Months never closed are open and are not listed unless they fall within year.",
    {"year": {"type": "integer", "description": "List all twelve months of this year, open or closed."}},
    access="read",
)
def list_periods(user, args):
    periods = AccountingPeriod.objects.select_related("closed_by")
    if args.get("year"):
        year = int(args["year"])
        stored = {period.month: period for period in periods.filter(year=year)}
        return {"periods": [period_json(year, month, stored.get(month)) for month in range(1, 13)]}
    return {"closed_periods": [period_json(period.year, period.month, period) for period in periods if period.is_closed]}


def set_period_closed(user, args, closed):
    year, month = period_args(args)
    with transaction.atomic():
        period, _ = AccountingPeriod.objects.select_for_update().get_or_create(year=year, month=month)
        if period.is_closed == closed:
            raise ToolError(f"{period} is already {'closed' if closed else 'open'}.")
        period.closed_at = timezone.now() if closed else None
        period.closed_by = user if closed else None
        period.save(update_fields=["closed_at", "closed_by"])
        record_audit(user, "closed" if closed else "reopened", period, after={"year": year, "month": month, "is_closed": closed})
    return {"period": period_json(year, month, period)}


@tool(
    "close_period",
    "Close a month so nothing dated in it can be posted, edited, deleted, or restored. Run the trial balance and get the user's explicit go-ahead first.",
    {"year": {"type": "integer"}, "month": {"type": "integer", "minimum": 1, "maximum": 12}},
    required=("year", "month"),
    minimum_role=UserProfile.Role.ADMIN,
    access="write",
)
def close_period(user, args):
    return set_period_closed(user, args, closed=True)


@tool(
    "reopen_period",
    "Reopen a closed month so its entries can change again. This undoes a close the business may have reported or filed on, so only do it when the user explicitly asks.",
    {"year": {"type": "integer"}, "month": {"type": "integer", "minimum": 1, "maximum": 12}},
    required=("year", "month"),
    minimum_role=UserProfile.Role.ADMIN,
    access="write",
    destructive=True,
)
def reopen_period(user, args):
    return set_period_closed(user, args, closed=False)


AUDIT_RECORD_TYPES = {
    "transaction": JournalEntry,
    "document": BusinessDocument,
    "payment": Payment,
    "owner_activity": OwnerActivity,
    "account": Account,
    "contact": Contact,
    "period": AccountingPeriod,
    "user": UserProfile,
    "api_token": ApiToken,
    "founder_expense": FounderExpense,
    "founder_expense_settings": FounderExpenseSettings,
}
AUDIT_LABELS = {model._meta.label: name for name, model in AUDIT_RECORD_TYPES.items()}


@tool(
    "search_audit_log",
    "Who changed what and when, newest first, with each record's values before and after. Filter by record type and id (for example a transaction's history), action, user, or date range.",
    {
        "record_type": {"type": "string", "enum": list(AUDIT_RECORD_TYPES)},
        "record_id": {"type": "integer", "description": "With record_type, the history of one record."},
        "action": {"type": "string", "description": "e.g. created, updated, deleted, restored, closed, reopened, withdrew (founder expenses; receipt uploads and removals are founder_expense updates)."},
        "username": {"type": "string"},
        "start": {"type": "string", "description": "YYYY-MM-DD"},
        "end": {"type": "string", "description": "YYYY-MM-DD"},
        "limit": {"type": "integer", "default": 100, "minimum": 1, "maximum": 500},
    },
    access="read",
)
def search_audit_log(user, args):
    events = AuditEvent.objects.select_related("actor")
    if args.get("record_type"):
        if args["record_type"] not in AUDIT_RECORD_TYPES:
            raise ToolError(f"record_type must be one of: {', '.join(AUDIT_RECORD_TYPES)}.")
        events = events.filter(object_type=AUDIT_RECORD_TYPES[args["record_type"]]._meta.label)
    if args.get("record_id") is not None:
        if not args.get("record_type"):
            raise ToolError("record_id needs a record_type, since ids are only unique within a type.")
        events = events.filter(object_id=str(args["record_id"]))
    if args.get("action"):
        events = events.filter(action=args["action"].strip())
    if args.get("username"):
        events = events.filter(actor__username=args["username"].strip())
    if args.get("start"):
        events = events.filter(created_at__date__gte=parse_date(args["start"], "start"))
    if args.get("end"):
        events = events.filter(created_at__date__lte=parse_date(args["end"], "end"))
    limit = min(max(int(args.get("limit") or 100), 1), 500)
    return {"events": [{
        "id": event.pk,
        "at": event.created_at.isoformat(),
        "user": event.actor.username if event.actor else None,
        "action": event.action,
        "record_type": AUDIT_LABELS.get(event.object_type, event.object_type),
        "record_id": event.object_id,
        "before": event.before,
        "after": event.after,
    } for event in events[:limit]]}


# -- Reports ------------------------------------------------------------------
#
# Every report counts posted entries only, the same as the web app's reports.

AS_OF = {"as_of": {"type": "string", "description": "YYYY-MM-DD. Defaults to today."}}


@tool(
    "trial_balance",
    "Every account's debit or credit balance as of a date, with totals. Use it to check that the books balance and as the starting point for review or adjustments.",
    AS_OF,
    access="read",
)
def trial_balance_report(user, args):
    as_of = optional_date(args, "as_of") or date.today()
    rows, debits, credits = trial_balance(as_of)
    return {
        "as_of": as_of.isoformat(),
        "rows": [{"account": account_ref(row["account"]), "debit": money(row["debit_balance"]), "credit": money(row["credit_balance"])} for row in rows if row["debit_balance"] or row["credit_balance"]],
        "total_debits": money(debits),
        "total_credits": money(credits),
    }


@tool(
    "balance_sheet",
    "Assets, liabilities, and equity as of a date. Equity includes current earnings (revenue minus expenses not yet closed to retained earnings).",
    AS_OF,
    access="read",
)
def balance_sheet_report(user, args):
    as_of = optional_date(args, "as_of") or date.today()
    groups = balance_sheet(as_of)
    return {
        "as_of": as_of.isoformat(),
        **{key: {
            "rows": [{"account": account_ref(row["account"]), "balance": money(row["balance"])} for row in group["rows"]],
            "total": money(group["total"]),
            **({"current_earnings": money(group["current_earnings"])} if "current_earnings" in group else {}),
        } for key, group in groups.items()},
    }


@tool(
    "income_statement",
    "Profit and loss for a date range: revenue and expense accounts with totals and net income.",
    {
        "start": {"type": "string", "description": "YYYY-MM-DD. Defaults to January 1 of the end date's year."},
        "end": {"type": "string", "description": "YYYY-MM-DD. Defaults to today."},
    },
    access="read",
)
def income_statement_report(user, args):
    end = optional_date(args, "end") or date.today()
    start = optional_date(args, "start") or date(end.year, 1, 1)
    if start > end:
        raise ToolError("start must be on or before end.")
    statement = income_statement(start, end)
    return {
        "start": start.isoformat(),
        "end": end.isoformat(),
        "revenue": [{"account": account_ref(row["account"]), "balance": money(row["balance"])} for row in statement["revenue"]],
        "expenses": [{"account": account_ref(row["account"]), "balance": money(row["balance"])} for row in statement["expenses"]],
        "revenue_total": money(statement["revenue_total"]),
        "expense_total": money(statement["expense_total"]),
        "net_income": money(statement["net_income"]),
    }


@tool(
    "aging_report",
    "Unpaid invoices (receivables) or bills (payables) as of a date, bucketed by days past due: current, 1-30, 31-60, 61-90, 90+.",
    {
        "kind": {"type": "string", "enum": ["receivables", "payables"]},
        **AS_OF,
    },
    required=("kind",),
    access="read",
)
def aging_report(user, args):
    kinds = {"receivables": BusinessDocument.Kind.INVOICE, "payables": BusinessDocument.Kind.BILL}
    if args.get("kind") not in kinds:
        raise ToolError("kind must be receivables or payables.")
    as_of = optional_date(args, "as_of") or date.today()
    rows, buckets = aging(kinds[args["kind"]], as_of)
    return {
        "kind": args["kind"],
        "as_of": as_of.isoformat(),
        "rows": [{
            "document": {
                "id": row["document"].pk,
                "number": row["document"].number,
                "contact": {"id": row["document"].contact_id, "name": row["document"].contact.name},
                "issue_date": row["document"].issue_date.isoformat(),
                "due_date": row["document"].due_date.isoformat(),
                "amount": money(row["document"].amount),
            },
            "days_past_due": row["days"],
            "bucket": row["bucket"],
            "balance": money(row["balance"]),
        } for row in rows],
        "buckets": {key: money(value) for key, value in buckets.items()},
        "total": money(sum(buckets.values(), Decimal("0.00"))),
    }


@tool(
    "owner_balances",
    "Each owner's cumulative contributions, draws, and what the business owes them on owner loans, as of a date.",
    AS_OF,
    access="read",
)
def owner_balances_report(user, args):
    as_of = optional_date(args, "as_of") or date.today()
    return {
        "as_of": as_of.isoformat(),
        "owners": [{
            "owner": {"id": row["owner"].pk, "name": row["owner"].name},
            "contributions": money(row["contributions"]),
            "draws": money(row["draws"]),
            "owed": money(row["owed"]),
        } for row in owner_balances(as_of)],
    }


@tool(
    "general_ledger",
    "Posted journal lines for a date range in date order, optionally for one account. With account_id, each line carries the account's running balance, starting from its balance the day before start.",
    {
        "start": {"type": "string", "description": "YYYY-MM-DD. Defaults to January 1 of the end date's year."},
        "end": {"type": "string", "description": "YYYY-MM-DD. Defaults to today."},
        "account_id": {"type": "integer"},
        "limit": {"type": "integer", "default": 500, "minimum": 1, "maximum": 2000},
    },
    access="read",
)
def general_ledger(user, args):
    end = optional_date(args, "end") or date.today()
    start = optional_date(args, "start") or date(end.year, 1, 1)
    if start > end:
        raise ToolError("start must be on or before end.")
    limit = min(max(int(args.get("limit") or 500), 1), 2000)
    posted = JournalLine.objects.filter(entry__status=JournalEntry.Status.POSTED)
    lines = posted.filter(entry__date__range=(start, end))
    account = None
    if args.get("account_id"):
        account = get_account(args["account_id"])
        lines = lines.filter(account=account)
    lines = lines.select_related("entry", "account").order_by("entry__date", "entry__number", "sort_order", "pk")
    page = list(lines[:limit + 1])
    truncated = len(page) > limit
    page = page[:limit]

    result = {"start": start.isoformat(), "end": end.isoformat(), "truncated": truncated}
    sign = 1
    balance = Decimal("0.00")
    if account:
        sign = 1 if account.normal_balance == "debit" else -1
        opening = posted.filter(account=account, entry__date__lt=start).aggregate(debits=Sum("debit"), credits=Sum("credit"))
        balance = sign * ((opening["debits"] or Decimal("0.00")) - (opening["credits"] or Decimal("0.00")))
        result.update({"account": account_ref(account), "opening_balance": money(balance)})
    rows = []
    for line in page:
        row = {
            "date": line.entry.date.isoformat(),
            "transaction": {"id": line.entry_id, "number": line.entry.number},
            "account": account_ref(line.account),
            "description": line.description or line.entry.description,
            "debit": money(line.debit),
            "credit": money(line.credit),
        }
        if account:
            balance += sign * (line.debit - line.credit)
            row["balance"] = money(balance)
        rows.append(row)
    result["lines"] = rows
    if account and not truncated:
        result["closing_balance"] = money(balance)
    if truncated:
        result["note"] = f"Only the first {limit} lines are shown. Narrow the date range or raise limit for the rest."
    return result


# -- Partnership allocations ----------------------------------------------------
#
# Read only. Ownership percentages are entered in the web app, and allocations are
# never posted: these tools report how income would be split, nothing more.


@tool(
    "list_owner_interests",
    "Each owner's ownership percentage over time (effective-dated periods, both ends inclusive; a null effective_end is open-ended), plus reserved (unissued) interests such as an option pool.",
    {
        "owner_id": {"type": "integer", "description": "Only this owner's periods."},
        "include_reserved": {"type": "boolean", "default": True},
    },
    access="read",
)
def list_owner_interests(user, args):
    periods = OwnerInterestPeriod.objects.select_related("owner_contact").order_by("owner_contact__name", "effective_start")
    if args.get("owner_id") is not None:
        owner = get_contact(args["owner_id"], "owner_id")
        if owner.kind != Contact.Kind.OWNER:
            raise ToolError(f"owner_id {owner.pk} is a {owner.kind}, not an owner. Call list_contacts with kind=owner.")
        periods = periods.filter(owner_contact=owner)
    result = {"owner_interests": [{key: value for key, value in owner_interest_json(period).items() if key != "id"} for period in periods]}
    if args.get("include_reserved", True):
        result["reserved_interests"] = [{key: value for key, value in reserved_interest_json(period).items() if key != "id"} for period in ReservedInterestPeriod.objects.order_by("label", "effective_start")]
    return result


@tool(
    "ownership_as_of",
    "Every owner's stated and effective ownership percentage on one date. Effective percentages apply the unissued interest policy (pro rata to issued: 45/45 with 10 reserved is 50/50). Owners who have left show 0.",
    {"date": {"type": "string", "description": "YYYY-MM-DD"}},
    required=("date",),
    access="read",
)
def ownership_as_of_tool(user, args):
    return ownership_as_of(parse_date(required(args, "date"), "date"))


@tool(
    "partner_allocation_report",
    "Split a date range's net income or loss among owners under IRC §706(d): the range is cut into segments wherever ownership changes (placed by the convention), each segment's posted revenue and expense is summed by transaction date, and allocated by that segment's effective percentages (each segment's change_dates lists the variation dates, i.e. last days of the outgoing interests, that opened it), rounded with the largest-remainder method so owner amounts add up exactly. Owner totals tie to income_statement net income for the range unless some days have no owners (see unallocated). Defaults come from the company's partnership settings. Nothing is posted.",
    {
        "start": {"type": "string", "description": "YYYY-MM-DD"},
        "end": {"type": "string", "description": "YYYY-MM-DD"},
        "method": {"type": "string", "enum": PartnershipSettings.Method.values, "description": "Override the saved allocation method."},
        "convention": {"type": "string", "enum": PartnershipSettings.Convention.values, "description": "Override the saved convention."},
        "change_day_belongs_to": {"type": "string", "enum": PartnershipSettings.ChangeDay.values, "description": "Under the calendar day convention, whether activity dated on the variation date (the last day of the outgoing interest, i.e. the day before new percentages take effect) goes to the outgoing owners (default, per Treas. Reg. §1.706-4) or the incoming owners. Overrides the saved setting."},
    },
    required=("start", "end"),
    access="read",
)
def partner_allocation_report_tool(user, args):
    start, end = parse_date(required(args, "start"), "start"), parse_date(required(args, "end"), "end")
    if start > end:
        raise ToolError("start must be on or before end.")
    return partner_allocation_report(start, end, method=args.get("method"), convention=args.get("convention"), change_day_belongs_to=args.get("change_day_belongs_to"))


@tool(
    "capital_account_rollforward",
    "Each owner's capital account for a date range: beginning balance, contributions, draws, allocated income or loss (from partner_allocation_report), other equity movements such as capital transferred between owners, and ending balance. The beginning balance includes income allocated in earlier years under the current settings. Nothing is posted.",
    {
        "start": {"type": "string", "description": "YYYY-MM-DD"},
        "end": {"type": "string", "description": "YYYY-MM-DD"},
        "owner_id": {"type": "integer"},
    },
    required=("start", "end"),
    access="read",
)
def capital_account_rollforward_tool(user, args):
    start, end = parse_date(required(args, "start"), "start"), parse_date(required(args, "end"), "end")
    if start > end:
        raise ToolError("start must be on or before end.")
    owner_id = None
    if args.get("owner_id") is not None:
        owner = get_contact(args["owner_id"], "owner_id")
        if owner.kind != Contact.Kind.OWNER:
            raise ToolError(f"owner_id {owner.pk} is a {owner.kind}, not an owner. Call list_contacts with kind=owner.")
        owner_id = owner.pk
    return capital_account_rollforward(start, end, owner_id=owner_id)


# -- Server identity and data freshness ------------------------------------------
#
# Read only. server_info lets an assistant confirm which build it is talking to;
# account_sync_status tells it how current and how accurate the books are.


@tool(
    "server_info",
    "Which LiteBooks build this connection is talking to: app version, git commit, build time, when this server process started, the tools available to your token, and feature flags. Compare git_commit with the expected release to confirm an update is live.",
    {},
    access="read",
)
def server_info(user, args):
    return {
        "app_version": settings.LITEBOOKS_VERSION,
        "git_commit": settings.LITEBOOKS_GIT_SHA,
        "build_time": settings.LITEBOOKS_BUILD_TIME,
        "mcp_server_started_at": PROCESS_STARTED_AT.isoformat(),
        "tools": [item.name for item in allowed_tools(user)],
        "feature_flags": {"in_app_updates": settings.LITEBOOKS_UPDATES_ENABLED, "tools_list_changed_notifications": True},
    }


@tool(
    "account_sync_status",
    "How current and how accurate each bank and credit card account is: last_synced_at (when an import last completed, even one with no new rows; null if never), the latest posted transaction date, the book balance, the latest statement balance entered in the web app, the book balance on that statement's end date, and difference_vs_statement (book minus statement; null when no statement has been entered), reminder_status (ok, due, or overdue, as list_import_reminders reports it; null when import reminders are off for the account), and suggested_start_date (the day after the latest transaction: start the next statement download there). Balances are signed toward the account's normal side, so a card balance is the amount owed. Check this before relying on totals.",
    {"account_id": {"type": "integer", "description": "Only this bank or credit card account."}},
    access="read",
)
def account_sync_status(user, args):
    if args.get("account_id") is not None:
        account = get_account(args["account_id"])
        if not is_synced_account(account):
            raise ToolError(f"{account} is not a bank or credit card account. Call list_accounts and pick one with subtype bank or credit_card.")
        accounts = [account]
    else:
        accounts = synced_accounts()
    return {"accounts": [sync_status(account) for account in accounts]}


@tool(
    "list_import_reminders",
    "Which bank, cash, and credit card accounts are due for a statement import, per each account's reminder schedule (set_import_reminder or the web app). "
    "status: ok, due (the expected statement date has arrived and no import has completed since), or overdue (still due grace_days later). due_date is the expected statement date: the missed one when due, the next one when ok. "
    "suggested_start_date is the day after the latest imported transaction: download the statement from that date, since starting earlier can duplicate rows that have no bank reference. "
    "Accounts with reminders turned off are left out. Nothing is changed.",
    {"as_of": {"type": "string", "description": "YYYY-MM-DD. Defaults to today in the app's time zone."}},
    access="read",
)
def list_import_reminders(user, args):
    as_of = parse_date(args["as_of"], "as_of") if args.get("as_of") else import_reminders.today_local()
    return {"as_of": as_of.isoformat(), "accounts": [import_reminders.reminder_json(item) for item in import_reminders.all_reminders(as_of)]}


@tool(
    "set_import_reminder",
    "Set when a bank, cash, or credit card account's next statement is expected, so LiteBooks shows it as due on the dashboard and in list_import_reminders. "
    "schedule monthly: due on day_of_month each month (31 means the last day of shorter months); use the day after the statement closes. schedule every_n_days: due every_days after the last completed import. "
    "grace_days is how long it stays due before showing as overdue. reminder_enabled=false turns reminders off for the account. Only the fields you pass change. "
    "Returns the saved schedule and the account's reminder status now. Confirm the schedule with the user before setting it.",
    {
        "account_id": {"type": "integer", "description": "A bank, cash, or credit card account."},
        "schedule": {"type": "string", "enum": ImportReminder.Schedule.values},
        "day_of_month": {"type": "integer", "minimum": 1, "maximum": 31, "description": "For schedule monthly."},
        "every_days": {"type": "integer", "minimum": 1, "maximum": ImportReminder.MAX_EVERY_DAYS, "description": "For schedule every_n_days."},
        "grace_days": {"type": "integer", "minimum": 0, "maximum": ImportReminder.MAX_GRACE_DAYS},
        "reminder_enabled": {"type": "boolean"},
    },
    required=("account_id",),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
)
def set_import_reminder(user, args):
    account = get_account(required(args, "account_id"))
    if account.subtype not in import_reminders.REMINDER_SUBTYPES:
        raise ToolError(f"{account} is not a bank, cash, or credit card account. Call list_accounts and pick one with subtype bank, cash, or credit_card.")
    current = import_reminders.settings_for(account)
    before = import_reminders.audit_snapshot(current) if current.pk else None
    schedule = args.get("schedule", current.schedule)
    if schedule == ImportReminder.Schedule.MONTHLY and args.get("day_of_month") is None and not current.day_of_month:
        raise ToolError("day_of_month is required for a monthly schedule.")
    data = {
        "reminder_enabled": args.get("reminder_enabled", current.reminder_enabled),
        "schedule": schedule,
        "day_of_month": args.get("day_of_month", current.day_of_month),
        "every_days": args.get("every_days", current.every_days or ImportReminder.DEFAULT_EVERY_DAYS),
        "grace_days": args.get("grace_days", current.grace_days),
    }
    reminder = import_reminders.save_settings(account=account, data=data, user=user)
    record_audit(user, "updated" if before else "created", reminder, before=before, after=import_reminders.audit_snapshot(reminder))
    item = import_reminders.evaluate(account, reminder=reminder)
    return {
        "account": account_ref(account),
        "reminder_enabled": reminder.reminder_enabled,
        "schedule": reminder.schedule,
        "day_of_month": reminder.day_of_month if reminder.schedule == ImportReminder.Schedule.MONTHLY else None,
        "every_days": reminder.every_days if reminder.schedule == ImportReminder.Schedule.EVERY_N_DAYS else None,
        "grace_days": reminder.grace_days,
        "current": import_reminders.reminder_json(item) if item else None,
    }


# -- Founder-borne expenses -------------------------------------------------------
#
# Outside the books: these are owners' own unreimbursed expenses, never company
# expenses. Every tool here calls the same ledger.founder functions the web app's
# Founder Expense Log page uses (validation, deadlines, duplicates, withdraw,
# audit), and touches only the founder expense tables and the audit log.

MCP_EXPENSE_FIELDS = (
    "id", "owner_id", "owner_name", "date_paid", "vendor", "description", "amount", "business_amount", "allocation_note", "category",
    "business_purpose", "property_stays_personal", "has_receipt", "receipt_url", "receipt_count", "receipts", "logged_at", "days_to_log",
    "deadline", "deadline_rule", "timely", "late", "in_special_window", "special_window_late", "approval_reminder", "approval_note",
    "source", "status", "withdrawn_reason", "withdrawn_at",
)
FOUNDER_EXPENSE_INPUTS = {
    "owner_id": {"type": "integer", "description": "The owner who paid: a contact with kind=owner (list_contacts)."},
    "date_paid": {"type": "string", "description": "YYYY-MM-DD. Not in the future."},
    "vendor": {"type": "string", "maxLength": 160},
    "description": {"type": "string", "maxLength": 240},
    "amount": {"type": ["string", "number"], "description": "The full charge, e.g. \"40.00\"."},
    "business_amount": {"type": ["string", "number"], "description": "The business part of the charge, at most the full amount. Defaults to the full amount."},
    "allocation_note": {"type": "string", "description": "How the business amount was worked out. Required when business_amount is less than amount."},
    "business_purpose": {"type": "string"},
    "property_stays_personal": {"type": "boolean", "description": "Whether anything bought remains the owner's personal property."},
    "category": {"type": "string", "description": "Optional expense account code, used as a label only (nothing is posted)."},
    "receipt_url": {"type": "string", "description": "Optional http(s) link to a receipt kept elsewhere."},
}
RECEIPT_INPUT = {
    "type": "object",
    "properties": {
        "filename": {"type": "string"},
        "mime_type": {"type": "string", "enum": sorted(founder.RECEIPT_TYPES)},
        "content_base64": {"type": "string", "description": "The file, base64 encoded. 10 MB or smaller once decoded."},
    },
    "required": ["filename", "mime_type", "content_base64"],
    "additionalProperties": False,
}
SERVER_SET = ("logged_at", "source", "status", "withdrawn_at", "withdrawn_reason", "created_by", "updated_by")
RECEIPT_MAX_BASE64 = (founder.RECEIPT_MAX_BYTES + 2) // 3 * 4


def owner_filter(args):
    if args.get("owner_id") is None:
        return None
    owner = get_contact(args["owner_id"], "owner_id")
    if owner.kind != Contact.Kind.OWNER:
        raise ToolError(f"owner_id {owner.pk} is a {owner.kind}, not an owner. Call list_contacts with kind=owner.")
    return owner.pk


def founder_expense_data(args):
    return {key: args[key] for key in FOUNDER_EXPENSE_INPUTS if key in args}


def founder_expense_out(expense):
    fresh = FounderExpense.objects.select_related("owner_contact").prefetch_related("receipts").get(pk=expense.pk)
    row = founder.expense_json(fresh)
    return {key: row[key] for key in MCP_EXPENSE_FIELDS}


def get_founder_expense(args):
    pk = required(args, "id")
    try:
        return FounderExpense.objects.select_related("owner_contact").prefetch_related("receipts").get(pk=int(pk))
    except (FounderExpense.DoesNotExist, ValueError, TypeError) as exc:
        raise ToolError(f"id {pk!r} is not a founder expense. Call list_founder_expenses for valid ids.") from exc


def decode_receipt(item, label="receipt"):
    """One {filename, mime_type, content_base64} as an upload. The type, size, and content checks are founder.validate_receipt's."""
    if not isinstance(item, dict):
        raise ToolError(f"{label} must be an object with filename, mime_type, and content_base64.")
    filename = PurePath(str(item.get("filename") or "").replace("\\", "/")).name.strip()
    if not filename:
        raise ToolError(f"{label}.filename is required.")
    text = "".join(str(item.get("content_base64") or "").split())
    if text.startswith("data:") and "," in text:
        text = text.split(",", 1)[1]
    if not text:
        raise ToolError(f"{label}.content_base64 is required.")
    if len(text) > RECEIPT_MAX_BASE64:
        raise ToolError(f"{label} ({filename}): receipts must be 10 MB or smaller.")
    try:
        content = b64decode(text, validate=True)
    except (Base64Error, ValueError) as exc:
        raise ToolError(f"{label} ({filename}): content_base64 is not valid base64.") from exc
    return SimpleUploadedFile(filename[:255], content, content_type=str(item.get("mime_type") or "").strip().lower())


def field_errors(message_dict):
    return [{"field": field, "message": message} for field, messages in message_dict.items() for message in messages]


def founder_warnings(status, values, has_receipt):
    warnings = []
    if status["late"]:
        warnings.append(f"Logged today, this is past its logging deadline of {status['deadline']}: it will be saved but flagged late.")
    if status["approval_reminder"]:
        warnings.append(founder.APPROVAL_NOTE)
    if not has_receipt:
        warnings.append("No receipt is attached. Attach one with attach_founder_expense_receipt when you have it.")
    if values["business_amount"] < values["amount"]:
        warnings.append(f"Only {founder.money(values['business_amount'])} of the {founder.money(values['amount'])} charge is business.")
    return warnings


@tool(
    "log_founder_expense",
    "Log a founder-borne expense: a business expense an owner paid personally and will not be reimbursed for. It is kept OUTSIDE the company's books (no journal entry, never in company reports or the company's tax return); a timely entry is the owner's evidence for deducting it personally. "
    "Same rules as the web app's 'Log expense'. dry_run defaults to true and saves nothing: show the user the preview (deadline, timely or late, warnings) and log it with dry_run=false only after they approve. "
    "status is ready (dry run passed), created, possible_duplicate (an active entry has the same owner, vendor, date paid, and full amount; nothing saved unless confirm_duplicate=true), or invalid (see errors). "
    "The deadline is the special window's log-by date for payments inside it, otherwise date paid + the standard deadline days (get_founder_expense_settings). Late entries are saved and flagged, not rejected. logged_at is set by the server.",
    {
        **FOUNDER_EXPENSE_INPUTS,
        "receipts": {"type": "array", "items": RECEIPT_INPUT, "description": "PDF, PNG, JPEG, or WebP files, each 10 MB or smaller."},
        "dry_run": {"type": "boolean", "default": True},
        "confirm_duplicate": {"type": "boolean", "default": False, "description": "Save even though it looks like a duplicate. Only after the user confirms it is a separate expense."},
    },
    required=("owner_id", "date_paid", "vendor", "description", "amount", "business_purpose"),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
)
def log_founder_expense(user, args):
    dry_run = args.get("dry_run", True) is not False
    confirm = args.get("confirm_duplicate") is True
    data = founder_expense_data(args)
    receipts = args.get("receipts") or []
    if not isinstance(receipts, list):
        raise ToolError("receipts must be an array of {filename, mime_type, content_base64}.")
    uploads, errors = [], []
    for index, item in enumerate(receipts):
        try:
            uploads.append(decode_receipt(item, f"receipts[{index}]"))
        except ToolError as error:
            errors.append({"field": f"receipts[{index}]", "message": str(error)})
    check = founder.check_new_expense(data, uploads)
    errors = field_errors(check["errors"]) + errors
    if errors:
        return {"status": "invalid", "dry_run": dry_run, "errors": errors, "warnings": []}

    values, status = check["values"], check["status"]
    warnings = founder_warnings(status, values, bool(uploads) or bool(values["receipt_url"]))
    preview = {
        "owner_id": values["owner_contact"].pk, "owner_name": values["owner_contact"].name, "date_paid": values["date_paid"].isoformat(),
        "vendor": values["vendor"], "description": values["description"], "amount": founder.money(values["amount"]),
        "business_amount": founder.money(values["business_amount"]), "allocation_note": values["allocation_note"],
        "business_purpose": values["business_purpose"], "property_stays_personal": values["property_stays_personal"],
        "category": values["category"] or None, "receipt_url": values["receipt_url"],
        "receipts": [{"name": item.name, "content_type": item.content_type, "size": item.size, "sha256": founder.file_sha256(item)} for item in uploads],
        "logged_on_if_saved_today": timezone.localdate().isoformat(), **status,
    }
    if check["duplicates"] and not confirm:
        return {"status": "possible_duplicate", "dry_run": dry_run, "duplicate_of": check["duplicates"], "preview": preview,
                "warnings": [founder.duplicate_message(check["duplicates"]), *warnings], "errors": []}
    if check["duplicates"]:
        warnings.insert(0, f"Logged despite a possible duplicate of entry {', '.join(f'#{pk}' for pk in check['duplicates'])} (confirm_duplicate=true).")
    if dry_run:
        return {"status": "ready", "dry_run": True, "preview": preview, "warnings": warnings, "errors": [],
                "outcome": "Nothing was saved. Call again with dry_run=false to log it."}
    expense = founder.create_expense(user=user, data=data, receipts=uploads, confirm_duplicate=confirm)
    entry = founder_expense_out(expense)
    return {"status": "created", "dry_run": False, "entry": entry, "deadline": entry["deadline"], "timely": entry["timely"], "warnings": warnings, "errors": []}


@tool(
    "update_founder_expense",
    "Change a logged founder-borne expense, with the same rules as editing it in the web app. Pass id and only the fields to change. The deadline and timely/late flag are recomputed from the date paid; logged_at never changes. Withdrawn entries cannot be changed.",
    {"id": {"type": "integer"}, **FOUNDER_EXPENSE_INPUTS},
    required=("id",),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
)
def update_founder_expense(user, args):
    for key in SERVER_SET:
        if key in args:
            raise ToolError(f"{key} is set by LiteBooks and cannot be changed." + (" Use withdraw_founder_expense to withdraw an entry." if key in {"status", "withdrawn_reason", "withdrawn_at"} else ""))
    unknown = sorted(set(args) - set(FOUNDER_EXPENSE_INPUTS) - {"id"})
    if unknown:
        raise ToolError(f"Unknown field(s): {', '.join(unknown)}. Editable: {', '.join(FOUNDER_EXPENSE_INPUTS)}.")
    data = founder_expense_data(args)
    if not data:
        raise ToolError("Pass at least one field to change.")
    expense = get_founder_expense(args)
    before = founder.flags(expense)
    founder.update_expense(user=user, expense=expense, data=data)
    entry = founder_expense_out(expense)
    return {"status": "updated", "entry": entry, "deadline_changed": before["deadline"] != entry["deadline"], "late_changed": before["late"] != entry["late"]}


@tool(
    "withdraw_founder_expense",
    "Withdraw a founder-borne expense, exactly like the web app's Withdraw: it stays in the log with the reason, stops counting toward totals, and can no longer be changed. Nothing is deleted. This cannot be undone, so confirm with the user first.",
    {"id": {"type": "integer"}, "reason": {"type": "string"}},
    required=("id", "reason"),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
    destructive=True,
)
def withdraw_founder_expense(user, args):
    expense = get_founder_expense(args)
    founder.withdraw_expense(user=user, expense=expense, reason=args.get("reason"))
    return {"status": "withdrawn", "entry": founder_expense_out(expense)}


@tool(
    "attach_founder_expense_receipt",
    "Attach a receipt file to a logged founder-borne expense. PDF, PNG, JPEG, or WebP, 10 MB or smaller, base64 encoded; the contents must match mime_type. The file is stored privately with its sha256 hash.",
    {"id": {"type": "integer"}, **RECEIPT_INPUT["properties"]},
    required=("id", "filename", "mime_type", "content_base64"),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access="write",
)
def attach_founder_expense_receipt(user, args):
    expense = get_founder_expense(args)
    upload = decode_receipt({key: args.get(key) for key in ("filename", "mime_type", "content_base64")})
    existing = set(expense.receipts.values_list("pk", flat=True))
    founder.upload_receipts(user=user, expense=expense, receipts=[upload])
    entry = founder_expense_out(expense)
    added = [item for item in entry["receipts"] if item["id"] not in existing]
    return {"status": "attached", "receipt": added[0] if added else None, "entry": entry}


@tool(
    "list_founder_expenses",
    "Founder-borne expenses: business expenses an owner paid personally and agreed to bear without reimbursement. NOT company expenses and never in the company's books, reports, or tax return; they support the owner's personal return. "
    "Filter by owner, year paid, or date paid range (both ends inclusive), and by flagged (true: only entries logged after their deadline; false: only timely ones). amount is the full charge and business_amount the business part. "
    "Each entry has its logging deadline (the special window's log-by date for payments inside the window, otherwise date paid + the standard deadline days) and timely/late. approval_reminder marks $250 or more. Withdrawn entries are left out unless include_withdrawn is true, like the web app's Show withdrawn toggle.",
    {
        "owner_id": {"type": "integer"},
        "year_paid": {"type": "integer"},
        "start": {"type": "string", "description": "YYYY-MM-DD, earliest date paid."},
        "end": {"type": "string", "description": "YYYY-MM-DD, latest date paid."},
        "include_withdrawn": {"type": "boolean", "default": False},
        "flagged": {"type": "boolean"},
    },
    access="read",
)
def list_founder_expenses(user, args):
    start, end = optional_date(args, "start"), optional_date(args, "end")
    if start and end and start > end:
        raise ToolError("start must be on or before end.")
    year = founder_year(args, "year_paid") if args.get("year_paid") is not None else None
    flagged = args.get("flagged")
    if flagged is not None and not isinstance(flagged, bool):
        raise ToolError("flagged must be true or false.")
    window = founder.FounderExpenseSettings.load()
    names = founder.category_names()
    rows = founder.expenses(owner_id=owner_filter(args), year=year, start=start, end=end, include_withdrawn=args.get("include_withdrawn") is True, flagged=flagged, window=window)
    return {"founder_expenses": [{key: row[key] for key in MCP_EXPENSE_FIELDS} for row in (founder.expense_json(item, window, names) for item in rows)]}


def founder_year(args, key):
    try:
        year = int(args[key])
    except (TypeError, ValueError) as exc:
        raise ToolError(f"{key} must be a whole number such as 2026.") from exc
    if not 1900 <= year <= 9999:
        raise ToolError(f"{key} must be a four-digit year.")
    return year


@tool(
    "founder_expense_summary",
    "Per owner, a year's founder-borne expenses by date paid, withdrawn entries excluded: the same numbers as the web app's yearly summary. count, total (full charges), business_total, totals by category, flagged_count (logged after their deadline; late_count is the same number), and the entries missing a receipt. For the owner's personal return; never include these in company totals.",
    {"year_paid": {"type": "integer"}, "year": {"type": "integer", "description": "Older name for year_paid."}, "owner_id": {"type": "integer"}},
    access="read",
)
def founder_expense_summary(user, args):
    key = "year_paid" if args.get("year_paid") is not None else "year"
    if args.get(key) is None:
        raise ToolError("year_paid is required.")
    year = founder_year(args, key)
    return {"year": year, "owners": founder.summary(year, owner_id=owner_filter(args))}


@tool(
    "get_founder_expense_settings",
    "The founder expense logging rules: the special window (payments from special_window_start to special_window_end must be logged by special_window_deadline; all null when there is no window) and standard_deadline_days for every other payment. Read only: these are changed in the web app by an administrator.",
    {},
    access="read",
)
def get_founder_expense_settings(user, args):
    return {"settings": founder.settings_json()}


@tool(
    "get_founder_expense_receipt",
    "One founder expense receipt: its metadata (name, type, size, sha256, entry) and the file itself as base64. sha256_verified says whether the stored file still matches the hash recorded when it was uploaded.",
    {"receipt_id": {"type": "integer"}},
    required=("receipt_id",),
    access="read",
)
def get_founder_expense_receipt(user, args):
    pk = required(args, "receipt_id")
    try:
        receipt = FounderExpenseReceipt.objects.select_related("expense").get(pk=int(pk))
    except (FounderExpenseReceipt.DoesNotExist, ValueError, TypeError) as exc:
        raise ToolError(f"receipt_id {pk!r} is not a founder expense receipt. list_founder_expenses shows each entry's receipts.") from exc
    try:
        with receipt.file.open("rb") as handle:
            content = handle.read()
    except (FileNotFoundError, OSError) as exc:
        raise ToolError("The receipt file is missing from storage.") from exc
    digest = sha256(content).hexdigest()
    return {
        "receipt": {**founder.receipt_json(receipt), "expense_id": receipt.expense_id, "expense_status": receipt.expense.status},
        "sha256_verified": bool(receipt.sha256) and digest == receipt.sha256,
        "content_base64": b64encode(content).decode("ascii"),
    }


# -- Gateway --------------------------------------------------------------------
#
# Clients read tools/list once per connection and cache it, so a tool shipped
# mid-conversation is invisible until the client lists again. These three tools
# never change name or schema. Through them an assistant can find and run any
# tool the server has now, whatever its cached list says.
#
# They add no capability: they look the target up in the same registry, apply
# the same role check, run the same handler with the same arguments (so dry_run
# defaults and period locks apply unchanged), and record the same audit events.
# On top of that they check the arguments against the target's schema first,
# and a write through the gateway leaves one extra audit event naming the tool.

DESCRIBE, CALL_READ, CALL_WRITE = "litebooks_describe", "litebooks_call_read", "litebooks_call_write"
GATEWAY_TOOLS = (DESCRIBE, CALL_READ, CALL_WRITE)
GATEWAY_FOR_ACCESS = {READ: CALL_READ, WRITE: CALL_WRITE}
GATEWAY_AUDIT_ACTION = "gateway_call"
GATEWAY_AUDIT_TYPE = "mcp.Tool"


@dataclass(frozen=True)
class Outcome:
    """A tool result that sets isError itself instead of raising."""

    payload: dict
    is_error: bool = False


def run_handler(item, user, args):
    """Run one tool's handler. Returns (payload, None) or (None, error message). Shared by every way in."""
    try:
        return item.handler(user, args), None
    except (ToolError, ValidationError, ObjectDoesNotExist, ValueError, TypeError) as error:
        return None, "That record was not found." if isinstance(error, ObjectDoesNotExist) and not str(error) else error_text(error)


def not_permitted_message(name):
    return f"Unknown tool or not permitted for your role: {name!r}."


def close_matches(name, names):
    name = str(name or "").strip().lower()
    names = sorted(names)
    matches = get_close_matches(name, names, n=5, cutoff=0.5)
    matches += [item for item in names if name and (name in item or item in name) and item not in matches]
    return matches[:5]


def not_found(name, user):
    matches = close_matches(name, [item.name for item in allowed_tools(user)])
    hint = f" Did you mean: {', '.join(matches)}?" if matches else ""
    return {"code": "not_found", "message": f"No tool named {name!r}.{hint} Call {DESCRIBE} to list every tool.", "close_matches": matches}


def describe_tool(item, include_schemas):
    described = {
        "name": item.name,
        "description": item.description,
        "access": item.access,
        "minimum_role": item.minimum_role,
        "destructive": item.destructive,
    }
    if include_schemas:
        described["input_schema"] = item.input_schema
        described["output_schema"] = item.output_schema
    return described


def format_problem(field, schema, value):
    """The two conventions every tool documents: dates are YYYY-MM-DD and amounts are decimals.

    Checked with the same parsers the tools use, so an argument passes here
    exactly when the tool itself would accept it. Empty strings are left to the
    tool, which treats them as omitted.
    """
    if value == "":
        return None
    try:
        if isinstance(value, str) and "YYYY-MM-DD" in (schema.get("description") or ""):
            parse_date(value, field)
        elif field == "amount" or field.endswith("_amount"):
            parse_amount(value, field)
    except ToolError as error:
        return str(error).removeprefix(f"{field} ")
    return None


def validate_arguments(item, args):
    if not isinstance(args, dict):
        return [{"field": "arguments", "message": "must be an object."}]
    return mcp_schema.validate(item.input_schema, args, format_check=format_problem)


def record_gateway_call(user, item, args, ok, event_ids):
    after = {"tool": item.name, "via": "gateway", "gateway": GATEWAY_FOR_ACCESS[item.access], "access": item.access, "outcome": "ok" if ok else "error"}
    if "dry_run" in item.input_schema.get("properties", {}):
        after["dry_run"] = args.get("dry_run", True) is not False
    # Ids of what the call itself recorded; a failed call rolls its own events back.
    after["audit_event_ids"] = list(AuditEvent.objects.filter(pk__in=event_ids).order_by("pk").values_list("pk", flat=True))
    AuditEvent.objects.create(actor=user, action=GATEWAY_AUDIT_ACTION, object_type=GATEWAY_AUDIT_TYPE, object_id=item.name, after=after)


def gateway_call(user, args, access):
    name = args.get("tool")
    if not isinstance(name, str) or not name.strip():
        return Outcome({"tool": name, "error": {"code": "invalid_arguments", "message": "tool is required: the name of the tool to run.", "fields": [{"field": "tool", "message": "is required."}]}}, True)
    name = name.strip()
    if name in GATEWAY_TOOLS:
        return Outcome({"tool": name, "error": {"code": "not_callable", "message": f"{name} is a gateway tool. Call it directly."}}, True)
    item = TOOLS.get(name)
    if item is None:
        return Outcome({"tool": name, "error": not_found(name, user)}, True)
    if item not in allowed_tools(user):
        return Outcome({"tool": name, "error": {"code": "not_permitted", "message": not_permitted_message(name)}}, True)
    if item.access != access:
        other = GATEWAY_FOR_ACCESS[item.access]
        return Outcome({"tool": name, "error": {"code": "wrong_access", "message": f"{name} is a {item.access} tool. Call it with {other}, not {GATEWAY_FOR_ACCESS[access]}."}}, True)
    target_args = args.get("arguments")
    target_args = {} if target_args is None else target_args
    fields = validate_arguments(item, target_args)
    if fields:
        summary = "; ".join(f"{problem['field']} {problem['message']}" for problem in fields)
        return Outcome({"tool": name, "error": {"code": "invalid_arguments", "message": f"Arguments do not match {name}'s input schema, so it did not run: {summary}", "fields": fields}}, True)
    if access == WRITE:
        with collect_audit_events() as event_ids:
            payload, message = run_handler(item, user, target_args)
        record_gateway_call(user, item, target_args, message is None, event_ids)
    else:
        payload, message = run_handler(item, user, target_args)
    if message is not None:
        return Outcome({"tool": name, "error": {"code": "tool_error", "message": message}}, True)
    return Outcome({"tool": name, "result": payload})


GATEWAY_CALL_INPUTS = {
    "tool": {"type": "string", "description": f"The tool's name, as {DESCRIBE} lists it."},
    "arguments": {"type": "object", "description": "The tool's own arguments, exactly as you would pass them to it directly. Checked against its input schema before it runs."},
}


@tool(
    "litebooks_describe",
    "Every LiteBooks tool available to your token right now, including tools added since your tool list was loaded: name, description, input JSON Schema, output schema when documented, and access (read or write). "
    f"Run a read tool with {CALL_READ} and a write tool with {CALL_WRITE}. Pass name for one tool; include_schemas=false lists names and descriptions only.",
    {
        "name": {"type": "string", "description": "One tool's name. Omit to list all."},
        "include_schemas": {"type": "boolean", "default": True},
    },
    access=READ,
)
def litebooks_describe(user, args):
    include_schemas = args.get("include_schemas", True) is not False
    tools = allowed_tools(user)
    name = args.get("name")
    if name not in (None, ""):
        tools = [item for item in tools if item.name == str(name).strip()]
        if not tools:
            return Outcome({"tool": name, "error": not_found(name, user)}, True)
    return {
        "app_version": settings.LITEBOOKS_VERSION,
        "git_commit": settings.LITEBOOKS_GIT_SHA,
        "tools_fingerprint": tools_fingerprint(allowed_tools(user)),
        "tools": [describe_tool(item, include_schemas) for item in sorted(tools, key=lambda item: item.name)],
    }


@tool(
    "litebooks_call_read",
    f"Run a read-only LiteBooks tool by name, including one added since your tool list was loaded. Exactly the same as calling the tool directly; the arguments are first checked against its input schema. Returns {{tool, result}} or {{tool, error}}. Write tools are refused: use {CALL_WRITE}.",
    GATEWAY_CALL_INPUTS,
    required=("tool",),
    access=READ,
)
def litebooks_call_read(user, args):
    return gateway_call(user, args, READ)


@tool(
    "litebooks_call_write",
    f"Run a LiteBooks tool that changes data, by name, including one added since your tool list was loaded. Exactly the same as calling the tool directly: same permissions, same dry_run default, same period locks, same audit log, plus an audit event naming the tool. The arguments are first checked against its input schema. Follow the tool's own description (dry run first, confirm with the user). Returns {{tool, result}} or {{tool, error}}. Read tools are refused: use {CALL_READ}.",
    GATEWAY_CALL_INPUTS,
    required=("tool",),
    minimum_role=UserProfile.Role.BOOKKEEPER,
    access=WRITE,
    destructive=True,
)
def litebooks_call_write(user, args):
    return gateway_call(user, args, WRITE)


# -- Transport ----------------------------------------------------------------

SESSION_HEADER = "Mcp-Session-Id"
SESSION_IDLE_DAYS = 30


def rpc_result(message_id, result):
    return JsonResponse({"jsonrpc": "2.0", "id": message_id, "result": result})


def rpc_error(message_id, code, message, status=200):
    return JsonResponse({"jsonrpc": "2.0", "id": message_id, "error": {"code": code, "message": message}}, status=status)


def bearer_user(request):
    header = request.headers.get("Authorization", "")
    scheme, _, raw = header.partition(" ")
    if scheme.lower() != "bearer":
        return None
    return ApiToken.authenticate(raw.strip())


def call_tool(user, params):
    name = params.get("name")
    found = next((item for item in allowed_tools(user) if item.name == name), None)
    if found is None:
        return None
    args = params.get("arguments") or {}
    payload, message = run_handler(found, user, args)
    if message is not None:
        return {"content": [{"type": "text", "text": message}], "isError": True}
    is_error = False
    if isinstance(payload, Outcome):
        payload, is_error = payload.payload, payload.is_error
    return {"content": [{"type": "text", "text": json.dumps(payload, indent=1)}], "structuredContent": payload, "isError": is_error}


LIST_CHANGED = {"jsonrpc": "2.0", "method": "notifications/tools/list_changed"}


def start_session(user, fingerprint):
    stale = timezone.now() - timedelta(days=SESSION_IDLE_DAYS)
    McpSession.objects.filter(last_seen_at__lt=stale).delete()
    return McpSession.objects.create(session_id=token_urlsafe(32), user=user, listed_fingerprint=fingerprint, notified_fingerprint=fingerprint)


def pending_list_change(session, fingerprint):
    """True once per change: the client has not listed this tool set and has not been told about it."""
    return session is not None and fingerprint not in (session.listed_fingerprint, session.notified_fingerprint)


def accepts_event_stream(request):
    return "text/event-stream" in request.headers.get("Accept", "")


def event_stream(*messages):
    body = "".join(f"event: message\ndata: {json.dumps(message)}\n\n" for message in messages)
    return HttpResponse(body, content_type="text/event-stream")


def reply(request, session, fingerprint, response):
    """Send response, preceded by tools/list_changed when this session has an unseen tool change.

    The server runs under sync workers and keeps no stream open, so the
    notification rides on the client's next request: the POST is answered as
    a short event stream (allowed by Streamable HTTP when the client accepts
    text/event-stream) carrying the notification and then the response.
    """
    if not pending_list_change(session, fingerprint) or not accepts_event_stream(request) or response.status_code != 200:
        return response
    McpSession.objects.filter(pk=session.pk).update(notified_fingerprint=fingerprint)
    return event_stream(LIST_CHANGED, json.loads(response.content))


@csrf_exempt
def mcp_endpoint(request):
    if request.method not in ("POST", "DELETE"):
        # No standalone event stream: sync workers must not be held open by idle clients.
        # A session's notifications ride on its next POST instead (see reply()).
        response = HttpResponse(status=405)
        response["Allow"] = "POST, DELETE"
        return response
    user = bearer_user(request)
    if user is None:
        response = JsonResponse({"error": "A valid LiteBooks API token is required."}, status=401)
        response["WWW-Authenticate"] = 'Bearer realm="LiteBooks"'
        return response

    session = None
    session_id = request.headers.get(SESSION_HEADER, "").strip()
    if session_id:
        session = McpSession.objects.filter(session_id=session_id, user=user).first()
        if session is None:
            # Expired or unknown: the client must initialize again (and so list tools afresh).
            return rpc_error(None, -32001, "Session not found. Initialize a new session.", status=404)
        if timezone.now() - session.last_seen_at > timedelta(minutes=5):
            McpSession.objects.filter(pk=session.pk).update(last_seen_at=timezone.now())
    if request.method == "DELETE":
        if session is None:
            return HttpResponse(status=400)
        session.delete()
        return HttpResponse(status=204)

    try:
        message = json.loads(request.body or b"")
    except (json.JSONDecodeError, UnicodeDecodeError):
        return rpc_error(None, -32700, "Parse error.", status=400)
    if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
        return rpc_error(None, -32600, "Expected a single JSON-RPC 2.0 message.", status=400)
    if "id" not in message or "method" not in message:
        # Notifications and client responses need no reply.
        return HttpResponse(status=202)

    message_id, method, params = message["id"], message["method"], message.get("params") or {}
    tools = allowed_tools(user)
    fingerprint = tools_fingerprint(tools)
    if method == "initialize":
        requested = params.get("protocolVersion")
        response = rpc_result(message_id, {
            "protocolVersion": requested if requested in PROTOCOL_VERSIONS else PROTOCOL_VERSIONS[0],
            "capabilities": {"tools": {"listChanged": True}},
            "serverInfo": {"name": "litebooks", "title": "LiteBooks", "version": settings.LITEBOOKS_VERSION},
            "instructions": INSTRUCTIONS,
        })
        response[SESSION_HEADER] = start_session(user, fingerprint).session_id
        return response
    if method == "ping":
        return reply(request, session, fingerprint, rpc_result(message_id, {}))
    if method == "tools/list":
        if session is not None:
            McpSession.objects.filter(pk=session.pk).update(listed_fingerprint=fingerprint, notified_fingerprint=fingerprint)
        return rpc_result(message_id, {"tools": [item.definition() for item in tools]})
    if method == "tools/call":
        result = call_tool(user, params)
        if result is None:
            return reply(request, session, fingerprint, rpc_error(message_id, -32602, not_permitted_message(params.get("name"))))
        return reply(request, session, fingerprint, rpc_result(message_id, result))
    return reply(request, session, fingerprint, rpc_error(message_id, -32601, f"Method not found: {method}."))
