from calendar import monthrange
from datetime import date
from decimal import Decimal
from hashlib import sha256
from pathlib import Path
from secrets import token_urlsafe
from uuid import uuid4

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import models
from django.db.models import F, Q
from django.utils import timezone


MONEY = {"max_digits": 15, "decimal_places": 2, "default": Decimal("0.00")}


class TimeStampedModel(models.Model):
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class UserProfile(models.Model):
    class Role(models.TextChoices):
        OWNER = "owner", "Owner"
        ADMIN = "admin", "Administrator"
        BOOKKEEPER = "bookkeeper", "Bookkeeper"
        VIEWER = "viewer", "Viewer"

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="profile")
    role = models.CharField(max_length=20, choices=Role.choices, default=Role.VIEWER)

    def __str__(self):
        return f"{self.user.username} ({self.get_role_display()})"


class Account(TimeStampedModel):
    class Type(models.TextChoices):
        ASSET = "asset", "Asset"
        LIABILITY = "liability", "Liability"
        EQUITY = "equity", "Equity"
        REVENUE = "revenue", "Revenue"
        EXPENSE = "expense", "Expense"

    class Subtype(models.TextChoices):
        BANK = "bank", "Bank"
        CASH = "cash", "Cash"
        RECEIVABLE = "accounts_receivable", "Accounts receivable"
        FIXED_ASSET = "fixed_asset", "Fixed asset"
        OTHER_ASSET = "other_asset", "Other asset"
        CREDIT_CARD = "credit_card", "Credit card"
        PAYABLE = "accounts_payable", "Accounts payable"
        OWNER_LOAN_PAYABLE = "owner_loan_payable", "Owner loan payable"
        OTHER_LIABILITY = "other_liability", "Other liability"
        OWNER_CONTRIBUTION = "owner_contribution", "Owner contribution"
        OWNER_DRAW = "owner_draw", "Owner draw"
        RETAINED_EARNINGS = "retained_earnings", "Retained earnings"
        SALES = "sales", "Sales"
        OTHER_REVENUE = "other_revenue", "Other revenue"
        COST_OF_GOODS = "cost_of_goods", "Cost of goods sold"
        OPERATING_EXPENSE = "operating_expense", "Operating expense"
        OTHER_EXPENSE = "other_expense", "Other expense"

    code = models.CharField(max_length=20, unique=True)
    name = models.CharField(max_length=120)
    type = models.CharField(max_length=20, choices=Type.choices)
    subtype = models.CharField(max_length=40, choices=Subtype.choices, blank=True)
    description = models.TextField(blank=True)
    is_active = models.BooleanField(default=True)
    is_system = models.BooleanField(default=False)

    class Meta:
        ordering = ["code", "name"]

    def __str__(self):
        return f"{self.code} - {self.name}"

    def clean(self):
        subtype_types = {
            self.Subtype.BANK: self.Type.ASSET,
            self.Subtype.CASH: self.Type.ASSET,
            self.Subtype.RECEIVABLE: self.Type.ASSET,
            self.Subtype.FIXED_ASSET: self.Type.ASSET,
            self.Subtype.OTHER_ASSET: self.Type.ASSET,
            self.Subtype.CREDIT_CARD: self.Type.LIABILITY,
            self.Subtype.PAYABLE: self.Type.LIABILITY,
            self.Subtype.OWNER_LOAN_PAYABLE: self.Type.LIABILITY,
            self.Subtype.OTHER_LIABILITY: self.Type.LIABILITY,
            self.Subtype.OWNER_CONTRIBUTION: self.Type.EQUITY,
            self.Subtype.OWNER_DRAW: self.Type.EQUITY,
            self.Subtype.RETAINED_EARNINGS: self.Type.EQUITY,
            self.Subtype.SALES: self.Type.REVENUE,
            self.Subtype.OTHER_REVENUE: self.Type.REVENUE,
            self.Subtype.COST_OF_GOODS: self.Type.EXPENSE,
            self.Subtype.OPERATING_EXPENSE: self.Type.EXPENSE,
            self.Subtype.OTHER_EXPENSE: self.Type.EXPENSE,
        }
        if self.subtype and subtype_types.get(self.subtype) != self.type:
            raise ValidationError({"subtype": "This subtype does not belong to the selected account type."})
        if self.pk:
            original = Account.objects.filter(pk=self.pk).values("type", "subtype").first()
            if original and (original["type"] != self.type or original["subtype"] != self.subtype) and self.journal_lines.exists():
                raise ValidationError("Account type and subtype cannot change after the account has posted activity.")

    @property
    def normal_balance(self):
        # Draws are contra-equity: they reduce equity, so they carry a debit balance.
        if self.subtype == self.Subtype.OWNER_DRAW:
            return "debit"
        return self.type_normal_balance(self.type)

    @classmethod
    def type_normal_balance(cls, account_type):
        return "debit" if account_type in {cls.Type.ASSET, cls.Type.EXPENSE} else "credit"


