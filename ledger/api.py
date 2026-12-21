import csv
import io
import json
from datetime import date
from decimal import Decimal, InvalidOperation
from functools import wraps

from django.contrib.auth import authenticate, get_user_model, login, logout, update_session_auth_hash
from django.core.exceptions import ObjectDoesNotExist, ValidationError
from django.db import IntegrityError, transaction
from django.db.models import ProtectedError, Q, Sum
from django.http import FileResponse, HttpResponse, JsonResponse
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.views.decorators.csrf import ensure_csrf_cookie

from .forms import AccountForm, AccountingPeriodForm, BusinessDocumentForm, ContactForm, ProfileForm, UserCreateForm, UserUpdateForm
from .models import Account, AccountingPeriod, ApiToken, AuditEvent, BusinessDocument, CardReminder, Contact, FounderExpense, FounderExpenseReceipt, FounderExpenseSettings, JournalEntry, JournalLine, NotificationChannel, OwnerActivity, OwnerInterestPeriod, PartnershipSettings, ReservedInterestPeriod, UserProfile
from .partnership import capital_account_rollforward, delete_interest, end_interest, owner_interest_json, partner_allocation_report, reserved_interest_json, save_owner_interest, save_reserved_interest, save_settings, settings_json
from .permissions import ROLE_LEVEL, user_role
from .reporting import account_rows, aging, balance_sheet, income_statement, owner_balances, trial_balance
from .services import can_delete_entry, can_edit_document, create_document, create_entry, create_owner_activity, create_payment, delete_entry, record_audit, restore_entry, update_document, update_entry, update_owner_activity
from . import founder, import_reminders, owner_links, reminders, transfers, updates
from .sync import is_synced_account, record_statement_balance, sync_status


def money(value):
    return f"{Decimal(value or 0):.2f}"


def choice_list(choices):
    return [{"value": value, "label": label} for value, label in choices]


def request_data(request):
    if request.content_type and request.content_type.startswith("application/json"):
        return json.loads(request.body or b"{}")
    return request.POST.dict()


def date_value(value, field="date"):
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError) as exc:
        raise ValidationError({field: "Enter a valid date."}) from exc


def decimal_value(value, field="amount"):
    try:
        return Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError) as exc:
        raise ValidationError({field: "Enter a valid amount."}) from exc


def optional_model(model, value):
    if value in (None, "", 0, "0"):
        return None
    return model.objects.get(pk=value)


def validation_payload(error):
    if hasattr(error, "message_dict"):
        return error.message_dict
    return {"__all__": list(getattr(error, "messages", [str(error)]))}


def form_payload(form):
    return {field: [str(item) for item in errors] for field, errors in form.errors.items()}


def api_view(methods=("GET",), minimum_role=None, authenticated=True):
    def decorator(view):
        @wraps(view)
        def wrapped(request, *args, **kwargs):
            if request.method not in methods:
                return JsonResponse({"error": "Method not allowed."}, status=405)
            if authenticated and not request.user.is_authenticated:
                return JsonResponse({"error": "Authentication required."}, status=401)
            if minimum_role and ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[minimum_role]:
                return JsonResponse({"error": "You do not have permission to perform this action."}, status=403)
            try:
                return view(request, *args, **kwargs)
            except json.JSONDecodeError:
                return JsonResponse({"error": "Invalid JSON request."}, status=400)
            except ValidationError as error:
                return JsonResponse({"error": "Please correct the highlighted fields.", "fields": validation_payload(error)}, status=400)
            except (ObjectDoesNotExist, ValueError, TypeError) as error:
                return JsonResponse({"error": str(error) or "The requested record was not found."}, status=400)
            except IntegrityError:
                return JsonResponse({"error": "That value conflicts with an existing record."}, status=409)

        return wrapped

    return decorator


def account_json(account, balance=None):
    result = {
        "id": account.pk,
        "code": account.code,
        "name": account.name,
        "display_name": str(account),
        "type": account.type,
        "type_label": account.get_type_display(),
        "subtype": account.subtype,
        "subtype_label": account.get_subtype_display() if account.subtype else "",
        "description": account.description,
        "is_active": account.is_active,
        "normal_balance": account.normal_balance,
    }
    if balance is not None:
        result["balance"] = money(balance)
    return result


def accounts_with_balances(accounts):
    """Yield (account, balance) pairs, each balance signed toward the account's normal side."""
    posted = Q(journal_lines__entry__status=JournalEntry.Status.POSTED)
    for account in accounts.annotate(debits=Sum("journal_lines__debit", filter=posted), credits=Sum("journal_lines__credit", filter=posted)):
        raw = (account.debits or 0) - (account.credits or 0)
        yield account, raw if account.normal_balance == "debit" else -raw


def contact_json(contact):
    return {
        "id": contact.pk,
        "name": contact.name,
        "kind": contact.kind,
        "kind_label": contact.get_kind_display(),
        "email": contact.email,
        "phone": contact.phone,
        "address": contact.address,
        "notes": contact.notes,
        "is_active": contact.is_active,
    }


def entry_edit_url(entry):
    """Where to edit this entry, or None. Invoice and bill entries are edited through their document."""
    if entry.is_deleted:
        return None
    if entry.source == JournalEntry.Source.GENERAL:
        return f"/transactions/{entry.pk}/edit/"
    if entry.source in (JournalEntry.Source.INVOICE, JournalEntry.Source.BILL):
        document = getattr(entry, "business_document", None)
        if document and can_edit_document(document):
            return f"/documents/{document.pk}/edit/"
    if entry.source == JournalEntry.Source.OWNER:
        activity = getattr(entry, "owner_activity", None)
        if activity:
            return f"/owners/activity/{activity.pk}/edit/"
    return None


def entry_json(entry, detail=False):
    lines = list(entry.lines.all())
    edit_url = entry_edit_url(entry)
    result = {
        "id": entry.pk,
        "number": entry.number,
        "date": entry.date.isoformat(),
        "description": entry.description,
        "memo": entry.memo,
        "status": entry.status,
        "status_label": entry.get_status_display(),
        "source": entry.source,
        "source_label": entry.get_source_display(),
        "contact": contact_json(entry.contact) if entry.contact else None,
        "linked_entry": {"id": entry.linked_entry_id, "number": entry.linked_entry.number} if entry.linked_entry else None,
        "total": money(sum((line.debit for line in lines), Decimal("0.00"))),
        "version": entry.version,
        "can_edit": edit_url is not None,
        "edit_url": edit_url,
        "can_delete": can_delete_entry(entry),
        "is_deleted": entry.is_deleted,
        "deleted_at": entry.deleted_at.isoformat() if entry.deleted_at else None,
        "deleted_by": (entry.deleted_by.get_full_name() or entry.deleted_by.username) if entry.deleted_by else "",
        "deleted_reason": entry.deleted_reason,
        "accounts": [line.account.name for line in lines],
    }
    if detail:
        result.update({
            "created_by": entry.created_by.get_full_name() or entry.created_by.username,
            "posted_by": (entry.posted_by.get_full_name() or entry.posted_by.username) if entry.posted_by else "",
            "posted_at": entry.posted_at.isoformat() if entry.posted_at else None,
            "lines": [{
                "id": line.pk,
                "account": account_json(line.account),
                "description": line.description,
                "debit": money(line.debit),
                "credit": money(line.credit),
                "owner": contact_json(line.owner) if line.owner else None,
            } for line in lines],
            "attachments": [{
                "id": item.pk,
                "name": item.original_name,
                "size": item.size,
                "content_type": item.content_type,
                "download_url": f"/attachments/{item.pk}/download/",
            } for item in entry.attachments.all()],
        })
    return result


