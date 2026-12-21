"""Owner contributions, draws, and loans booked from bank statements, and linked to them."""

from datetime import date, timedelta
from decimal import Decimal

from django.db import transaction
from django.urls import reverse
from django.utils import timezone

from ledger.models import Account, AccountingPeriod, ApiToken, AuditEvent, Contact, JournalEntry, OwnerActivity, OwnerInterestPeriod, TransactionImportRef, UserProfile
from ledger.services import create_entry, create_owner_activity
from ledger.transfers import match_window_days

from .test_mcp import make_user
from .test_transfers import TransferTestCase


D = date.fromisoformat


class OwnerImportTestCase(TransferTestCase):
    @classmethod
    def setUpTestData(cls):
        super().setUpTestData()
        cls.owner_a = Contact.objects.create(name="Sample Owner A", kind=Contact.Kind.OWNER)
        cls.owner_b = Contact.objects.create(name="Sample Owner B", kind=Contact.Kind.OWNER)
        cls.contrib_a = Account.objects.create(code="3010", name="Owner A Contributions", type=Account.Type.EQUITY, subtype=Account.Subtype.OWNER_CONTRIBUTION)
        cls.contrib_b = Account.objects.create(code="3020", name="Owner B Contributions", type=Account.Type.EQUITY, subtype=Account.Subtype.OWNER_CONTRIBUTION)
        cls.draws = Account.objects.create(code="3110", name="Owner Draws", type=Account.Type.EQUITY, subtype=Account.Subtype.OWNER_DRAW)
        cls.loans = Account.objects.create(code="2510", name="Owner Loans", type=Account.Type.LIABILITY, subtype=Account.Subtype.OWNER_LOAN_PAYABLE)

    def owner_row(self, amount="250.00", day="2026-03-10", owner=None, kind="contribution", category=None, description="ONLINE TRANSFER FROM SAMPLE OWNER", **extra):
        row = {"date": day, "description": description, "amount": amount, "category_account_id": (category or self.contrib_a).pk, **extra}
        if owner is not False:
            row["owner_id"] = (owner or self.owner_a).pk
            row["owner_activity_kind"] = kind
        return row

    def record(self, owner, kind, amount, day, offset=None, cash=None):
        offset = offset or {"contribution": self.contrib_a, "draw": self.draws, "loan_in": self.loans, "loan_repayment": self.loans}[kind]
        return create_owner_activity(owner=owner, kind=kind, activity_date=D(day), amount=Decimal(amount), cash_account=cash or self.checking, offset_account=offset, user=self.user)

    def balances(self, owner):
        rows = self.call("owner_balances")["structuredContent"]["owners"]
        return next((row for row in rows if row["owner"]["id"] == owner.pk), {"contributions": "0.00", "draws": "0.00", "owed": "0.00"})

    def error_of(self, account, row):
        result = self.import_rows(account, [row])["rows"][0]
        self.assertEqual(result["status"], "error", result)
        return result["error"]