class Contact(TimeStampedModel):
    class Kind(models.TextChoices):
        CUSTOMER = "customer", "Customer"
        VENDOR = "vendor", "Vendor"
        BOTH = "both", "Customer and vendor"
        OWNER = "owner", "Owner"

    name = models.CharField(max_length=160)
    kind = models.CharField(max_length=20, choices=Kind.choices)
    email = models.EmailField(blank=True)
    phone = models.CharField(max_length=40, blank=True)
    address = models.TextField(blank=True)
    notes = models.TextField(blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["name"]

    def __str__(self):
        return self.name


class AccountingPeriod(models.Model):
    year = models.PositiveSmallIntegerField()
    month = models.PositiveSmallIntegerField()
    closed_at = models.DateTimeField(null=True, blank=True)
    closed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL)

    class Meta:
        ordering = ["-year", "-month"]
        constraints = [
            models.UniqueConstraint(fields=["year", "month"], name="unique_accounting_period"),
            models.CheckConstraint(condition=Q(month__gte=1, month__lte=12), name="valid_accounting_month"),
        ]

    @property
    def is_closed(self):
        return self.closed_at is not None

    @property
    def start_date(self):
        return date(self.year, self.month, 1)

    @property
    def end_date(self):
        return date(self.year, self.month, monthrange(self.year, self.month)[1])

    def __str__(self):
        return self.start_date.strftime("%B %Y")


class JournalEntry(TimeStampedModel):
    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        POSTED = "posted", "Posted"
        DELETED = "deleted", "Deleted"

    class Source(models.TextChoices):
        GENERAL = "general", "General"
        INVOICE = "invoice", "Invoice"
        BILL = "bill", "Bill"
        PAYMENT = "payment", "Payment"
        OWNER = "owner", "Owner activity"
        OPENING = "opening", "Opening balance"

    number = models.CharField(max_length=30, unique=True, blank=True)
    date = models.DateField(default=date.today, db_index=True)
    description = models.CharField(max_length=240)
    memo = models.TextField(blank=True)
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.DRAFT, db_index=True)
    source = models.CharField(max_length=20, choices=Source.choices, default=Source.GENERAL)
    contact = models.ForeignKey(Contact, null=True, blank=True, on_delete=models.PROTECT, related_name="journal_entries")
    linked_entry = models.ForeignKey("self", null=True, blank=True, on_delete=models.PROTECT, related_name="linked_payments")
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="entries_created")
    posted_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="entries_posted")
    posted_at = models.DateTimeField(null=True, blank=True)
    deleted_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.PROTECT, related_name="entries_deleted")
    deleted_at = models.DateTimeField(null=True, blank=True)
    deleted_reason = models.CharField(max_length=240, blank=True)
    # Identifies the bank statement row an imported entry came from, so importing
    # an overlapping statement again skips what is already on the books.
    import_ref = models.CharField(max_length=120, blank=True)
    version = models.PositiveIntegerField(default=1)

    class Meta:
        ordering = ["-date", "-number"]
        constraints = [models.UniqueConstraint(fields=["import_ref"], condition=~Q(import_ref=""), name="unique_import_ref")]

    def __str__(self):
        return f"{self.number or 'Draft'} - {self.description}"

    @property
    def total(self):
        return self.lines.aggregate(total=models.Sum("debit"))["total"] or Decimal("0.00")

    @property
    def is_deleted(self):
        return self.status == self.Status.DELETED

    @property
    def is_balanced(self):
        totals = self.lines.aggregate(debits=models.Sum("debit"), credits=models.Sum("credit"))
        return (totals["debits"] or 0) == (totals["credits"] or 0) and (totals["debits"] or 0) > 0