def document_json(document, detail=False):
    result = {
        "id": document.pk,
        "kind": document.kind,
        "kind_label": document.get_kind_display(),
        "number": document.number,
        "contact": contact_json(document.contact),
        "issue_date": document.issue_date.isoformat(),
        "due_date": document.due_date.isoformat(),
        "description": document.description,
        "amount": money(document.amount),
        "amount_paid": money(document.amount_paid),
        "balance_due": money(document.balance_due),
        "status": document.status,
        "status_label": document.get_status_display(),
        "journal_entry": {"id": document.journal_entry_id, "number": document.journal_entry.number},
    }
    if detail:
        result.update({
            "can_edit": can_edit_document(document),
            "control_account": account_json(document.control_account),
            "category_account": account_json(document.category_account),
            "payments": [{
                "id": payment.pk,
                "date": payment.date.isoformat(),
                "amount": money(payment.amount),
                "cash_account": account_json(payment.cash_account),
                "journal_entry": {"id": payment.journal_entry_id, "number": payment.journal_entry.number},
            } for payment in document.payments.all()],
        })
    return result


def audit_json(event):
    return {
        "id": event.pk,
        "actor": (event.actor.get_full_name() or event.actor.username) if event.actor else "System",
        "action": event.action,
        "object_type": event.object_type,
        "object_id": event.object_id,
        "before": event.before,
        "after": event.after,
        "created_at": event.created_at.isoformat(),
    }


@ensure_csrf_cookie
@api_view(authenticated=False)
def session_api(request):
    get_token(request)
    if not request.user.is_authenticated:
        return JsonResponse({"authenticated": False})
    role = user_role(request.user)
    return JsonResponse({
        "authenticated": True,
        "user": {"id": request.user.pk, "username": request.user.username, "name": request.user.get_full_name() or request.user.username, "role": role, "role_label": UserProfile.Role(role).label},
        "permissions": {"edit_books": ROLE_LEVEL[role] >= ROLE_LEVEL[UserProfile.Role.BOOKKEEPER], "administer": ROLE_LEVEL[role] >= ROLE_LEVEL[UserProfile.Role.ADMIN], "update_system": role == UserProfile.Role.OWNER},
        "update_available": ROLE_LEVEL[role] >= ROLE_LEVEL[UserProfile.Role.ADMIN] and updates.update_available(),
    })


@api_view(methods=("POST",), authenticated=False)
def login_api(request):
    data = request_data(request)
    user = authenticate(request, username=data.get("username", ""), password=data.get("password", ""))
    if not user:
        return JsonResponse({"error": "The username or password is incorrect."}, status=400)
    if not user.is_active:
        return JsonResponse({"error": "This login is inactive."}, status=403)
    login(request, user)
    return JsonResponse({"ok": True})


@api_view(methods=("POST",))
def logout_api(request):
    logout(request)
    return JsonResponse({"ok": True})


@api_view(methods=("GET", "POST"))
def profile_api(request):
    user = request.user
    if request.method == "GET":
        return JsonResponse({"profile": {"username": user.username, "first_name": user.first_name, "last_name": user.last_name}})
    before = {"username": user.username, "first_name": user.first_name, "last_name": user.last_name}
    form = ProfileForm(request_data(request), instance=user)
    if not form.is_valid():
        return JsonResponse({"error": "Please correct the highlighted fields.", "fields": form_payload(form)}, status=400)
    password_changed = bool(form.cleaned_data.get("new_password"))
    user = form.save()
    if password_changed:
        update_session_auth_hash(request, user)
    after = {"username": user.username, "first_name": user.first_name, "last_name": user.last_name}
    record_audit(user, "updated own profile", user.profile, before=before, after=after)
    return JsonResponse({"ok": True, "password_changed": password_changed, "profile": after})


@api_view()
def options_api(request):
    return JsonResponse({
        "accounts": [account_json(item) for item in Account.objects.order_by("code")],
        "contacts": [contact_json(item) for item in Contact.objects.order_by("name")],
        "entries": [{"id": item.pk, "number": item.number, "date": item.date.isoformat(), "description": item.description} for item in JournalEntry.objects.filter(status=JournalEntry.Status.POSTED)[:500]],
        "choices": {
            "account_types": choice_list(Account.Type.choices),
            "account_subtypes": choice_list(Account.Subtype.choices),
            "contact_kinds": choice_list(Contact.Kind.choices),
            "entry_sources": choice_list(JournalEntry.Source.choices),
            "owner_activity_kinds": choice_list(OwnerActivity.Kind.choices),
            "roles": choice_list(UserProfile.Role.choices),
        },
    })


@api_view()
def dashboard_api(request):
    today = date.today()
    pnl = income_statement(date(today.year, 1, 1), today)
    cash = sum((row["balance"] for row in account_rows(end=today) if row["account"].subtype in [Account.Subtype.BANK, Account.Subtype.CASH]), Decimal("0.00"))
    invoices = BusinessDocument.objects.filter(kind=BusinessDocument.Kind.INVOICE).exclude(status__in=[BusinessDocument.Status.PAID, BusinessDocument.Status.VOID])
    bills = BusinessDocument.objects.filter(kind=BusinessDocument.Kind.BILL).exclude(status__in=[BusinessDocument.Status.PAID, BusinessDocument.Status.VOID])
    recent = JournalEntry.objects.filter(status=JournalEntry.Status.POSTED).select_related("contact", "linked_entry", "business_document", "owner_activity").prefetch_related("lines__account")[:8]
    return JsonResponse({
        "metrics": {"cash": money(cash), "receivables": money(sum((item.balance_due for item in invoices), Decimal("0.00"))), "payables": money(sum((item.balance_due for item in bills), Decimal("0.00"))), "net_income": money(pnl["net_income"])},
        "recent_entries": [entry_json(item) for item in recent],
        "import_reminders": [import_reminders.reminder_json(item) for item in import_reminders.all_reminders(include_ok=False)],
    })


def parse_lines(data):
    raw_lines = data.get("lines", [])
    if isinstance(raw_lines, str):
        raw_lines = json.loads(raw_lines)
    lines = []
    for index, row in enumerate(raw_lines):
        lines.append({
            "account": Account.objects.get(pk=row.get("account_id")),
            "description": row.get("description", ""),
            "debit": decimal_value(row.get("debit") or 0, f"lines.{index}.debit"),
            "credit": decimal_value(row.get("credit") or 0, f"lines.{index}.credit"),
            "owner": optional_model(Contact, row.get("owner_id")),
        })
    return lines


@api_view(methods=("GET", "POST"))
def transactions_api(request):
    if request.method == "GET":
        entries = JournalEntry.objects.select_related("contact", "linked_entry", "business_document", "owner_activity").prefetch_related("lines__account")
        deleted = request.GET.get("deleted", "")
        if deleted == "only":
            entries = entries.filter(status=JournalEntry.Status.DELETED)
        elif deleted != "all":
            entries = entries.exclude(status=JournalEntry.Status.DELETED)
        query = request.GET.get("q", "").strip()
        if query:
            entries = entries.filter(Q(number__icontains=query) | Q(description__icontains=query) | Q(memo__icontains=query) | Q(contact__name__icontains=query)).distinct()
        if request.GET.get("account"):
            entries = entries.filter(lines__account_id=request.GET["account"]).distinct()
        if request.GET.get("source"):
            entries = entries.filter(source=request.GET["source"])
        if request.GET.get("start"):
            entries = entries.filter(date__gte=date_value(request.GET["start"], "start"))
        if request.GET.get("end"):
            entries = entries.filter(date__lte=date_value(request.GET["end"], "end"))
        return JsonResponse({"entries": [entry_json(item) for item in entries]})
    if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.BOOKKEEPER]:
        return JsonResponse({"error": "You do not have permission to post transactions."}, status=403)
    data = request_data(request)
    entry_date = date_value(data.get("date"))
    if data.get("mode") == "quick":
        amount = decimal_value(data.get("amount"))
        lines = [
            {"account": Account.objects.get(pk=data.get("debit_account_id")), "debit": amount, "credit": 0, "owner": None},
            {"account": Account.objects.get(pk=data.get("credit_account_id")), "debit": 0, "credit": amount, "owner": None},
        ]
    else:
        lines = parse_lines(data)
    entry = create_entry(
        entry_date=entry_date,
        description=data.get("description", "").strip(),
        memo=data.get("memo", "").strip(),
        contact=optional_model(Contact, data.get("contact_id")),
        linked_entry=optional_model(JournalEntry, data.get("linked_entry_id")),
        attachment=request.FILES.get("attachment"),
        user=request.user,
        lines=lines,
    )
    return JsonResponse({"entry": entry_json(entry, detail=True)}, status=201)