class OwnerRowImportTests(OwnerImportTestCase):
    def test_acceptance_a_contribution_row_posts_one_tagged_activity_with_its_ref(self):
        result = self.import_rows(self.checking, [self.owner_row()], dry_run=False)
        row = result["rows"][0]
        self.assertEqual(row["status"], "posted", row)
        self.assertEqual((row["owner"]["id"], row["owner_activity_kind"]), (self.owner_a.pk, "contribution"))
        self.assertEqual(OwnerActivity.objects.count(), 1)
        self.assertEqual(JournalEntry.objects.count(), 1)
        activity = OwnerActivity.objects.get()
        self.assertEqual((activity.pk, activity.journal_entry_id), (row["owner_activity_id"], row["entry"]["id"]))
        self.assertEqual((activity.owner, activity.kind, activity.amount), (self.owner_a, "contribution", Decimal("250.00")))
        entry = activity.journal_entry
        self.assertEqual(entry.source, JournalEntry.Source.OWNER)
        self.assertEqual(entry.import_ref, row["import_ref"])
        self.assertEqual(TransactionImportRef.objects.get(entry=entry).account, self.checking)
        self.assertTrue(all(line.owner_id == self.owner_a.pk for line in entry.lines.all()))
        self.assertEqual(self.balances(self.owner_a)["contributions"], "250.00")

    def test_acceptance_importing_the_same_row_again_is_already_imported(self):
        self.import_rows(self.checking, [self.owner_row()], dry_run=False)
        again = self.import_rows(self.checking, [self.owner_row()], dry_run=False)
        self.assertEqual(again["rows"][0]["status"], "already_imported")
        self.assertEqual(again["counts"]["posted"], 0)
        self.assertEqual(OwnerActivity.objects.count(), 1)
        self.assertEqual(self.balances(self.owner_a)["contributions"], "250.00")

    def test_each_kind_posts_through_import(self):
        rows = [
            self.owner_row("500.00", kind="loan_in", category=self.loans, description="LOAN FROM SAMPLE OWNER"),
            self.owner_row("1000.00", description="CAPITAL FROM SAMPLE OWNER"),
            self.owner_row("-200.00", kind="draw", category=self.draws, description="SAMPLE OWNER DRAW"),
            self.owner_row("-300.00", kind="loan_repayment", category=self.loans, description="REPAY SAMPLE OWNER LOAN"),
        ]
        result = self.import_rows(self.checking, rows, dry_run=False)
        self.assertEqual([row["status"] for row in result["rows"]], ["posted"] * 4, result)
        self.assertEqual(sorted(OwnerActivity.objects.values_list("kind", flat=True)), ["contribution", "draw", "loan_in", "loan_repayment"])
        self.assertEqual(self.balances(self.owner_a), {**self.balances(self.owner_a), "contributions": "1000.00", "draws": "200.00", "owed": "200.00"})

    def test_each_kind_still_posts_outside_import(self):
        for kind, amount in (("loan_in", "500.00"), ("contribution", "1000.00"), ("draw", "200.00"), ("loan_repayment", "300.00")):
            self.record(self.owner_a, kind, amount, "2026-03-01")
        self.assertEqual(OwnerActivity.objects.count(), 4)
        self.assertFalse(TransactionImportRef.objects.exists())
        self.assertEqual(self.balances(self.owner_a)["owed"], "200.00")

    def test_a_loan_repayment_above_what_is_owed_is_refused(self):
        self.record(self.owner_a, "loan_in", "100.00", "2026-03-01")
        error = self.error_of(self.checking, self.owner_row("-150.00", kind="loan_repayment", category=self.loans))
        self.assertIn("owes this owner 100.00", error)

    def test_repayments_in_one_batch_count_against_each_other(self):
        self.record(self.owner_a, "loan_in", "100.00", "2026-03-01")
        rows = [self.owner_row("-60.00", kind="loan_repayment", category=self.loans, description="REPAY ONE"), self.owner_row("-60.00", kind="loan_repayment", category=self.loans, description="REPAY TWO")]
        result = self.import_rows(self.checking, rows)
        self.assertEqual([row["status"] for row in result["rows"]], ["ready", "error"])

    def test_acceptance_owner_fields_that_do_not_fit_the_category_are_refused_in_dry_run(self):
        error = self.error_of(self.checking, self.owner_row("-50.00", kind="draw", category=self.contrib_a))
        self.assertIn("owner_activity_kind draw posts against an owner draw account", error)
        self.assertIn("owner contribution", error)
        self.assertFalse(JournalEntry.objects.exists())

    def test_the_amount_sign_must_match_the_kind(self):
        self.assertIn("money in (a positive amount)", self.error_of(self.checking, self.owner_row("-250.00")))
        self.assertIn("money out (a negative amount)", self.error_of(self.checking, self.owner_row("200.00", kind="draw", category=self.draws)))

    def test_owner_and_kind_go_together_and_must_be_valid(self):
        row = self.owner_row()
        del row["owner_activity_kind"]
        self.assertIn("must be given together", self.error_of(self.checking, row))
        self.assertIn("owner_activity_kind must be one of", self.error_of(self.checking, self.owner_row(kind="gift")))
        customer = Contact.objects.create(name="Sample Customer", kind=Contact.Kind.CUSTOMER)
        self.assertIn("who is not an owner", self.error_of(self.checking, self.owner_row(owner=customer)))
        self.assertIn("is not a contact", self.error_of(self.checking, {**self.owner_row(), "owner_id": 999999}))

    def test_an_inactive_owner_is_refused(self):
        Contact.objects.filter(pk=self.owner_b.pk).update(is_active=False)
        self.assertIn("inactive owner", self.error_of(self.checking, self.owner_row(owner=self.owner_b, category=self.contrib_b)))

    def test_card_statements_cannot_carry_owner_rows(self):
        self.assertIn("not one", self.error_of(self.sample_card, self.owner_row("-25.00", kind="draw", category=self.draws)))

    def test_a_different_contact_id_is_refused(self):
        self.assertIn("contact_id must be left out or equal owner_id", self.error_of(self.checking, self.owner_row(contact_id=self.owner_b.pk)))

    def test_dry_run_never_writes(self):
        self.record(self.owner_b, "contribution", "100.00", "2026-03-10", offset=self.contrib_b)
        before = (JournalEntry.objects.count(), OwnerActivity.objects.count(), TransactionImportRef.objects.count(), AuditEvent.objects.count())
        result = self.import_rows(self.checking, [self.owner_row(), self.owner_row("100.00", day="2026-03-11", owner=False, category=self.contrib_b, description="DEPOSIT")])
        self.assertEqual([row["status"] for row in result["rows"]], ["ready", "matched_owner_activity"])
        self.assertEqual((JournalEntry.objects.count(), OwnerActivity.objects.count(), TransactionImportRef.objects.count(), AuditEvent.objects.count()), before)

    def test_closed_months_refuse_new_owner_rows(self):
        AccountingPeriod.objects.create(year=2026, month=3, closed_at=timezone.now())
        self.assertIn("March 2026 is closed", self.error_of(self.checking, self.owner_row()))

    def test_referenced_and_fingerprinted_rows_both_dedupe(self):
        rows = [self.owner_row(reference="BANK-0001"), self.owner_row("75.00", description="SECOND DEPOSIT")]
        first = self.import_rows(self.checking, rows, dry_run=False)["rows"]
        self.assertEqual(first[0]["import_ref"], f"{self.checking.pk}:r:BANK-0001")
        self.assertIn(":h:", first[1]["import_ref"])
        again = self.import_rows(self.checking, rows, dry_run=False)["rows"]
        self.assertEqual([row["status"] for row in again], ["already_imported", "already_imported"])
        self.assertEqual(OwnerActivity.objects.count(), 2)