class TransactionImportRef(models.Model):
    """One statement row booked by a transaction, per statement account.

    JournalEntry.import_ref holds a single ref, but a transfer between two of
    the business's own accounts appears on both statements, so it needs one
    ref per side. Refs written since this table was added live here; older
    ones are still only in JournalEntry.import_ref, and import deduplication
    checks both.
    """

    entry = models.ForeignKey(JournalEntry, on_delete=models.CASCADE, related_name="import_refs", db_column="transaction_id")
    account = models.ForeignKey(Account, on_delete=models.PROTECT, related_name="+")
    import_ref = models.CharField(max_length=120)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "transaction_import_refs"
        ordering = ["created_at", "pk"]
        constraints = [
            models.UniqueConstraint(fields=["account", "import_ref"], name="unique_import_ref_per_account"),
            # A transaction books at most one row from each statement.
            models.UniqueConstraint(fields=["entry", "account"], name="one_import_ref_per_entry_account"),
        ]

    def __str__(self):
        return f"{self.import_ref} -> {self.entry_id}"


class ImportSettings(models.Model):
    """How statement imports behave. A singleton."""

    transfer_match_window_days = models.PositiveSmallIntegerField(default=5)
    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    MAX_WINDOW_DAYS = 31

    class Meta:
        verbose_name = "import settings"
        verbose_name_plural = "import settings"

    def __str__(self):
        return "import settings"

    @classmethod
    def load(cls):
        found, _ = cls.objects.get_or_create(pk=1)
        return found

    def save(self, *args, **kwargs):
        self.pk = 1
        super().save(*args, **kwargs)


class EntryNumberSequence(models.Model):
    entry_date = models.DateField(unique=True)
    last_value = models.PositiveIntegerField(default=0)

    def __str__(self):
        return f"{self.entry_date:%Y-%m-%d}: {self.last_value}"


class JournalLine(models.Model):
    entry = models.ForeignKey(JournalEntry, on_delete=models.CASCADE, related_name="lines")
    account = models.ForeignKey(Account, on_delete=models.PROTECT, related_name="journal_lines")
    description = models.CharField(max_length=240, blank=True)
    debit = models.DecimalField(**MONEY)
    credit = models.DecimalField(**MONEY)
    owner = models.ForeignKey(Contact, null=True, blank=True, on_delete=models.PROTECT, related_name="owner_lines")
    sort_order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["sort_order", "id"]
        constraints = [
            models.CheckConstraint(condition=Q(debit__gte=0) & Q(credit__gte=0), name="nonnegative_journal_line"),
            models.CheckConstraint(
                condition=(Q(debit__gt=0, credit=0) | Q(credit__gt=0, debit=0)),
                name="journal_line_one_side",
            ),
        ]

    def clean(self):
        if bool(self.debit) == bool(self.credit):
            raise ValidationError("Enter either a debit or a credit, but not both.")
        if self.owner and self.owner.kind != Contact.Kind.OWNER:
            raise ValidationError({"owner": "The selected contact is not an owner."})


def attachment_path(instance, filename):
    suffix = Path(filename).suffix.lower()
    return f"attachments/{instance.entry.date:%Y/%m}/{uuid4().hex}{suffix}"


class Attachment(TimeStampedModel):
    entry = models.ForeignKey(JournalEntry, on_delete=models.CASCADE, related_name="attachments")
    file = models.FileField(upload_to=attachment_path)
    original_name = models.CharField(max_length=255)
    content_type = models.CharField(max_length=120, blank=True)
    size = models.PositiveBigIntegerField(default=0)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)

    def __str__(self):
        return self.original_name