@api_view(methods=("GET", "POST", "DELETE"))
def transaction_api(request, pk):
    entry = get_object_or_404(JournalEntry.objects.select_related("contact", "linked_entry", "business_document", "owner_activity", "created_by", "posted_by", "deleted_by").prefetch_related("lines__account", "lines__owner", "attachments"), pk=pk)
    if request.method == "GET":
        audits = AuditEvent.objects.filter(object_type="ledger.JournalEntry", object_id=str(pk))
        return JsonResponse({"entry": entry_json(entry, detail=True), "audits": [audit_json(item) for item in audits]})
    if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.BOOKKEEPER]:
        return JsonResponse({"error": "You do not have permission to edit transactions."}, status=403)
    if request.method == "DELETE":
        entry = delete_entry(entry=entry, user=request.user, reason=request_data(request).get("reason", ""))
        return JsonResponse({"entry": entry_json(entry, detail=True)})
    data = request_data(request)
    entry = update_entry(
        entry=entry,
        entry_date=date_value(data.get("date")),
        description=data.get("description", "").strip(),
        memo=data.get("memo", "").strip(),
        contact=optional_model(Contact, data.get("contact_id")),
        linked_entry=optional_model(JournalEntry, data.get("linked_entry_id")),
        attachment=request.FILES.get("attachment"),
        user=request.user,
        lines=parse_lines(data),
    )
    return JsonResponse({"entry": entry_json(entry, detail=True)})


@api_view(methods=("POST",), minimum_role=UserProfile.Role.BOOKKEEPER)
def transaction_restore_api(request, pk):
    entry = get_object_or_404(JournalEntry.objects.select_related("contact", "linked_entry", "business_document", "owner_activity", "created_by", "posted_by", "deleted_by").prefetch_related("lines__account", "lines__owner", "attachments"), pk=pk)
    entry = restore_entry(entry=entry, user=request.user)
    return JsonResponse({"entry": entry_json(entry, detail=True)})


@api_view(methods=("GET", "POST"))
def accounts_api(request):
    if request.method == "GET":
        return JsonResponse({"accounts": [account_json(account, balance) for account, balance in accounts_with_balances(Account.objects.all())]})
    if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.ADMIN]:
        return JsonResponse({"error": "Administrator access is required."}, status=403)
    form = AccountForm(request_data(request))
    if not form.is_valid():
        return JsonResponse({"error": "Please correct the highlighted fields.", "fields": form_payload(form)}, status=400)
    account = form.save()
    record_audit(request.user, "created", account, after={"code": account.code, "name": account.name, "type": account.type, "subtype": account.subtype})
    return JsonResponse({"account": account_json(account, Decimal("0.00"))}, status=201)


@api_view(methods=("GET", "POST"))
def account_api(request, pk):
    account = get_object_or_404(Account, pk=pk)
    lines = JournalLine.objects.filter(account=account, entry__status=JournalEntry.Status.POSTED).select_related("entry", "owner").order_by("entry__date", "entry__number", "sort_order")
    if request.method == "GET":
        running = Decimal("0.00")
        ledger = []
        for line in lines:
            movement = line.debit - line.credit
            running += movement if account.normal_balance == "debit" else -movement
            ledger.append({"id": line.pk, "date": line.entry.date.isoformat(), "entry": {"id": line.entry_id, "number": line.entry.number}, "description": line.description or line.entry.description, "debit": money(line.debit), "credit": money(line.credit), "balance": money(running)})
        payload = {"account": account_json(account, running), "ledger": ledger}
        if is_synced_account(account):
            payload["sync"] = sync_status(account)
        if account.subtype == Account.Subtype.CREDIT_CARD:
            reminder = CardReminder.objects.filter(account=account).first()
            payload["reminder"] = reminders.card_reminder_json(reminder) if reminder else None
        if account.subtype in import_reminders.REMINDER_SUBTYPES:
            payload["import_reminder"] = import_reminders.settings_json(import_reminders.settings_for(account))
        return JsonResponse(payload)
    if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.ADMIN]:
        return JsonResponse({"error": "Administrator access is required."}, status=403)
    before = account_json(account)
    form = AccountForm(request_data(request), instance=account)
    if not form.is_valid():
        return JsonResponse({"error": "Please correct the highlighted fields.", "fields": form_payload(form)}, status=400)
    account = form.save()
    record_audit(request.user, "updated", account, before=before, after=account_json(account))
    return JsonResponse({"account": account_json(account)})


@api_view(methods=("POST",), minimum_role=UserProfile.Role.BOOKKEEPER)
def account_statement_api(request, pk):
    account = get_object_or_404(Account, pk=pk)
    data = request_data(request)
    statement = record_statement_balance(
        account=account,
        statement_end_date=date_value(data.get("statement_end_date"), "statement_end_date"),
        statement_ending_balance=decimal_value(data.get("statement_ending_balance"), "statement_ending_balance"),
        payment_due_date=optional_date_value(data.get("payment_due_date"), "payment_due_date"),
        minimum_payment=decimal_value(data.get("minimum_payment"), "minimum_payment") if data.get("minimum_payment") not in (None, "") else None,
        user=request.user,
    )
    after = {"account": account.code, "statement_end_date": statement.statement_end_date.isoformat(), "statement_ending_balance": money(statement.statement_ending_balance)}
    if statement.payment_due_date:
        after["payment_due_date"] = statement.payment_due_date.isoformat()
    if statement.minimum_payment is not None:
        after["minimum_payment"] = money(statement.minimum_payment)
    record_audit(request.user, "created", statement, after=after)
    return JsonResponse({"sync": sync_status(account)}, status=201)


@api_view(methods=("GET", "POST"))
def contacts_api(request):
    if request.method == "GET":
        contacts = Contact.objects.all()
        if request.GET.get("kind"):
            contacts = contacts.filter(kind=request.GET["kind"])
        return JsonResponse({"contacts": [contact_json(item) for item in contacts]})
    if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.BOOKKEEPER]:
        return JsonResponse({"error": "Bookkeeper access is required."}, status=403)
    form = ContactForm(request_data(request))
    if not form.is_valid():
        return JsonResponse({"error": "Please correct the highlighted fields.", "fields": form_payload(form)}, status=400)
    contact = form.save()
    record_audit(request.user, "created", contact, after=contact_json(contact))
    return JsonResponse({"contact": contact_json(contact)}, status=201)