class OwnerMatchTests(OwnerImportTestCase):
    def setUp(self):
        super().setUp()
        self.existing = self.record(self.owner_b, "contribution", "100.00", "2026-03-10", offset=self.contrib_b)

    def deposit(self, day="2026-03-11", amount="100.00", **extra):
        return {"date": day, "description": "DEPOSIT SAMPLE OWNER B", "amount": amount, "category_account_id": self.contrib_b.pk, **extra}

    def test_acceptance_an_unlinked_contribution_is_matched_and_linked_not_posted(self):
        preview = self.row_status(self.checking, self.deposit())
        self.assertEqual(preview["status"], "matched_owner_activity")
        self.assertEqual(preview["matched_transaction_id"], self.existing.journal_entry_id)
        self.assertEqual(preview["owner_activity"]["owner_activity_id"], self.existing.pk)
        result = self.import_rows(self.checking, [self.deposit()], dry_run=False)
        self.assertEqual(result["rows"][0]["status"], "matched_owner_activity")
        self.assertEqual((result["counts"]["posted"], result["counts"]["matched_owner_activity"]), (0, 1))
        self.assertIn("Linked 1 row(s) to owner activity", result["outcome"])
        self.assertEqual((JournalEntry.objects.count(), OwnerActivity.objects.count()), (1, 1))
        link = TransactionImportRef.objects.get(entry=self.existing.journal_entry)
        self.assertEqual((link.account, link.import_ref), (self.checking, result["rows"][0]["import_ref"]))
        self.assertEqual(self.balances(self.owner_b)["contributions"], "100.00")
        self.assertTrue(AuditEvent.objects.filter(action="linked_import_ref", object_type="ledger.OwnerActivity", object_id=str(self.existing.pk)).exists())
        self.assertEqual(self.row_status(self.checking, self.deposit())["status"], "already_imported")

    def test_rows_with_matching_owner_fields_also_match(self):
        row = self.deposit(owner_id=self.owner_b.pk, owner_activity_kind="contribution")
        self.assertEqual(self.row_status(self.checking, row)["status"], "matched_owner_activity")

    def test_owner_fields_for_another_owner_do_not_match(self):
        row = self.deposit(owner_id=self.owner_a.pk, owner_activity_kind="contribution", category_account_id=self.contrib_a.pk)
        self.assertEqual(self.row_status(self.checking, row)["status"], "ready")

    def test_window_edges(self):
        window = match_window_days()
        recorded = D("2026-03-10")
        for offset, expected in ((window, "matched_owner_activity"), (-window, "matched_owner_activity"), (window + 1, "ready"), (-window - 1, "ready")):
            with self.subTest(offset=offset):
                self.assertEqual(self.row_status(self.checking, self.deposit(day=(recorded + timedelta(days=offset)).isoformat()))["status"], expected)

    def test_a_cent_off_does_not_match(self):
        self.assertEqual(self.row_status(self.checking, self.deposit(amount="100.01"))["status"], "ready")
        self.assertEqual(self.row_status(self.checking, self.deposit(amount="99.99"))["status"], "ready")

    def test_direction_must_match(self):
        self.assertNotEqual(self.row_status(self.checking, self.deposit(amount="-100.00"))["status"], "matched_owner_activity")

    def test_another_cash_account_does_not_match(self):
        self.assertEqual(self.row_status(self.cash, self.deposit())["status"], "ready")

    def test_already_linked_entries_are_not_matched_again(self):
        self.import_rows(self.checking, [self.deposit()], dry_run=False)
        other = self.deposit(description="ANOTHER DEPOSIT SAMPLE OWNER B")
        self.assertEqual(self.row_status(self.checking, other)["status"], "ready")

    def test_closed_months_are_not_matched(self):
        AccountingPeriod.objects.create(year=2026, month=3, closed_at=timezone.now())
        self.assertEqual(self.row_status(self.checking, self.deposit())["status"], "error")

    def test_deleted_activity_is_not_matched(self):
        JournalEntry.objects.filter(pk=self.existing.journal_entry_id).update(status=JournalEntry.Status.DELETED)
        self.assertEqual(self.row_status(self.checking, self.deposit())["status"], "ready")

    def test_one_activity_is_claimed_by_only_one_row_per_batch(self):
        rows = [self.deposit(), self.deposit(description="DEPOSIT AGAIN")]
        self.assertEqual([row["status"] for row in self.import_rows(self.checking, rows)["rows"]], ["matched_owner_activity", "ready"])

    def test_force_new_posts_instead_of_matching(self):
        result = self.import_rows(self.checking, [self.deposit(force_new=True)], dry_run=False)
        self.assertEqual(result["rows"][0]["status"], "posted")