class BusinessDocument(TimeStampedModel):
    class Kind(models.TextChoices):
        INVOICE = "invoice", "Invoice"
        BILL = "bill", "Bill"

    class Status(models.TextChoices):
        OPEN = "open", "Open"
        PARTIAL = "partial", "Partially paid"
        PAID = "paid", "Paid"
        VOID = "void", "Void"

    kind = models.CharField(max_length=10, choices=Kind.choices, db_index=True)
    number = models.CharField(max_length=40)
    contact = models.ForeignKey(Contact, on_delete=models.PROTECT, related_name="documents")
    issue_date = models.DateField(default=date.today)
    due_date = models.DateField()
    description = models.CharField(max_length=240)
    amount = models.DecimalField(**MONEY)
    control_account = models.ForeignKey(Account, on_delete=models.PROTECT, related_name="controlled_documents")
    category_account = models.ForeignKey(Account, on_delete=models.PROTECT, related_name="categorized_documents")
    journal_entry = models.OneToOneField(JournalEntry, on_delete=models.PROTECT, related_name="business_document")
    status = models.CharField(max_length=10, choices=Status.choices, default=Status.OPEN)

    class Meta:
        ordering = ["-issue_date", "-number"]
        constraints = [models.UniqueConstraint(fields=["kind", "number"], name="unique_document_number_by_kind")]

    def __str__(self):
        return f"{self.get_kind_display()} {self.number}"

    @property
    def amount_paid(self):
        return self.payments.aggregate(total=models.Sum("amount"))["total"] or Decimal("0.00")

    @property
    def balance_due(self):
        return self.amount - self.amount_paid


class Payment(TimeStampedModel):
    document = models.ForeignKey(BusinessDocument, on_delete=models.PROTECT, related_name="payments")
    date = models.DateField(default=date.today)
    amount = models.DecimalField(**MONEY)
    cash_account = models.ForeignKey(Account, on_delete=models.PROTECT, related_name="document_payments")
    journal_entry = models.OneToOneField(JournalEntry, on_delete=models.PROTECT, related_name="payment")

    class Meta:
        ordering = ["-date", "-id"]


class OwnerActivity(TimeStampedModel):
    class Kind(models.TextChoices):
        CONTRIBUTION = "contribution", "Equity contribution"
        LOAN_IN = "loan_in", "Owner loan to business"
        LOAN_REPAYMENT = "loan_repayment", "Repayment to owner"
        DRAW = "draw", "Owner draw"

    owner = models.ForeignKey(Contact, on_delete=models.PROTECT, related_name="owner_activities")
    kind = models.CharField(max_length=20, choices=Kind.choices)
    amount = models.DecimalField(**MONEY)
    journal_entry = models.OneToOneField(JournalEntry, on_delete=models.PROTECT, related_name="owner_activity")

    class Meta:
        ordering = ["-journal_entry__date", "-id"]


class ApiToken(models.Model):
    """A bearer token that lets an AI assistant act as its user over MCP.

    Only a hash is stored. The token itself is shown once, when it is issued,
    and it carries exactly the role of the user who owns it.
    """

    PREFIX = "lb_"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="api_tokens")
    name = models.CharField(max_length=80)
    token_hash = models.CharField(max_length=64, unique=True)
    hint = models.CharField(max_length=12)
    created_at = models.DateTimeField(auto_now_add=True)
    last_used_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.name} ({self.user})"

    @staticmethod
    def digest(raw):
        return sha256(raw.encode()).hexdigest()

    @classmethod
    def issue(cls, *, user, name):
        raw = cls.PREFIX + token_urlsafe(32)
        token = cls.objects.create(user=user, name=name, token_hash=cls.digest(raw), hint=raw[-4:])
        return token, raw

    @classmethod
    def authenticate(cls, raw):
        if not raw or not raw.startswith(cls.PREFIX):
            return None
        token = cls.objects.select_related("user").filter(token_hash=cls.digest(raw)).first()
        if not token or not token.user.is_active:
            return None
        cls.objects.filter(pk=token.pk).update(last_used_at=timezone.now())
        return token.user