@api_view(methods=("GET", "POST"))
def contact_api(request, pk):
    contact = get_object_or_404(Contact, pk=pk)
    if request.method == "GET":
        return JsonResponse({"contact": contact_json(contact)})
    if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.BOOKKEEPER]:
        return JsonResponse({"error": "Bookkeeper access is required."}, status=403)
    before = contact_json(contact)
    form = ContactForm(request_data(request), instance=contact)
    if not form.is_valid():
        return JsonResponse({"error": "Please correct the highlighted fields.", "fields": form_payload(form)}, status=400)
    contact = form.save()
    record_audit(request.user, "updated", contact, before=before, after=contact_json(contact))
    return JsonResponse({"contact": contact_json(contact)})


@api_view(methods=("GET", "POST"))
def documents_api(request):
    if request.method == "GET":
        kind = request.GET.get("kind", BusinessDocument.Kind.INVOICE)
        documents = BusinessDocument.objects.filter(kind=kind).select_related("contact", "journal_entry")
        return JsonResponse({"documents": [document_json(item) for item in documents], "kind": kind})
    if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.BOOKKEEPER]:
        return JsonResponse({"error": "Bookkeeper access is required."}, status=403)
    data = request_data(request)
    kind = data.get("kind")
    if kind not in BusinessDocument.Kind.values:
        raise ValidationError({"kind": "Choose invoice or bill."})
    form = BusinessDocumentForm(data, request.FILES, kind=kind)
    if not form.is_valid():
        return JsonResponse({"error": "Please correct the highlighted fields.", "fields": form_payload(form)}, status=400)
    document = create_document(kind=kind, user=request.user, attachment=form.cleaned_data.pop("attachment"), **form.cleaned_data)
    return JsonResponse({"document": document_json(document, detail=True)}, status=201)


@api_view(methods=("GET", "POST"))
def document_api(request, pk):
    document = get_object_or_404(BusinessDocument.objects.select_related("contact", "journal_entry", "control_account", "category_account").prefetch_related("payments__journal_entry", "payments__cash_account"), pk=pk)
    if request.method == "GET":
        return JsonResponse({"document": document_json(document, detail=True)})
    if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.BOOKKEEPER]:
        return JsonResponse({"error": "Bookkeeper access is required."}, status=403)
    # The form writes cleaned values onto its instance, so give it a copy and let the service work from the stored row.
    form = BusinessDocumentForm(request_data(request), request.FILES, instance=BusinessDocument.objects.get(pk=pk), kind=document.kind)
    if not form.is_valid():
        return JsonResponse({"error": "Please correct the highlighted fields.", "fields": form_payload(form)}, status=400)
    document = update_document(document=document, user=request.user, attachment=form.cleaned_data.pop("attachment"), **form.cleaned_data)
    document = BusinessDocument.objects.select_related("contact", "journal_entry", "control_account", "category_account").prefetch_related("payments__journal_entry", "payments__cash_account").get(pk=pk)
    return JsonResponse({"document": document_json(document, detail=True)})


@api_view(methods=("POST",), minimum_role=UserProfile.Role.BOOKKEEPER)
def payment_api(request, pk):
    document = get_object_or_404(BusinessDocument, pk=pk)
    data = request_data(request)
    payment = create_payment(document=document, payment_date=date_value(data.get("date")), amount=decimal_value(data.get("amount")), cash_account=Account.objects.get(pk=data.get("cash_account_id")), memo=data.get("memo", ""), attachment=request.FILES.get("attachment"), user=request.user)
    return JsonResponse({"entry_id": payment.journal_entry_id}, status=201)


@api_view(methods=("GET", "POST"))
def owners_api(request):
    if request.method == "GET":
        rows = {row["owner"].pk: row for row in owner_balances()}
        for owner in Contact.objects.filter(kind=Contact.Kind.OWNER, is_active=True):
            rows.setdefault(owner.pk, {"owner": owner, "contributions": Decimal("0.00"), "draws": Decimal("0.00"), "owed": Decimal("0.00")})
        rows = sorted(rows.values(), key=lambda row: row["owner"].name)
        activities = list(owner_links.activities_queryset()[:50])
        links = owner_links.statement_links(activities)
        return JsonResponse({
            "owners": [{"owner": contact_json(row["owner"]), "contributions": money(row["contributions"]), "draws": money(row["draws"]), "owed": money(row["owed"])} for row in rows],
            "activities": [owner_activity_row(item, links[item.pk]) for item in activities],
        })
    if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.BOOKKEEPER]:
        return JsonResponse({"error": "Bookkeeper access is required."}, status=403)
    data = request_data(request)
    activity = create_owner_activity(user=request.user, **owner_activity_fields(request, data))
    return JsonResponse({"entry_id": activity.journal_entry_id}, status=201)


def owner_activity_row(activity, links):
    entry = activity.journal_entry
    cash = owner_links.cash_account(activity)
    return {
        "id": activity.pk,
        "date": entry.date.isoformat(),
        "owner": contact_json(activity.owner),
        "kind": activity.kind,
        "kind_label": activity.get_kind_display(),
        "amount": money(activity.amount),
        "entry": {"id": activity.journal_entry_id, "number": entry.number},
        "can_edit": not entry.is_deleted,
        "cash_account": {"id": cash.pk, "display_name": str(cash)} if cash else None,
        # Signed as the bank row shows it, to prefill the link form.
        "statement_amount": money(owner_links.statement_amount(activity, cash.pk)) if cash else None,
        "statement_links": links,
        "linked_to_statement": bool(cash and any(link["account_id"] == cash.pk for link in links)),
    }


def owner_activity_fields(request, data):
    return {
        "owner": Contact.objects.get(pk=data.get("owner_id")),
        "kind": data.get("kind"),
        "activity_date": date_value(data.get("date")),
        "amount": decimal_value(data.get("amount")),
        "cash_account": Account.objects.get(pk=data.get("cash_account_id")),
        "offset_account": Account.objects.get(pk=data.get("offset_account_id")),
        "memo": data.get("memo", ""),
        "attachment": request.FILES.get("attachment"),
    }


def owner_activity_json(activity):
    entry = activity.journal_entry
    lines = list(entry.lines.all())
    cash = next((line for line in lines if line.account.subtype in {Account.Subtype.BANK, Account.Subtype.CASH}), None)
    offset = next((line for line in lines if line is not cash), None)
    return {
        "id": activity.pk,
        "owner": contact_json(activity.owner),
        "kind": activity.kind,
        "kind_label": activity.get_kind_display(),
        "date": entry.date.isoformat(),
        "amount": money(activity.amount),
        "memo": entry.memo,
        "cash_account": account_json(cash.account) if cash else None,
        "offset_account": account_json(offset.account) if offset else None,
        "entry": {"id": entry.pk, "number": entry.number, "is_deleted": entry.is_deleted},
        "statement_links": owner_links.statement_links([activity])[activity.pk],
    }


@api_view(methods=("GET", "POST"))
def owner_activity_api(request, pk):
    activity = get_object_or_404(OwnerActivity.objects.select_related("owner", "journal_entry").prefetch_related("journal_entry__lines__account"), pk=pk)
    if request.method == "GET":
        return JsonResponse({"activity": owner_activity_json(activity)})
    if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.BOOKKEEPER]:
        return JsonResponse({"error": "Bookkeeper access is required."}, status=403)
    activity = update_owner_activity(activity=activity, user=request.user, **owner_activity_fields(request, request_data(request)))
    return JsonResponse({"entry_id": activity.journal_entry_id})