class AmbiguousOwnerMatchTests(OwnerImportTestCase):
    def setUp(self):
        super().setUp()
        self.first = self.record(self.owner_a, "contribution", "20.00", "2026-03-10")
        self.second = self.record(self.owner_a, "contribution", "20.00", "2026-03-10")

    def row(self, **extra):
        return {"date": "2026-03-10", "description": "DEPOSIT", "amount": "20.00", "category_account_id": self.contrib_a.pk, **extra}

    def test_acceptance_two_candidates_are_ambiguous_and_match_transaction_id_resolves(self):
        preview = self.row_status(self.checking, self.row())
        self.assertEqual(preview["status"], "ambiguous_owner_activity")
        self.assertEqual(preview["candidate_transaction_ids"], [self.first.journal_entry_id, self.second.journal_entry_id])
        self.assertEqual([item["owner_activity_id"] for item in preview["candidates"]], [self.first.pk, self.second.pk])
        posted = self.import_rows(self.checking, [self.row()], dry_run=False)
        self.assertEqual(posted["counts"]["ambiguous_owner_activity"], 1)
        self.assertFalse(TransactionImportRef.objects.exists())

        result = self.import_rows(self.checking, [self.row(match_transaction_id=self.second.journal_entry_id)], dry_run=False)["rows"][0]
        self.assertEqual((result["status"], result["matched_transaction_id"]), ("matched_owner_activity", self.second.journal_entry_id))
        self.assertTrue(TransactionImportRef.objects.filter(entry=self.second.journal_entry, account=self.checking).exists())
        self.assertEqual(JournalEntry.objects.count(), 2)

    def test_two_identical_rows_take_one_candidate_each(self):
        result = self.import_rows(self.checking, [self.row(), self.row()])["rows"]
        self.assertEqual([row["status"] for row in result], ["ambiguous_owner_activity", "ambiguous_owner_activity"])
        chosen = self.import_rows(self.checking, [self.row(match_transaction_id=self.first.journal_entry_id), self.row(match_transaction_id=self.second.journal_entry_id)], dry_run=False)
        self.assertEqual(chosen["counts"]["matched_owner_activity"], 2)

    def test_force_new_resolves_by_posting(self):
        self.assertEqual(self.row_status(self.checking, self.row(force_new=True))["status"], "ready")

    def test_an_unsuitable_chosen_transaction_is_an_error(self):
        other = self.record(self.owner_b, "contribution", "20.00", "2026-03-10", offset=self.contrib_b)
        error = self.error_of(self.checking, self.row(match_transaction_id=other.journal_entry_id))
        self.assertIn("posts to", error)
        plain = create_entry(entry_date=D("2026-03-10"), description="Deposit", user=self.user, lines=[
            {"account": self.checking, "debit": Decimal("20.00"), "credit": 0, "owner": None},
            {"account": self.contrib_a, "debit": 0, "credit": Decimal("20.00"), "owner": None},
        ])
        error = self.error_of(self.checking, self.row(match_transaction_id=plain.pk, owner_id=self.owner_a.pk, owner_activity_kind="contribution"))
        self.assertIn("is not an owner activity", error)