class McpSession(models.Model):
    """One MCP client connection, named by the Mcp-Session-Id header.

    Remembers which tool list the client last saw, so the server can tell it
    with notifications/tools/list_changed when the tools change, including
    after a deploy. Requests are still stateless: a client that sends no
    session id is served exactly as before and simply gets no notifications.
    """

    session_id = models.CharField(max_length=64, unique=True)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="mcp_sessions")
    listed_fingerprint = models.CharField(max_length=64, blank=True)
    notified_fingerprint = models.CharField(max_length=64, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    last_seen_at = models.DateTimeField(default=timezone.now, db_index=True)

    def __str__(self):
        return f"MCP session {self.session_id[:8]} ({self.user})"


class AuditEvent(models.Model):
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    action = models.CharField(max_length=30)
    object_type = models.CharField(max_length=60)
    object_id = models.CharField(max_length=60)
    before = models.JSONField(default=dict, blank=True)
    after = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"{self.action} {self.object_type} {self.object_id}"


class SystemUpdateState(models.Model):
    """Singleton cache of what the upstream repository currently offers."""

    last_checked_at = models.DateTimeField(null=True, blank=True)
    check_error = models.CharField(max_length=300, blank=True)
    latest_sha = models.CharField(max_length=40, blank=True)
    latest_committed_at = models.DateTimeField(null=True, blank=True)
    latest_message = models.CharField(max_length=300, blank=True)
    commits_behind = models.PositiveIntegerField(default=0)
    commit_log = models.JSONField(default=list, blank=True)
    image_available = models.BooleanField(default=False)
    dismissed_sha = models.CharField(max_length=40, blank=True)
    # Set when following releases: the release's version ("0.3.0"), which is
    # also the image tag to install, and where its notes are published.
    latest_version = models.CharField(max_length=40, blank=True)
    latest_release_url = models.URLField(max_length=300, blank=True)
    latest_release_notes = models.TextField(blank=True)

    class Meta:
        verbose_name = "system update state"

    def __str__(self):
        return f"update state (behind {self.commits_behind})"

    @classmethod
    def load(cls):
        state, _ = cls.objects.get_or_create(pk=1)
        return state

    def save(self, *args, **kwargs):
        self.pk = 1
        super().save(*args, **kwargs)


class SystemUpdateRun(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        RUNNING = "running", "Running"
        SUCCESS = "success", "Succeeded"
        FAILED = "failed", "Failed"

    ACTIVE_STATUSES = (Status.PENDING, Status.RUNNING)

    requested_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    requested_at = models.DateTimeField(default=timezone.now, db_index=True)
    from_sha = models.CharField(max_length=40, blank=True)
    to_sha = models.CharField(max_length=40)
    to_tag = models.CharField(max_length=60)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    step = models.CharField(max_length=40, blank=True)
    log = models.TextField(blank=True)
    backup_path = models.CharField(max_length=300, blank=True)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-requested_at"]

    def __str__(self):
        return f"update to {self.to_tag} ({self.status})"

    @property
    def is_active(self):
        return self.status in self.ACTIVE_STATUSES


PERCENT = {"max_digits": 7, "decimal_places": 4}


class InterestPeriodFields(TimeStampedModel):
    """The dated percentage shared by an owner's interest and an unissued (reserved) interest.

    Both ends are inclusive; an open end means the percentage holds until changed.
    """

    effective_start = models.DateField()
    effective_end = models.DateField(null=True, blank=True)
    percentage = models.DecimalField(**PERCENT)
    notes = models.TextField(blank=True)
    source_document = models.TextField(blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        abstract = True

    def covers(self, day):
        return self.effective_start <= day and (self.effective_end is None or day <= self.effective_end)


def interest_period_constraints(prefix):
    return [
        models.CheckConstraint(condition=Q(percentage__gte=0, percentage__lte=100), name=f"{prefix}_percentage_range"),
        models.CheckConstraint(condition=Q(effective_end__isnull=True) | Q(effective_end__gte=models.F("effective_start")), name=f"{prefix}_end_after_start"),
    ]


class OwnerInterestPeriod(InterestPeriodFields):
    owner_contact = models.ForeignKey(Contact, on_delete=models.PROTECT, related_name="interest_periods", limit_choices_to={"kind": Contact.Kind.OWNER})

    class Meta:
        ordering = ["owner_contact__name", "effective_start"]
        constraints = interest_period_constraints("owner_interest")

    def __str__(self):
        return f"{self.owner_contact} {self.percentage}% from {self.effective_start}"


class ReservedInterestPeriod(InterestPeriodFields):
    """An interest that is authorized but belongs to no owner, such as an option pool."""

    label = models.CharField(max_length=120)

    class Meta:
        ordering = ["label", "effective_start"]
        constraints = interest_period_constraints("reserved_interest")

    def __str__(self):
        return f"{self.label} {self.percentage}% from {self.effective_start}"


class PartnershipSettings(models.Model):
    """How partnership income is split among owners when ownership changes (IRC §706(d)).

    LiteBooks keeps the books of one business, so this is a singleton.
    """

    class Method(models.TextChoices):
        INTERIM_CLOSING = "interim_closing", "Interim closing of the books"
        PRORATION = "proration", "Proration"

    class Convention(models.TextChoices):
        CALENDAR_DAY = "calendar_day", "Calendar day"
        SEMI_MONTHLY = "semi_monthly", "Semi-monthly"
        MONTHLY = "monthly", "Monthly"

    class UnissuedPolicy(models.TextChoices):
        PRO_RATA_TO_ISSUED = "pro_rata_to_issued", "Pro rata to issued interests"

    class ChangeDay(models.TextChoices):
        OUTGOING = "outgoing", "Outgoing owners"
        INCOMING = "incoming", "Incoming owners"

    allocation_method = models.CharField(max_length=20, choices=Method.choices, default=Method.INTERIM_CLOSING)
    convention = models.CharField(max_length=20, choices=Convention.choices, default=Convention.CALENDAR_DAY)
    unissued_allocation_policy = models.CharField(max_length=30, choices=UnissuedPolicy.choices, default=UnissuedPolicy.PRO_RATA_TO_ISSUED)
    change_day_belongs_to = models.CharField(max_length=10, choices=ChangeDay.choices, default=ChangeDay.OUTGOING)
    written_statement = models.TextField(blank=True)
    written_statement_date = models.DateField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        verbose_name = "partnership settings"
        verbose_name_plural = "partnership settings"

    def __str__(self):
        return "partnership settings"

    @classmethod
    def load(cls):
        found, _ = cls.objects.get_or_create(pk=1)
        return found

    def save(self, *args, **kwargs):
        self.pk = 1
        super().save(*args, **kwargs)


class AccountSyncState(models.Model):
    """When a bank or card account's activity was last brought up to date.

    Set whenever an import completes, even one that adds no new rows, so "no
    new activity" can be told apart from "not synced".
    """

    account = models.OneToOneField(Account, on_delete=models.CASCADE, related_name="sync_state")
    last_synced_at = models.DateTimeField()

    def __str__(self):
        return f"{self.account} synced {self.last_synced_at:%Y-%m-%d %H:%M}"


class StatementBalance(models.Model):
    """An ending balance from a bank or card statement, entered to check the books against."""

    account = models.ForeignKey(Account, on_delete=models.CASCADE, related_name="statement_balances")
    statement_end_date = models.DateField()
    statement_ending_balance = models.DecimalField(max_digits=15, decimal_places=2)
    # Card statements only: when this statement's payment is due, and the
    # minimum the issuer requires. A due date here overrides the card's
    # recurring due day for that billing cycle.
    payment_due_date = models.DateField(null=True, blank=True)
    minimum_payment = models.DecimalField(max_digits=15, decimal_places=2, null=True, blank=True)
    entered_at = models.DateTimeField(auto_now_add=True)
    entered_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["-statement_end_date", "-entered_at", "-pk"]

    def __str__(self):
        return f"{self.account} statement {self.statement_end_date}"


# -- Payment reminders ---------------------------------------------------------
#
# Reminders that a credit card payment is coming due, sent to chat apps
# (Discord, Slack, ntfy, or any webhook) by the scheduler loop that runs beside
# the web server (manage.py send_reminders --loop).


class NotificationChannel(TimeStampedModel):
    """Somewhere reminders are posted. The URL is a secret: anyone holding a
    Discord or Slack webhook URL can post to that channel."""

    class Kind(models.TextChoices):
        DISCORD = "discord", "Discord"
        SLACK = "slack", "Slack"
        NTFY = "ntfy", "ntfy"
        WEBHOOK = "webhook", "Webhook (JSON)"

    name = models.CharField(max_length=80)
    kind = models.CharField(max_length=20, choices=Kind.choices)
    url = models.URLField(max_length=500)
    is_active = models.BooleanField(default=True)
    last_sent_at = models.DateTimeField(null=True, blank=True)
    last_error = models.TextField(blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["name", "pk"]

    def __str__(self):
        return f"{self.name} ({self.get_kind_display()})"


class CardReminder(TimeStampedModel):
    """When a credit card's payment is due and when to be reminded of it.

    due_day repeats monthly (clamped to the last day of short months). A
    statement entered with its own payment_due_date replaces the recurring
    date for that cycle, so either or both may be used.
    """

    account = models.OneToOneField(Account, on_delete=models.CASCADE, related_name="card_reminder")
    is_active = models.BooleanField(default=True)
    due_day = models.PositiveSmallIntegerField(null=True, blank=True)
    days_before = models.JSONField(default=list)
    remind_at = models.TimeField()
    channels = models.ManyToManyField(NotificationChannel, blank=True, related_name="card_reminders")
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    MAX_DAYS_BEFORE = 30

    def __str__(self):
        return f"reminder for {self.account}"


class ReminderDelivery(models.Model):
    """One reminder for one due date, offset, and channel. The unique
    constraint is what keeps a restarted or doubled scheduler from posting the
    same reminder twice."""

    class Status(models.TextChoices):
        SENT = "sent", "Sent"
        FAILED = "failed", "Failed"
        SKIPPED = "skipped", "Skipped"

    MAX_ATTEMPTS = 5

    reminder = models.ForeignKey(CardReminder, on_delete=models.CASCADE, related_name="deliveries")
    channel = models.ForeignKey(NotificationChannel, on_delete=models.CASCADE, related_name="deliveries")
    due_date = models.DateField()
    days_before = models.PositiveSmallIntegerField()
    status = models.CharField(max_length=10, choices=Status.choices)
    attempts = models.PositiveSmallIntegerField(default=0)
    message = models.TextField(blank=True)
    error = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at", "-pk"]
        constraints = [
            models.UniqueConstraint(fields=["reminder", "channel", "due_date", "days_before"], name="unique_reminder_delivery"),
        ]

    def __str__(self):
        return f"{self.reminder.account} due {self.due_date} -{self.days_before}d via {self.channel}: {self.status}"


class ReminderSchedulerState(models.Model):
    """When the scheduler loop last ran, so the UI can tell a stopped
    scheduler from a quiet one. A singleton."""

    last_run_at = models.DateTimeField(null=True, blank=True)
    last_error = models.TextField(blank=True)

    def __str__(self):
        return "reminder scheduler"

    @classmethod
    def load(cls):
        found, _ = cls.objects.get_or_create(pk=1)
        return found

    def save(self, *args, **kwargs):
        self.pk = 1
        super().save(*args, **kwargs)


# -- Statement import reminders ----------------------------------------------
#
# When a bank, cash, or credit card account's next statement is expected, so
# the dashboard can say it is due to be imported.


class ImportReminder(TimeStampedModel):
    """When an account's statement should be imported.

    An account without a row uses the defaults: on for bank and credit card
    accounts, off for cash, every DEFAULT_EVERY_DAYS days since the last
    import, with DEFAULT_GRACE_DAYS days before it counts as overdue.
    """

    class Schedule(models.TextChoices):
        MONTHLY = "monthly", "Monthly on a day of the month"
        EVERY_N_DAYS = "every_n_days", "Every N days since the last import"

    DEFAULT_EVERY_DAYS = 30
    DEFAULT_GRACE_DAYS = 3
    MAX_EVERY_DAYS = 365
    MAX_GRACE_DAYS = 60

    account = models.OneToOneField(Account, on_delete=models.CASCADE, related_name="import_reminder")
    reminder_enabled = models.BooleanField(default=True)
    schedule = models.CharField(max_length=20, choices=Schedule.choices, default=Schedule.EVERY_N_DAYS)
    day_of_month = models.PositiveSmallIntegerField(null=True, blank=True)
    every_days = models.PositiveSmallIntegerField(null=True, blank=True)
    grace_days = models.PositiveSmallIntegerField(default=DEFAULT_GRACE_DAYS)
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    def __str__(self):
        return f"import reminder for {self.account}"


# -- Founder-borne expenses ----------------------------------------------------
#
# Business expenses an owner paid personally and agreed to bear without
# reimbursement. They are a log kept beside the books, never part of them:
# nothing here references a journal entry, account, or period, and nothing
# posts to the ledger or appears in a company report.


def founder_receipt_path(instance, filename):
    suffix = Path(filename).suffix.lower()
    return f"attachments/founder/{instance.expense.date_paid:%Y/%m}/{uuid4().hex}{suffix}"


class FounderExpense(TimeStampedModel):
    class Source(models.TextChoices):
        MANUAL = "manual", "Manual"
        CSV_IMPORT = "csv_import", "CSV import"

    class Status(models.TextChoices):
        LOGGED = "logged", "Logged"
        WITHDRAWN = "withdrawn", "Withdrawn"

    owner_contact = models.ForeignKey(Contact, on_delete=models.PROTECT, related_name="founder_expenses", limit_choices_to={"kind": Contact.Kind.OWNER})
    date_paid = models.DateField()
    vendor = models.CharField(max_length=160)
    description = models.CharField(max_length=240)
    # The full charge. business_amount is the part that was for the business; null on rows
    # saved before it existed is read as the full amount.
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    business_amount = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    allocation_note = models.TextField(blank=True)
    business_purpose = models.TextField()
    property_stays_personal = models.BooleanField(default=False)
    # An expense account code, used as a label only. Not a foreign key: these never touch an account.
    category = models.CharField(max_length=20, blank=True)
    receipt_url = models.URLField(max_length=500, blank=True)
    logged_at = models.DateTimeField(auto_now_add=True)
    source = models.CharField(max_length=20, choices=Source.choices, default=Source.MANUAL)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.LOGGED)
    withdrawn_reason = models.TextField(blank=True)
    withdrawn_at = models.DateTimeField(null=True, blank=True)
    withdrawn_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        db_table = "founder_expenses"
        ordering = ["-date_paid", "-pk"]
        constraints = [
            models.CheckConstraint(condition=Q(amount__gt=0), name="founder_expense_amount_positive"),
            models.CheckConstraint(
                condition=Q(business_amount__isnull=True) | (Q(business_amount__gt=0) & Q(business_amount__lte=F("amount"))),
                name="founder_expense_business_within_amount",
            ),
        ]

    def __str__(self):
        return f"{self.owner_contact} {self.date_paid} {self.vendor} {self.amount}"


class FounderExpenseReceipt(models.Model):
    expense = models.ForeignKey(FounderExpense, on_delete=models.CASCADE, related_name="receipts")
    file = models.FileField(upload_to=founder_receipt_path)
    original_name = models.CharField(max_length=255)
    content_type = models.CharField(max_length=120, blank=True)
    size = models.PositiveBigIntegerField(default=0)
    sha256 = models.CharField(max_length=64, blank=True)
    uploaded_at = models.DateTimeField(auto_now_add=True)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        ordering = ["uploaded_at", "pk"]

    def __str__(self):
        return self.original_name


class FounderExpenseSettings(models.Model):
    """The special logging window (payments in [start, end] must be logged by deadline) and the standard deadline."""

    special_window_start = models.DateField(null=True, blank=True)
    special_window_end = models.DateField(null=True, blank=True)
    special_window_deadline = models.DateField(null=True, blank=True)
    # Payments outside the special window must be logged within this many days.
    standard_deadline_days = models.PositiveSmallIntegerField(default=30)
    updated_at = models.DateTimeField(auto_now=True)
    updated_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")

    class Meta:
        verbose_name = "founder expense settings"
        verbose_name_plural = "founder expense settings"

    def __str__(self):
        return "founder expense settings"

    @classmethod
    def load(cls):
        found, _ = cls.objects.get_or_create(pk=1)
        return found

    def save(self, *args, **kwargs):
        self.pk = 1
        super().save(*args, **kwargs)