@api_view(methods=("POST",), minimum_role=UserProfile.Role.BOOKKEEPER)
def owner_activity_link_api(request, pk):
    """Link an owner activity to its bank or cash statement row by hand. Posts nothing."""
    activity = get_object_or_404(owner_links.activities_queryset(), pk=pk)
    data = request_data(request)
    try:
        occurrence = int(data.get("occurrence") or 0)
    except (TypeError, ValueError) as exc:
        raise ValidationError({"occurrence": "Enter a whole number."}) from exc
    dry_run = str(data.get("dry_run", "")).lower() in ("1", "true", "yes", "on") or data.get("dry_run") is True
    with transaction.atomic():
        linked = owner_links.link_to_statement_row(
            activity=activity,
            statement_account=Account.objects.get(pk=data.get("statement_account_id")),
            row_date=date_value(data.get("date")),
            description=data.get("description", ""),
            amount=owner_links.statement_row_amount(data.get("amount")),
            reference=data.get("reference", ""),
            occurrence=occurrence,
            user=request.user,
            dry_run=dry_run,
        )
    return JsonResponse({"dry_run": dry_run, "import_ref": linked["import_ref"], "warnings": linked["warnings"], "statement_links": owner_links.statement_links([activity])[activity.pk]})


@api_view()
def report_api(request, report):
    as_of = date_value(request.GET.get("as_of", date.today().isoformat()), "as_of")
    start = date_value(request.GET.get("start", date(as_of.year, 1, 1).isoformat()), "start")
    end = date_value(request.GET.get("end", as_of.isoformat()), "end")
    base = {"report": report, "as_of": as_of.isoformat(), "start": start.isoformat(), "end": end.isoformat()}
    if report == "trial-balance":
        rows, debits, credits = trial_balance(as_of)
        base.update({"title": "Trial balance", "rows": [{"account": account_json(row["account"]), "debit": money(row["debit_balance"]), "credit": money(row["credit_balance"])} for row in rows if row["debit_balance"] or row["credit_balance"]], "total_debits": money(debits), "total_credits": money(credits)})
    elif report == "balance-sheet":
        groups = balance_sheet(as_of)
        base.update({"title": "Balance sheet", "groups": {key: {"rows": [{"account": account_json(row["account"]), "balance": money(row["balance"])} for row in group["rows"]], "total": money(group["total"]), "current_earnings": money(group.get("current_earnings", 0))} for key, group in groups.items()}})
    elif report == "income-statement":
        statement = income_statement(start, end)
        base.update({"title": "Profit and loss", "revenue": [{"account": account_json(row["account"]), "balance": money(row["balance"])} for row in statement["revenue"]], "expenses": [{"account": account_json(row["account"]), "balance": money(row["balance"])} for row in statement["expenses"]], "revenue_total": money(statement["revenue_total"]), "expense_total": money(statement["expense_total"]), "net_income": money(statement["net_income"])})
    elif report in {"receivables-aging", "payables-aging"}:
        kind = BusinessDocument.Kind.INVOICE if report == "receivables-aging" else BusinessDocument.Kind.BILL
        rows, buckets = aging(kind, as_of)
        base.update({"title": "Accounts receivable aging" if kind == BusinessDocument.Kind.INVOICE else "Accounts payable aging", "rows": [{"document": document_json(row["document"]), "days": row["days"], "bucket": row["bucket"], "balance": money(row["balance"])} for row in rows], "buckets": {key: money(value) for key, value in buckets.items()}})
    elif report == "owner-balances":
        rows = owner_balances(as_of)
        base.update({"title": "Owner balances", "rows": [{"owner": contact_json(row["owner"]), "contributions": money(row["contributions"]), "draws": money(row["draws"]), "owed": money(row["owed"])} for row in rows]})
    elif report == "general-ledger":
        lines = JournalLine.objects.filter(entry__status=JournalEntry.Status.POSTED, entry__date__range=(start, end)).select_related("entry", "account", "owner").order_by("entry__date", "entry__number", "sort_order")
        base.update({"title": "General ledger", "lines": [{"id": line.pk, "date": line.entry.date.isoformat(), "entry": {"id": line.entry_id, "number": line.entry.number}, "account": account_json(line.account), "description": line.description or line.entry.description, "debit": money(line.debit), "credit": money(line.credit)} for line in lines]})
    else:
        return JsonResponse({"error": "Report not found."}, status=404)
    return JsonResponse(base)


@api_view(methods=("GET", "POST"), minimum_role=UserProfile.Role.ADMIN)
def periods_api(request):
    if request.method == "GET":
        periods = AccountingPeriod.objects.select_related("closed_by")
        return JsonResponse({"periods": [{"id": item.pk, "year": item.year, "month": item.month, "label": str(item), "is_closed": item.is_closed, "closed_at": item.closed_at.isoformat() if item.closed_at else None, "closed_by": item.closed_by.username if item.closed_by else ""} for item in periods]})
    form = AccountingPeriodForm(request_data(request))
    if not form.is_valid():
        return JsonResponse({"error": "Please correct the highlighted fields.", "fields": form_payload(form)}, status=400)
    period, created = AccountingPeriod.objects.get_or_create(**form.cleaned_data)
    return JsonResponse({"id": period.pk, "created": created}, status=201 if created else 200)


@api_view(methods=("POST",), minimum_role=UserProfile.Role.ADMIN)
def period_toggle_api(request, pk):
    period = get_object_or_404(AccountingPeriod, pk=pk)
    if period.is_closed:
        period.closed_at = None
        period.closed_by = None
        action = "reopened"
    else:
        period.closed_at = timezone.now()
        period.closed_by = request.user
        action = "closed"
    period.save(update_fields=["closed_at", "closed_by"])
    record_audit(request.user, action, period, after={"year": period.year, "month": period.month, "is_closed": period.is_closed})
    return JsonResponse({"ok": True, "action": action})


@api_view(methods=("GET", "POST"), minimum_role=UserProfile.Role.ADMIN)
def users_api(request):
    if request.method == "GET":
        users = get_user_model().objects.select_related("profile")
        return JsonResponse({"users": [{"id": item.pk, "username": item.username, "first_name": item.first_name, "last_name": item.last_name, "name": item.get_full_name(), "role": item.profile.role, "role_label": item.profile.get_role_display(), "is_active": item.is_active} for item in users]})
    form = UserCreateForm(request_data(request))
    if not form.is_valid():
        return JsonResponse({"error": "Please correct the highlighted fields.", "fields": form_payload(form)}, status=400)
    user = form.save()
    record_audit(request.user, "created", user.profile, after={"username": user.username, "role": user.profile.role, "is_active": user.is_active})
    return JsonResponse({"id": user.pk}, status=201)


def delete_user(request, user):
    """Permanently remove a login, refusing when that would break the books.

    Refusing self-deletion plus the role check below is what keeps the last
    owner reachable: deleting an owner takes an owner, who cannot be the target.
    """
    if user == request.user:
        return JsonResponse({"error": "You cannot delete your own login."}, status=400)
    if ROLE_LEVEL[user_role(user)] > ROLE_LEVEL[user_role(request.user)]:
        return JsonResponse({"error": "You cannot delete a login with a higher role than your own."}, status=403)
    snapshot = {"username": user.username, "role": user.profile.role, "is_active": user.is_active}
    try:
        with transaction.atomic():
            record_audit(request.user, "deleted", user.profile, before=snapshot)
            user.delete()
    except ProtectedError:
        return JsonResponse({"error": "This user is referenced by existing bookkeeping records and cannot be deleted. Deactivate the login instead."}, status=409)
    return JsonResponse({"ok": True})