class PossibleOwnerActivityWarningTests(OwnerImportTestCase):
    def test_a_lookalike_row_without_owner_fields_is_warned(self):
        activity = self.record(self.owner_a, "draw", "40.00", "2026-03-10")
        result = self.row_status(self.checking, {"date": "2026-03-11", "description": "WITHDRAWAL", "amount": "-40.00", "category_account_id": self.meals.pk})
        self.assertEqual(result["status"], "ready")
        self.assertEqual(len(result["warnings"]), 1)
        self.assertTrue(result["warnings"][0].startswith(f"possible_owner_activity: matches owner activity #{activity.pk}"))

    def test_no_warning_without_a_close_unlinked_entry(self):
        self.record(self.owner_a, "draw", "40.00", "2026-01-10")
        result = self.row_status(self.checking, {"date": "2026-03-11", "description": "WITHDRAWAL", "amount": "-40.00", "category_account_id": self.meals.pk})
        self.assertNotIn("warnings", result)

    def test_imports_without_owner_money_report_exactly_as_before(self):
        result = self.import_rows(self.checking, [{"date": "2026-03-11", "description": "LUNCH", "amount": "-12.00", "category_account_id": self.meals.pk}], dry_run=False)
        self.assertEqual(result["counts"], {"posted": 1, "possible_duplicate": 0, "matched_transfer": 0, "ambiguous_transfer": 0})
        self.assertEqual(set(result["rows"][0]), {"row", "import_ref", "status", "category", "entry"})


class TransferRegressionTests(OwnerImportTestCase):
    def test_transfers_still_match_beside_owner_activity(self):
        self.record(self.owner_a, "contribution", "150.00", "2026-03-04")
        payment = self.import_card_payment()
        result = self.import_rows(self.checking, [self.checking_row()], dry_run=False)["rows"][0]
        self.assertEqual((result["status"], result["matched_transaction_id"]), ("matched_transfer", payment.pk))
        self.assertNotIn("warnings", result)