@api_view(methods=("GET", "POST", "DELETE"), minimum_role=UserProfile.Role.ADMIN)
def user_api(request, pk):
    user = get_object_or_404(get_user_model().objects.select_related("profile"), pk=pk)
    if request.method == "GET":
        return JsonResponse({"user": {"id": user.pk, "username": user.username, "first_name": user.first_name, "last_name": user.last_name, "role": user.profile.role, "is_active": user.is_active}})
    if request.method == "DELETE":
        return delete_user(request, user)
    before = {"role": user.profile.role, "is_active": user.is_active}
    form = UserUpdateForm(request_data(request), instance=user)
    if not form.is_valid():
        return JsonResponse({"error": "Please correct the highlighted fields.", "fields": form_payload(form)}, status=400)
    if user == request.user and not form.cleaned_data["is_active"]:
        return JsonResponse({"error": "You cannot deactivate your own login.", "fields": {"is_active": ["Keep your current login active."]}}, status=400)
    user = form.save()
    record_audit(request.user, "updated", user.profile, before=before, after={"username": user.username, "role": user.profile.role, "is_active": user.is_active})
    return JsonResponse({"ok": True})


def token_json(token):
    return {
        "id": token.pk,
        "name": token.name,
        "hint": token.hint,
        "created_at": token.created_at.isoformat(),
        "last_used_at": token.last_used_at.isoformat() if token.last_used_at else None,
    }


@api_view(methods=("GET", "POST"))
def tokens_api(request):
    """The signed-in user's own AI access tokens. Each acts with that user's role."""
    if request.method == "GET":
        return JsonResponse({"tokens": [token_json(item) for item in request.user.api_tokens.all()]})
    name = str(request_data(request).get("name", "")).strip()
    if not name:
        raise ValidationError({"name": "Give the token a name, such as the assistant it is for."})
    token, raw = ApiToken.issue(user=request.user, name=name[:80])
    record_audit(request.user, "created", token, after={"name": token.name, "hint": token.hint})
    return JsonResponse({"token": token_json(token), "secret": raw}, status=201)


@api_view(methods=("DELETE",))
def token_api(request, pk):
    token = get_object_or_404(ApiToken, pk=pk, user=request.user)
    record_audit(request.user, "revoked", token, before={"name": token.name, "hint": token.hint})
    token.delete()
    return JsonResponse({"ok": True})


@api_view()
def audit_api(request):
    events = AuditEvent.objects.select_related("actor")[:500]
    return JsonResponse({"events": [audit_json(item) for item in events]})


@api_view(authenticated=False)
def health_api(request):
    """Unauthenticated liveness probe.

    The updater polls this after swapping the image and compares `sha` against
    the version it installed, so a container that merely answers on port 8000
    is not mistaken for a successful update.
    """
    from django.db import connection
    from django.db.migrations.executor import MigrationExecutor

    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
        executor = MigrationExecutor(connection)
        pending = bool(executor.migration_plan(executor.loader.graph.leaf_nodes()))
        status, code = ("ok", 200) if not pending else ("migrations_pending", 503)
    except Exception as error:  # noqa: BLE001 - a probe must answer, not raise
        return JsonResponse({"status": "error", "detail": str(error), **updates.current_version()}, status=503)
    return JsonResponse({"status": status, "migrations_pending": pending, **updates.current_version()}, status=code)


@api_view(minimum_role=UserProfile.Role.ADMIN)
def system_update_api(request):
    state = updates.check_github()
    return JsonResponse({
        "current": updates.current_version(),
        "state": updates.state_json(state),
        "run": updates.run_json(updates.read_status()),
    })


@api_view(methods=("POST",), minimum_role=UserProfile.Role.ADMIN)
def system_update_check_api(request):
    state = updates.check_github(force=True)
    return JsonResponse({"current": updates.current_version(), "state": updates.state_json(state)})


@api_view(methods=("POST",), minimum_role=UserProfile.Role.OWNER)
def system_update_apply_api(request):
    data = request_data(request)
    run = updates.request_update(request.user, data.get("target_sha", ""))
    return JsonResponse({"ok": True, "run": updates.run_json(run)})


@api_view(minimum_role=UserProfile.Role.ADMIN)
def system_update_status_api(request):
    return JsonResponse({"run": updates.run_json(updates.read_status()), "current": updates.current_version()})


# -- Partnership: ownership over time and allocation reports -------------------


def optional_date_value(value, field):
    return date_value(value, field) if value not in (None, "") else None


def owner_interest_fields(data, period=None):
    owner = period.owner_contact if period else Contact.objects.filter(pk=data.get("owner_id") or None).first()
    return {
        "owner": owner,
        "effective_start": date_value(data.get("effective_start"), "effective_start"),
        "effective_end": optional_date_value(data.get("effective_end"), "effective_end"),
        "percentage": data.get("percentage"),
        "notes": data.get("notes", ""),
        "source_document": data.get("source_document", ""),
    }


def reserved_interest_fields(data):
    return {
        "label": data.get("label", ""),
        "effective_start": date_value(data.get("effective_start"), "effective_start"),
        "effective_end": optional_date_value(data.get("effective_end"), "effective_end"),
        "percentage": data.get("percentage"),
        "notes": data.get("notes", ""),
        "source_document": data.get("source_document", ""),
    }


def admin_required_response():
    return JsonResponse({"error": "Administrator access is required to change ownership."}, status=403)


@api_view(methods=("GET", "POST"))
def owner_interests_api(request):
    if request.method == "GET":
        periods = OwnerInterestPeriod.objects.select_related("owner_contact")
        if request.GET.get("owner_id"):
            periods = periods.filter(owner_contact_id=request.GET["owner_id"])
        return JsonResponse({"periods": [owner_interest_json(item) for item in periods]})
    if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.ADMIN]:
        return admin_required_response()
    period = save_owner_interest(user=request.user, **owner_interest_fields(request_data(request)))
    return JsonResponse({"period": owner_interest_json(period)}, status=201)


@api_view(methods=("GET", "POST", "DELETE"))
def owner_interest_api(request, pk):
    period = get_object_or_404(OwnerInterestPeriod.objects.select_related("owner_contact"), pk=pk)
    if request.method == "GET":
        return JsonResponse({"period": owner_interest_json(period)})
    if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.ADMIN]:
        return admin_required_response()
    if request.method == "DELETE":
        delete_interest(user=request.user, period=period)
        return JsonResponse({"ok": True})
    period = save_owner_interest(user=request.user, period=period, **owner_interest_fields(request_data(request), period))
    return JsonResponse({"period": owner_interest_json(period)})


@api_view(methods=("GET", "POST"))
def reserved_interests_api(request):
    if request.method == "GET":
        return JsonResponse({"periods": [reserved_interest_json(item) for item in ReservedInterestPeriod.objects.all()]})
    if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.ADMIN]:
        return admin_required_response()
    period = save_reserved_interest(user=request.user, **reserved_interest_fields(request_data(request)))
    return JsonResponse({"period": reserved_interest_json(period)}, status=201)


@api_view(methods=("GET", "POST", "DELETE"))
def reserved_interest_api(request, pk):
    period = get_object_or_404(ReservedInterestPeriod, pk=pk)
    if request.method == "GET":
        return JsonResponse({"period": reserved_interest_json(period)})
    if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.ADMIN]:
        return admin_required_response()
    if request.method == "DELETE":
        delete_interest(user=request.user, period=period)
        return JsonResponse({"ok": True})
    period = save_reserved_interest(user=request.user, period=period, **reserved_interest_fields(request_data(request)))
    return JsonResponse({"period": reserved_interest_json(period)})


@api_view(methods=("POST",), minimum_role=UserProfile.Role.ADMIN)
def interest_end_api(request, kind, pk):
    model = OwnerInterestPeriod if kind == "owner" else ReservedInterestPeriod
    period = get_object_or_404(model, pk=pk)
    period = end_interest(user=request.user, period=period, effective_end=date_value(request_data(request).get("effective_end"), "effective_end"))
    return JsonResponse({"period": owner_interest_json(period) if kind == "owner" else reserved_interest_json(period)})