class UnlinkedOwnerActivityTests(OwnerImportTestCase):
    def test_acceptance_listed_until_linked(self):
        activity = self.record(self.owner_b, "contribution", "100.00", "2026-03-10", offset=self.contrib_b)
        listed = self.call("list_unlinked_owner_activity", start="2026-03-01", end="2026-03-31")["structuredContent"]["activities"]
        self.assertEqual(len(listed), 1)
        item = listed[0]
        self.assertEqual((item["id"], item["owner"]["id"], item["kind"], item["amount"], item["statement_amount"], item["cash_account"]["id"]), (activity.pk, self.owner_b.pk, "contribution", "100.00", "100.00", self.checking.pk))
        self.import_rows(self.checking, [{"date": "2026-03-10", "description": "DEPOSIT", "amount": "100.00", "category_account_id": self.contrib_b.pk}], dry_run=False)
        self.assertEqual(self.call("list_unlinked_owner_activity", start="2026-03-01", end="2026-03-31")["structuredContent"]["activities"], [])

    def test_draws_show_a_negative_statement_amount_and_filters_apply(self):
        self.record(self.owner_a, "draw", "30.00", "2026-03-05")
        self.record(self.owner_b, "contribution", "10.00", "2026-03-06", offset=self.contrib_b, cash=self.cash)
        listed = self.call("list_unlinked_owner_activity", start="2026-03-01", end="2026-03-31", owner_id=self.owner_a.pk)["structuredContent"]["activities"]
        self.assertEqual([(item["kind"], item["statement_amount"]) for item in listed], [("draw", "-30.00")])
        by_account = self.call("list_unlinked_owner_activity", start="2026-03-01", end="2026-03-31", account_id=self.cash.pk)["structuredContent"]["activities"]
        self.assertEqual([item["owner"]["id"] for item in by_account], [self.owner_b.pk])
        self.assertEqual(self.call("list_unlinked_owner_activity", start="2026-04-01", end="2026-04-30")["structuredContent"]["activities"], [])

    def test_is_read_only_and_open_to_viewers(self):
        _, viewer = ApiToken.issue(user=make_user("viewer", UserProfile.Role.VIEWER), name="read only")
        names = self.tool_names(viewer)
        self.assertIn("list_unlinked_owner_activity", names)
        self.assertNotIn("link_owner_activity_to_statement", names)


class LinkOwnerActivityTests(OwnerImportTestCase):
    def setUp(self):
        super().setUp()
        self.activity = self.record(self.owner_b, "contribution", "100.00", "2026-03-10", offset=self.contrib_b)

    def link(self, **overrides):
        args = {"owner_activity_id": self.activity.pk, "statement_account_id": self.checking.pk, "date": "2026-03-11", "description": "DEPOSIT SAMPLE OWNER B", "amount": "100.00", **overrides}
        return self.call("link_owner_activity_to_statement", **args)

    def test_dry_run_by_default_then_links_and_the_import_skips_the_row(self):
        preview = self.link()
        self.assertFalse(preview["isError"], preview)
        self.assertEqual(preview["structuredContent"]["status"], "ready")
        self.assertFalse(TransactionImportRef.objects.exists())
        done = self.link(dry_run=False)["structuredContent"]
        self.assertEqual(done["status"], "linked")
        self.assertEqual(done["import_ref"], preview["structuredContent"]["import_ref"])
        self.assertEqual(done["activity"]["statement_links"], [{"account_id": self.checking.pk, "import_ref": done["import_ref"]}])
        self.assertEqual(JournalEntry.objects.count(), 1)
        row = {"date": "2026-03-11", "description": "deposit  sample owner b", "amount": "100.00", "category_account_id": self.contrib_b.pk}
        result = self.import_rows(self.checking, [row], dry_run=False)["rows"][0]
        self.assertEqual((result["status"], result["import_ref"]), ("already_imported", done["import_ref"]))

    def test_a_bank_reference_is_used_when_given(self):
        done = self.link(reference="BANK-77", dry_run=False)["structuredContent"]
        self.assertEqual(done["import_ref"], f"{self.checking.pk}:r:BANK-77")

    def test_refusals(self):
        self.assertIn("not the row's 99.00", self.link(amount="99.00")["content"][0]["text"])
        self.assertIn("not the row's -100.00", self.link(amount="-100.00")["content"][0]["text"])
        self.assertIn("not 1020 - Sample Petty Cash", self.link(statement_account_id=self.cash.pk)["content"][0]["text"])
        self.assertIn("not a bank or cash account", self.link(statement_account_id=self.sample_card.pk)["content"][0]["text"])
        self.link(dry_run=False)
        self.assertIn("already linked", self.link(description="SOMETHING ELSE")["content"][0]["text"])

    def test_closed_month_is_refused(self):
        AccountingPeriod.objects.create(year=2026, month=3, closed_at=timezone.now())
        self.assertIn("which is closed", self.link()["content"][0]["text"])

    def test_a_row_already_booked_elsewhere_is_refused(self):
        self.import_rows(self.checking, [{"date": "2026-03-11", "description": "DEPOSIT SAMPLE OWNER B", "amount": "100.00", "category_account_id": self.meals.pk, "force_new": True}], dry_run=False)
        self.assertIn("already booked by transaction", self.link()["content"][0]["text"])
        self.assertFalse(self.link(occurrence=1)["isError"])

    def test_a_date_far_from_the_activity_is_only_a_warning(self):
        result = self.link(date="2026-04-30")["structuredContent"]
        self.assertEqual(len(result["warnings"]), 1)
        self.assertIn("outside the", result["warnings"][0])