@api_view(methods=("GET", "POST"))
def partnership_settings_api(request):
    if request.method == "POST":
        if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.ADMIN]:
            return JsonResponse({"error": "Administrator access is required to change partnership settings."}, status=403)
        data = request_data(request)
        values = {key: data[key] for key in ("allocation_method", "convention", "unissued_allocation_policy", "change_day_belongs_to", "written_statement") if key in data}
        if "written_statement_date" in data:
            values["written_statement_date"] = optional_date_value(data["written_statement_date"], "written_statement_date")
        save_settings(user=request.user, **values)
    return JsonResponse({"settings": settings_json(PartnershipSettings.load())})


PARTNERSHIP_REPORTS = {"partner-allocation": "Partner allocation", "capital-rollforward": "Capital account rollforward"}


def partnership_report(request, report):
    as_of = date_value(request.GET.get("as_of", date.today().isoformat()), "as_of")
    start = date_value(request.GET.get("start", date(as_of.year, 1, 1).isoformat()), "start")
    end = date_value(request.GET.get("end", as_of.isoformat()), "end")
    if start > end:
        raise ValidationError({"start": "The start date must be on or before the end date."})
    base = {"report": report, "title": PARTNERSHIP_REPORTS[report], "as_of": as_of.isoformat(), "start": start.isoformat(), "end": end.isoformat()}
    if report == "partner-allocation":
        base.update(partner_allocation_report(start, end))
    else:
        owner_id = request.GET.get("owner_id") or None
        base.update(capital_account_rollforward(start, end, owner_id=int(owner_id) if owner_id else None))
    return base


@api_view()
def partnership_report_api(request, report):
    if report not in PARTNERSHIP_REPORTS:
        return JsonResponse({"error": "Report not found."}, status=404)
    return JsonResponse(partnership_report(request, report))


@api_view()
def partnership_report_csv_api(request, report):
    if report not in PARTNERSHIP_REPORTS:
        return JsonResponse({"error": "Report not found."}, status=404)
    data = partnership_report(request, report)
    output = io.StringIO()
    writer = csv.writer(output)
    if report == "partner-allocation":
        writer.writerow(["Segment start", "Segment end", "Days", "Segment net income", "Allocated income", "Owner", "Owner id", "Stated %", "Effective %", "Amount"])
        for segment in data["segments"]:
            for row in segment["allocations"]:
                writer.writerow([segment["start"], segment["end"], segment["days"], segment["net_income"], segment["allocated_income"], row["name"], row["owner_id"], row["stated_pct"], row["effective_pct"], row["amount"]])
            if not segment["allocations"]:
                writer.writerow([segment["start"], segment["end"], segment["days"], segment["net_income"], segment["allocated_income"], "Unallocated", "", "", "", segment["allocated_income"]])
        writer.writerow([])
        writer.writerow(["Totals by owner"])
        for row in data["totals_by_owner"]:
            writer.writerow(["", "", "", "", "", row["name"], row["owner_id"], "", "", row["amount"]])
        writer.writerow(["", "", "", "", "", "Unallocated", "", "", "", data["unallocated"]])
        writer.writerow(["", "", "", "", "", "Net income", "", "", "", data["net_income"]])
        writer.writerow([])
        writer.writerow(["Method", data["method"], "Convention", data["convention"], "Change day belongs to", data["change_day_belongs_to"]])
    else:
        writer.writerow(["Owner", "Owner id", "Beginning", "Contributions", "Draws", "Allocated income (loss)", "Other", "Ending"])
        for row in data["owners"]:
            writer.writerow([row["owner_name"], row["owner_id"], row["beginning"], row["contributions"], row["draws"], row["allocated_income_loss"], row["other"], row["ending"]])
    for warning in data["warnings"]:
        writer.writerow(["Note", warning])
    response = HttpResponse(output.getvalue(), content_type="text/csv")
    response["Content-Disposition"] = f'attachment; filename="{report}-{data["start"]}-to-{data["end"]}.csv"'
    return response


# -- Founder-borne expense log ----------------------------------------------------
#
# Kept apart from the books: these endpoints only touch the founder expense
# tables (and the audit log), never the ledger.


def founder_filters(request):
    owner_id = request.GET.get("owner_id") or None
    year = request.GET.get("year") or None
    try:
        return {
            "owner_id": int(owner_id) if owner_id else None,
            "year": int(year) if year else None,
            "include_withdrawn": request.GET.get("include_withdrawn") in {"1", "true", "yes"},
        }
    except ValueError as exc:
        raise ValidationError({"__all__": "owner_id and year must be whole numbers."}) from exc


@api_view(methods=("GET", "POST"))
def founder_expenses_api(request):
    if request.method == "POST":
        if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.BOOKKEEPER]:
            return JsonResponse({"error": "You do not have permission to perform this action."}, status=403)
        data = request_data(request)
        confirm = str(data.get("confirm_duplicate") or "").strip().lower() in {"1", "true", "yes"}
        expense = founder.create_expense(user=request.user, data=data, receipts=request.FILES.getlist("receipts"), confirm_duplicate=confirm)
        return JsonResponse({"entry": founder.expense_json(expense)}, status=201)
    filters = founder_filters(request)
    window = FounderExpenseSettings.load()
    names = founder.category_names()
    return JsonResponse({
        "entries": [founder.expense_json(item, window, names) for item in founder.expenses(**filters)],
        "settings": founder.settings_json(window),
    })


@api_view()
def founder_expense_summary_api(request):
    filters = founder_filters(request)
    year = filters["year"] or timezone.localdate().year
    return JsonResponse({"year": year, "owners": founder.summary(year, owner_id=filters["owner_id"])})


@api_view(methods=("GET", "POST"))
def founder_expense_api(request, pk):
    expense = get_object_or_404(FounderExpense.objects.select_related("owner_contact").prefetch_related("receipts"), pk=pk)
    if request.method == "POST":
        if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.BOOKKEEPER]:
            return JsonResponse({"error": "You do not have permission to perform this action."}, status=403)
        expense = founder.update_expense(user=request.user, expense=expense, data=request_data(request), receipts=request.FILES.getlist("receipts"))
        expense = FounderExpense.objects.prefetch_related("receipts").get(pk=expense.pk)
    return JsonResponse({"entry": founder.expense_json(expense)})


@api_view(methods=("POST",), minimum_role=UserProfile.Role.BOOKKEEPER)
def founder_expense_withdraw_api(request, pk):
    expense = get_object_or_404(FounderExpense, pk=pk)
    expense = founder.withdraw_expense(user=request.user, expense=expense, reason=request_data(request).get("reason"))
    return JsonResponse({"entry": founder.expense_json(expense)})


@api_view(methods=("POST",), minimum_role=UserProfile.Role.BOOKKEEPER)
def founder_expense_receipts_api(request, pk):
    expense = get_object_or_404(FounderExpense, pk=pk)
    founder.upload_receipts(user=request.user, expense=expense, receipts=request.FILES.getlist("receipts"))
    return JsonResponse({"entry": founder.expense_json(FounderExpense.objects.prefetch_related("receipts").get(pk=pk))}, status=201)


@api_view(methods=("GET", "DELETE"))
def founder_receipt_api(request, pk):
    receipt = get_object_or_404(FounderExpenseReceipt.objects.select_related("expense"), pk=pk)
    if request.method == "DELETE":
        if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.BOOKKEEPER]:
            return JsonResponse({"error": "You do not have permission to perform this action."}, status=403)
        expense_id = receipt.expense_id
        founder.remove_receipt(user=request.user, receipt=receipt)
        return JsonResponse({"entry": founder.expense_json(FounderExpense.objects.prefetch_related("receipts").get(pk=expense_id))})
    try:
        return FileResponse(receipt.file.open("rb"), as_attachment=True, filename=receipt.original_name)
    except FileNotFoundError:
        return JsonResponse({"error": "The receipt file is missing."}, status=404)


@api_view(methods=("POST",), minimum_role=UserProfile.Role.BOOKKEEPER)
def founder_expense_import_api(request):
    upload = request.FILES.get("file")
    if upload is None:
        return JsonResponse({"error": "Choose a CSV file.", "fields": {"file": ["Choose a CSV file."]}}, status=400)
    commit = request.POST.get("commit") in {"1", "true", "yes"}
    return JsonResponse(founder.import_csv(user=request.user, upload=upload, commit=commit))


@api_view()
def founder_expense_export_api(request):
    filters = founder_filters(request)
    window = FounderExpenseSettings.load()
    names = founder.category_names()
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Not company expenses. Not included in company books or tax returns."])
    writer.writerow(["Id", "Owner", "Owner email", "Date paid", "Vendor", "Description", "Amount", "Category", "Category name", "Business purpose", "Property stays personal", "Has receipt", "Receipt link", "Receipt files", "Logged at", "Days to log", "Late", "In special window", "Special window late", "Approval reminder", "Source", "Status", "Withdrawn reason", "Business amount", "Allocation note", "Deadline", "Timely"])
    for expense in founder.expenses(**filters):
        row = founder.expense_json(expense, window, names)
        writer.writerow([
            row["id"], row["owner_name"], expense.owner_contact.email, row["date_paid"], row["vendor"], row["description"], row["amount"],
            row["category"] or "", row["category_name"], row["business_purpose"], "Y" if row["property_stays_personal"] else "N",
            "Y" if row["has_receipt"] else "N", row["receipt_url"], "; ".join(item["name"] for item in row["receipts"]),
            row["logged_at"], row["days_to_log"], "Y" if row["late"] else "N", "Y" if row["in_special_window"] else "N",
            "Y" if row["special_window_late"] else "N", "Y" if row["approval_reminder"] else "N", row["source"], row["status"], row["withdrawn_reason"],
            row["business_amount"], row["allocation_note"], row["deadline"], "Y" if row["timely"] else "N",
        ])
    suffix = f"-{filters['year']}" if filters["year"] else ""
    response = HttpResponse(output.getvalue(), content_type="text/csv")
    response["Content-Disposition"] = f'attachment; filename="founder-expenses{suffix}.csv"'
    return response


@api_view(methods=("GET", "POST"))
def import_settings_api(request):
    if request.method == "POST":
        if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.ADMIN]:
            return JsonResponse({"error": "Administrator access is required to change import settings."}, status=403)
        transfers.save_match_window(user=request.user, days=request_data(request).get("transfer_match_window_days"))
    return JsonResponse({"settings": transfers.settings_json()})


@api_view(methods=("GET", "POST"))
def founder_expense_settings_api(request):
    if request.method == "POST":
        if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.ADMIN]:
            return JsonResponse({"error": "Administrator access is required to change the logging window."}, status=403)
        data = request_data(request)
        founder.save_settings(
            user=request.user,
            start=optional_date_value(data.get("special_window_start"), "special_window_start"),
            end=optional_date_value(data.get("special_window_end"), "special_window_end"),
            deadline=optional_date_value(data.get("special_window_deadline"), "special_window_deadline"),
            standard_deadline_days=data.get("standard_deadline_days") if data.get("standard_deadline_days") not in (None, "") else None,
        )
    return JsonResponse({"settings": founder.settings_json()})


# -- Payment reminders -----------------------------------------------------------


def reminder_audit(reminder):
    return {"account": reminder.account.code, "is_active": reminder.is_active, "due_day": reminder.due_day, "days_before": reminder.days_before, "remind_at": reminder.remind_at.strftime("%H:%M"), "channels": sorted(reminder.channels.values_list("name", flat=True))}


@api_view(methods=("GET", "POST"), minimum_role=UserProfile.Role.BOOKKEEPER)
def account_reminder_api(request, pk):
    account = get_object_or_404(Account, pk=pk)
    reminder = CardReminder.objects.filter(account=account).first()
    if request.method == "POST":
        before = reminder_audit(reminder) if reminder else None
        reminder = reminders.save_card_reminder(account=account, data=request_data(request), user=request.user)
        record_audit(request.user, "updated" if before else "created", reminder, before=before, after=reminder_audit(reminder))
    return JsonResponse({"reminder": reminders.card_reminder_json(reminder) if reminder else None, "scheduler": reminders.scheduler_json()})


# -- Statement import reminders ----------------------------------------------------


@api_view(methods=("GET", "POST"), minimum_role=UserProfile.Role.BOOKKEEPER)
def account_import_reminder_api(request, pk):
    account = get_object_or_404(Account, pk=pk)
    reminder = import_reminders.settings_for(account)
    if request.method == "POST":
        before = import_reminders.audit_snapshot(reminder) if reminder.pk else None
        reminder = import_reminders.save_settings(account=account, data=request_data(request), user=request.user)
        record_audit(request.user, "updated" if before else "created", reminder, before=before, after=import_reminders.audit_snapshot(reminder))
    return JsonResponse({"import_reminder": import_reminders.settings_json(reminder)})


@api_view()
def import_reminders_api(request):
    items = import_reminders.all_reminders(include_ok=request.GET.get("all") in ("1", "true"))
    return JsonResponse({"as_of": import_reminders.today_local().isoformat(), "reminders": [import_reminders.reminder_json(item) for item in items]})


@api_view(methods=("GET", "POST"))
def notification_channels_api(request):
    """Channels are listed (with masked URLs) to anyone who can set a card reminder; only administrators change them."""
    if request.method == "POST":
        if ROLE_LEVEL[user_role(request.user)] < ROLE_LEVEL[UserProfile.Role.ADMIN]:
            return JsonResponse({"error": "Administrator access is required to change notification channels."}, status=403)
        channel = reminders.save_channel(data=request_data(request), user=request.user)
        record_audit(request.user, "created", channel, after={"name": channel.name, "kind": channel.kind, "url": reminders.masked_url(channel.url)})
        return JsonResponse({"channel": reminders.channel_json(channel)}, status=201)
    return JsonResponse({
        "channels": [reminders.channel_json(item) for item in NotificationChannel.objects.all()],
        "kinds": choice_list(NotificationChannel.Kind.choices),
        "scheduler": reminders.scheduler_json(),
    })


@api_view(methods=("POST", "DELETE"), minimum_role=UserProfile.Role.ADMIN)
def notification_channel_api(request, pk):
    channel = get_object_or_404(NotificationChannel, pk=pk)
    before = {"name": channel.name, "kind": channel.kind, "url": reminders.masked_url(channel.url), "is_active": channel.is_active}
    if request.method == "DELETE":
        record_audit(request.user, "deleted", channel, before=before)
        channel.delete()
        return JsonResponse({"ok": True})
    channel = reminders.save_channel(data=request_data(request), user=request.user, channel=channel)
    record_audit(request.user, "updated", channel, before=before, after={"name": channel.name, "kind": channel.kind, "url": reminders.masked_url(channel.url), "is_active": channel.is_active})
    return JsonResponse({"channel": reminders.channel_json(channel)})


@api_view(methods=("POST",), minimum_role=UserProfile.Role.ADMIN)
def notification_channel_test_api(request, pk):
    channel = get_object_or_404(NotificationChannel, pk=pk)
    try:
        reminders.send_test(channel)
    except reminders.NotificationError as error:
        channel.refresh_from_db()
        return JsonResponse({"error": f"The test message was not delivered: {error}", "channel": reminders.channel_json(channel)}, status=502)
    channel.refresh_from_db()
    return JsonResponse({"ok": True, "channel": reminders.channel_json(channel)})