class ReportParityTests(OwnerImportTestCase):
    """Reports must not care whether owner activity came from an import or was entered by hand."""

    def reports(self, through_import):
        with transaction.atomic():
            OwnerInterestPeriod.objects.create(owner_contact=self.owner_a, effective_start=D("2026-01-01"), percentage=Decimal("60"))
            OwnerInterestPeriod.objects.create(owner_contact=self.owner_b, effective_start=D("2026-01-01"), percentage=Decimal("40"))
            create_entry(entry_date=D("2026-03-15"), description="Sample sale", user=self.user, lines=[
                {"account": self.checking, "debit": Decimal("900.00"), "credit": 0, "owner": None},
                {"account": self.sales, "debit": 0, "credit": Decimal("900.00"), "owner": None},
            ])
            activity = [
                (self.owner_a, "contribution", "250.00", self.contrib_a), (self.owner_b, "contribution", "100.00", self.contrib_b),
                (self.owner_a, "loan_in", "80.00", self.loans), (self.owner_a, "loan_repayment", "30.00", self.loans), (self.owner_b, "draw", "40.00", self.draws),
            ]
            for index, (owner, kind, amount, offset) in enumerate(activity):
                if through_import:
                    signed = amount if kind in ("contribution", "loan_in") else f"-{amount}"
                    result = self.import_rows(self.checking, [self.owner_row(signed, owner=owner, kind=kind, category=offset, description=f"ROW {index}")], dry_run=False)
                    self.assertEqual(result["rows"][0]["status"], "posted", result)
                else:
                    self.record(owner, kind, amount, "2026-03-10", offset=offset)
            found = {
                "owner_balances": self.call("owner_balances")["structuredContent"],
                "capital": self.call("capital_account_rollforward", start="2026-01-01", end="2026-12-31")["structuredContent"],
                "allocation": self.call("partner_allocation_report", start="2026-01-01", end="2026-12-31")["structuredContent"],
            }
            transaction.set_rollback(True)
        return found

    def test_owner_balances_capital_and_allocation_match(self):
        imported, recorded = self.reports(True), self.reports(False)
        self.assertEqual(imported, recorded)
        owners = {row["owner"]["id"]: row for row in imported["owner_balances"]["owners"]}
        self.assertEqual(owners[self.owner_a.pk]["contributions"], "250.00")


class OwnersPageTests(OwnerImportTestCase):
    def setUp(self):
        super().setUp()
        self.client.force_login(self.user)
        self.activity = self.record(self.owner_a, "draw", "45.00", "2026-03-10")

    def test_activity_shows_whether_it_is_linked_and_can_be_linked_by_hand(self):
        row = self.client.get(reverse("api-owners")).json()["activities"][0]
        self.assertEqual((row["linked_to_statement"], row["statement_amount"], row["cash_account"]["id"]), (False, "-45.00", self.checking.pk))
        url = reverse("api-owner-activity-link", args=[self.activity.pk])
        bad = self.client.post(url, {"statement_account_id": self.checking.pk, "date": "2026-03-10", "description": "ATM", "amount": "45.00"}, content_type="application/json")
        self.assertEqual(bad.status_code, 400)
        self.assertIn("not the row's 45.00", bad.json()["fields"]["__all__"][0])
        good = self.client.post(url, {"statement_account_id": self.checking.pk, "date": "2026-03-10", "description": "ATM", "amount": "-45.00"}, content_type="application/json")
        self.assertEqual(good.status_code, 200, good.content)
        self.assertTrue(self.client.get(reverse("api-owners")).json()["activities"][0]["linked_to_statement"])
        detail = self.client.get(reverse("api-owner-activity", args=[self.activity.pk])).json()["activity"]
        self.assertEqual(len(detail["statement_links"]), 1)

    def test_viewers_cannot_link(self):
        self.client.force_login(make_user("viewer", UserProfile.Role.VIEWER))
        response = self.client.post(reverse("api-owner-activity-link", args=[self.activity.pk]), {"statement_account_id": self.checking.pk, "date": "2026-03-10", "description": "ATM", "amount": "-45.00"}, content_type="application/json")
        self.assertEqual(response.status_code, 403)
        self.assertFalse(TransactionImportRef.objects.exists())

