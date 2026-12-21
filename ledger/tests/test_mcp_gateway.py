"""The permanent gateway tools, access levels, and tools/list_changed notifications.

All data here is made up.
"""

import json

from django.core.exceptions import ImproperlyConfigured
from django.urls import reverse
from django.utils import timezone

from ledger import mcp
from ledger.checks import mcp_tool_registry
from ledger.models import Account, AccountingPeriod, ApiToken, AuditEvent, Contact, JournalEntry, McpSession, OwnerActivity, UserProfile
from ledger.tests.test_mcp import McpTestCase, make_user


def echo(user, args):
    return {"echo": args.get("text"), "user": user.username}


def sample_tool(name="sample_echo", access=mcp.READ, properties=None, required=("text",), minimum_role=UserProfile.Role.VIEWER):
    properties = properties if properties is not None else {"text": {"type": "string"}}
    schema = {"type": "object", "properties": properties, "required": list(required), "additionalProperties": False}
    return mcp.Tool(name, "Echo text back. Test only.", schema, echo, minimum_role, access)


class GatewayTestCase(McpTestCase):
    def register(self, item):
        mcp.register_tool(item)
        self.addCleanup(mcp.unregister_tool, item.name)
        return item

    def gateway(self, gateway_name, tool_name, arguments=None, secret=None):
        params = {"tool": tool_name}
        if arguments is not None:
            params["arguments"] = arguments
        return self.call(gateway_name, secret=secret, **params)

    def read(self, tool_name, arguments=None, secret=None):
        return self.gateway("litebooks_call_read", tool_name, arguments, secret)

    def write(self, tool_name, arguments=None, secret=None):
        return self.gateway("litebooks_call_write", tool_name, arguments, secret)

    def error(self, result):
        self.assertTrue(result["isError"], result)
        return result["structuredContent"]["error"]

    def rows(self):
        return [
            {"date": "2026-04-02", "description": "GITHUB INC", "amount": "-21.00", "category_account_id": self.software.pk},
            {"date": "2026-04-03", "description": "Client payment", "amount": "1500.00", "category_account_id": self.sales.pk},
        ]

    def snapshot(self):
        return (JournalEntry.objects.count(), OwnerActivity.objects.count(), AuditEvent.objects.count())


class DescribeTests(GatewayTestCase):
    def test_lists_every_available_tool_with_schema_access_and_build(self):
        result = self.call("litebooks_describe")
        self.assertFalse(result["isError"], result)
        payload = result["structuredContent"]
        self.assertIn("app_version", payload)
        self.assertIn("git_commit", payload)
        tools = {item["name"]: item for item in payload["tools"]}
        self.assertEqual(set(tools), self.tool_names())
        self.assertEqual(tools["import_transactions"]["access"], "write")
        self.assertEqual(tools["list_accounts"]["access"], "read")
        self.assertEqual(tools["import_transactions"]["input_schema"], mcp.TOOLS["import_transactions"].input_schema)
        self.assertIn("output_schema", tools["list_accounts"])

    def test_one_tool_by_name_and_without_schemas(self):
        payload = self.call("litebooks_describe", name="search_transactions", include_schemas=False)["structuredContent"]
        self.assertEqual([item["name"] for item in payload["tools"]], ["search_transactions"])
        self.assertNotIn("input_schema", payload["tools"][0])

    def test_an_unknown_name_is_a_clear_error_with_close_matches(self):
        error = self.error(self.call("litebooks_describe", name="list_acounts"))
        self.assertEqual(error["code"], "not_found")
        self.assertIn("list_accounts", error["close_matches"])
        self.assertIn("list_accounts", error["message"])

    def test_viewers_see_only_what_they_may_call(self):
        _, viewer = ApiToken.issue(user=make_user("viewer", UserProfile.Role.VIEWER), name="read only")
        tools = {item["name"] for item in self.call("litebooks_describe", secret=viewer)["structuredContent"]["tools"]}
        self.assertIn("litebooks_call_read", tools)
        self.assertNotIn("import_transactions", tools)
        self.assertNotIn("litebooks_call_write", tools)
        self.assertEqual(self.error(self.call("litebooks_describe", secret=viewer, name="import_transactions"))["code"], "not_found")


class NewToolWithoutRelistingTests(GatewayTestCase):
    def test_a_tool_registered_after_the_client_listed_is_described_and_callable(self):
        listed = self.tool_names()
        self.register(sample_tool())
        self.assertNotIn("sample_echo", listed)
        described = self.call("litebooks_describe", name="sample_echo")["structuredContent"]["tools"][0]
        self.assertEqual(described["access"], "read")
        self.assertEqual(described["input_schema"]["required"], ["text"])
        result = self.read("sample_echo", {"text": "hello"})
        self.assertFalse(result["isError"], result)
        self.assertEqual(result["structuredContent"], {"tool": "sample_echo", "result": {"echo": "hello", "user": "books"}})


class AccessSeparationTests(GatewayTestCase):
    def setUp(self):
        super().setUp()
        self.owner = Contact.objects.create(name="Sample Owner", kind=Contact.Kind.OWNER)
        self.contributions = Account.objects.create(code="3000", name="Contributions", type=Account.Type.EQUITY, subtype=Account.Subtype.OWNER_CONTRIBUTION)

    def test_call_read_refuses_a_write_tool_and_changes_nothing(self):
        before = self.snapshot()
        error = self.error(self.read("record_owner_activity", {
            "owner_id": self.owner.pk, "kind": "contribution", "date": "2026-03-01", "amount": "100.00",
            "cash_account_id": self.bank.pk, "offset_account_id": self.contributions.pk,
        }))
        self.assertEqual(error["code"], "wrong_access")
        self.assertIn("litebooks_call_write", error["message"])
        self.assertEqual(self.snapshot(), before)

    def test_call_write_refuses_a_read_tool(self):
        error = self.error(self.write("list_accounts", {}))
        self.assertEqual(error["code"], "wrong_access")
        self.assertIn("litebooks_call_read", error["message"])

    def test_a_tool_that_declares_no_access_is_a_write_tool(self):
        undeclared = mcp.Tool("sample_undeclared", "Test only.", {"type": "object", "properties": {}, "required": [], "additionalProperties": False}, echo, UserProfile.Role.VIEWER)
        self.assertEqual(undeclared.access, "write")
        self.assertFalse(undeclared.definition()["annotations"]["readOnlyHint"])
        self.register(undeclared)
        self.assertEqual(self.error(self.read("sample_undeclared", {}))["code"], "wrong_access")
        self.assertFalse(self.write("sample_undeclared", {})["isError"])

    def test_the_decorator_also_defaults_to_write(self):
        mcp.tool("sample_decorated", "Test only.", {})(echo)
        self.addCleanup(mcp.unregister_tool, "sample_decorated")
        self.assertEqual(mcp.TOOLS["sample_decorated"].access, "write")

    def test_gateway_tools_cannot_be_called_through_the_gateway(self):
        self.assertEqual(self.error(self.write("litebooks_call_write", {"tool": "record_owner_activity"}))["code"], "not_callable")
        self.assertEqual(self.error(self.read("litebooks_describe", {}))["code"], "not_callable")

    def test_every_existing_tools_access_matches_its_read_only_annotation(self):
        for item in mcp.TOOLS.values():
            self.assertIn(item.access, ("read", "write"), item.name)
            self.assertEqual(item.definition()["annotations"]["readOnlyHint"], item.access == "read", item.name)


class UnknownToolTests(GatewayTestCase):
    def test_an_unknown_tool_lists_close_matches(self):
        error = self.error(self.read("search_transaction", {}))
        self.assertEqual(error["code"], "not_found")
        self.assertIn("search_transactions", error["close_matches"])

    def test_close_matches_only_name_tools_the_token_may_use(self):
        _, viewer = ApiToken.issue(user=make_user("viewer", UserProfile.Role.VIEWER), name="read only")
        error = self.error(self.read("import_transaction", {}, secret=viewer))
        self.assertNotIn("import_transactions", error["close_matches"])

    def test_a_missing_tool_name_is_an_argument_error(self):
        result = self.call("litebooks_call_read")
        self.assertEqual(self.error(result)["code"], "invalid_arguments")


class SchemaValidationTests(GatewayTestCase):
    def assert_rejected(self, result, field):
        error = self.error(result)
        self.assertEqual(error["code"], "invalid_arguments", error)
        self.assertIn(field, [problem["field"] for problem in error["fields"]], error)
        self.assertIn(field, error["message"])
        return error

    def import_args(self, rows, **extra):
        return {"statement_account_id": self.bank.pk, "rows": rows, "dry_run": False, **extra}

    def test_an_amount_that_is_not_a_number_names_the_field_and_nothing_runs(self):
        before = self.snapshot()
        rows = self.rows()
        rows[0]["amount"] = "abc"
        self.assert_rejected(self.write("import_transactions", self.import_args(rows)), "rows[0].amount")
        self.assertEqual(self.snapshot(), before)

    def test_a_missing_required_field(self):
        rows = self.rows()
        del rows[1]["category_account_id"]
        self.assert_rejected(self.write("import_transactions", self.import_args(rows)), "rows[1].category_account_id")
        self.assert_rejected(self.write("import_transactions", {"rows": self.rows()}), "statement_account_id")
        self.assertFalse(JournalEntry.objects.exists())

    def test_a_wrong_type(self):
        rows = self.rows()
        rows[0]["category_account_id"] = "software"
        error = self.assert_rejected(self.write("import_transactions", self.import_args(rows)), "rows[0].category_account_id")
        self.assertIn("integer", error["message"])
        self.assert_rejected(self.read("search_transactions", {"limit": "lots"}), "limit")

    def test_a_bad_date_is_refused(self):
        rows = self.rows()
        rows[0]["date"] = "04/02/2026"
        self.assert_rejected(self.write("import_transactions", self.import_args(rows)), "rows[0].date")

    def test_an_extra_field_when_the_schema_disallows_it(self):
        self.assert_rejected(self.write("import_transactions", self.import_args(self.rows(), approve=True)), "approve")
        rows = self.rows()
        rows[0]["tip"] = "1.00"
        self.assert_rejected(self.write("import_transactions", self.import_args(rows)), "rows[0].tip")
        self.assertFalse(JournalEntry.objects.exists())

    def test_arguments_must_be_an_object(self):
        self.assert_rejected(self.read("list_accounts", ["not", "an", "object"]), "arguments")

    def test_valid_arguments_pass(self):
        self.assertFalse(self.read("search_transactions", {"start": "2026-01-01", "limit": 5})["isError"])


class SameBehaviourAsDirectCallTests(GatewayTestCase):
    def test_import_without_dry_run_is_a_dry_run_exactly_like_the_direct_call(self):
        args = {"statement_account_id": self.bank.pk, "rows": self.rows()}
        direct = self.call("import_transactions", **args)
        via_gateway = self.write("import_transactions", args)
        self.assertFalse(via_gateway["isError"], via_gateway)
        self.assertEqual(via_gateway["structuredContent"], {"tool": "import_transactions", "result": direct["structuredContent"]})
        self.assertTrue(via_gateway["structuredContent"]["result"]["dry_run"])
        self.assertFalse(JournalEntry.objects.exists())

    def test_reads_return_exactly_what_the_direct_call_returns(self):
        for name, args in [("list_accounts", {}), ("trial_balance", {"as_of": "2026-12-31"}), ("search_transactions", {"limit": 3})]:
            direct = self.call(name, **args)["structuredContent"]
            self.assertEqual(self.read(name, args)["structuredContent"], {"tool": name, "result": direct}, name)

    def test_a_tool_beyond_the_tokens_role_gives_the_same_error_as_calling_it_directly(self):
        direct = self.rpc("tools/call", {"name": "create_account", "arguments": {"code": "1100", "name": "Savings", "type": "asset"}}).json()
        via_gateway = self.error(self.write("create_account", {"code": "1100", "name": "Savings", "type": "asset"}))
        self.assertEqual(via_gateway["code"], "not_permitted")
        self.assertEqual(via_gateway["message"], direct["error"]["message"])
        self.assertFalse(Account.objects.filter(code="1100").exists())

    def test_a_viewer_cannot_reach_write_tools_through_any_gateway(self):
        _, viewer = ApiToken.issue(user=make_user("viewer", UserProfile.Role.VIEWER), name="read only")
        self.assertNotIn("litebooks_call_write", self.tool_names(viewer))
        direct = self.rpc("tools/call", {"name": "litebooks_call_write", "arguments": {"tool": "import_transactions"}}, secret=viewer).json()
        self.assertIn("not permitted", direct["error"]["message"])
        self.register(sample_tool("sample_admin_read", minimum_role=UserProfile.Role.ADMIN))
        self.assertEqual(self.error(self.read("sample_admin_read", {"text": "x"}, secret=viewer))["message"], mcp.not_permitted_message("sample_admin_read"))

    def test_a_closed_month_gives_the_same_error_as_calling_directly(self):
        AccountingPeriod.objects.create(year=2026, month=1, closed_at=timezone.now())
        args = {"date": "2026-01-15", "description": "Late accrual", "lines": [{"account_id": self.software.pk, "debit": "10.00"}, {"account_id": self.card.pk, "credit": "10.00"}]}
        direct = self.call("create_journal_entry", **args)
        self.assertTrue(direct["isError"])
        error = self.error(self.write("create_journal_entry", args))
        self.assertEqual(error["code"], "tool_error")
        self.assertEqual(error["message"], direct["content"][0]["text"])
        self.assertFalse(JournalEntry.objects.exists())


class GatewayAuditTests(GatewayTestCase):
    def journal_args(self):
        return {"date": "2026-03-31", "description": "Accrue software", "lines": [{"account_id": self.software.pk, "debit": "120.00"}, {"account_id": self.card.pk, "credit": "120.00"}]}

    def test_a_write_records_the_same_events_plus_one_naming_the_tool_and_gateway(self):
        direct = self.call("create_journal_entry", **self.journal_args())["structuredContent"]["transaction"]
        direct_events = list(AuditEvent.objects.order_by("pk").values("action", "object_type", "actor"))
        AuditEvent.objects.all().delete()

        result = self.write("create_journal_entry", self.journal_args())
        self.assertFalse(result["isError"], result)
        entry_id = result["structuredContent"]["result"]["transaction"]["id"]
        self.assertNotEqual(entry_id, direct["id"])
        own = AuditEvent.objects.exclude(action=mcp.GATEWAY_AUDIT_ACTION).order_by("pk")
        self.assertEqual(list(own.values("action", "object_type", "actor")), direct_events)
        marker = AuditEvent.objects.get(action=mcp.GATEWAY_AUDIT_ACTION)
        self.assertEqual((marker.object_id, marker.actor, marker.object_type), ("create_journal_entry", self.user, "mcp.Tool"))
        self.assertEqual(marker.after["tool"], "create_journal_entry")
        self.assertEqual(marker.after["via"], "gateway")
        self.assertEqual(marker.after["outcome"], "ok")
        self.assertEqual(marker.after["audit_event_ids"], list(own.values_list("pk", flat=True)))

    def test_the_marker_is_searchable_in_the_audit_log(self):
        self.write("create_journal_entry", self.journal_args())
        events = self.call("search_audit_log", action="gateway_call")["structuredContent"]["events"]
        self.assertEqual([(event["record_id"], event["after"]["via"]) for event in events], [("create_journal_entry", "gateway")])

    def test_a_dry_run_and_a_failed_write_are_recorded_as_such(self):
        self.write("import_transactions", {"statement_account_id": self.bank.pk, "rows": self.rows()})
        marker = AuditEvent.objects.get(action=mcp.GATEWAY_AUDIT_ACTION)
        self.assertEqual((marker.after["dry_run"], marker.after["audit_event_ids"]), (True, []))
        AccountingPeriod.objects.create(year=2026, month=3, closed_at=timezone.now())
        self.write("create_journal_entry", self.journal_args())
        failed = AuditEvent.objects.filter(action=mcp.GATEWAY_AUDIT_ACTION).latest("pk")
        self.assertEqual((failed.object_id, failed.after["outcome"]), ("create_journal_entry", "error"))

    def test_reads_and_refused_calls_leave_no_audit_events(self):
        self.read("list_accounts", {})
        self.read("create_journal_entry", self.journal_args())
        self.write("create_journal_entry", {"date": "2026-03-31"})
        self.assertFalse(AuditEvent.objects.exists())


class ListChangedTests(GatewayTestCase):
    STREAM = "application/json, text/event-stream"

    def post(self, method, params=None, session=None, accept=STREAM, message_id=1):
        body = {"jsonrpc": "2.0", "id": message_id, "method": method, "params": params or {}}
        headers = {"HTTP_AUTHORIZATION": f"Bearer {self.secret}", "HTTP_ACCEPT": accept}
        if session:
            headers["HTTP_MCP_SESSION_ID"] = session
        return self.client.post(reverse("mcp"), json.dumps(body), content_type="application/json", **headers)

    def messages(self, response):
        self.assertEqual(response.status_code, 200, response.content)
        if response["Content-Type"].startswith("application/json"):
            return [response.json()]
        self.assertEqual(response["Content-Type"], "text/event-stream")
        return [json.loads(line.removeprefix("data: ")) for line in response.content.decode().splitlines() if line.startswith("data: ")]

    def notified(self, response):
        return [message.get("method") for message in self.messages(response)] == ["notifications/tools/list_changed", None]

    def connect(self):
        response = self.post("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "test", "version": "1"}})
        self.assertTrue(response.json()["result"]["capabilities"]["tools"]["listChanged"])
        session = response["Mcp-Session-Id"]
        self.post("tools/list", session=session)
        return session

    def test_server_info_reports_the_feature_flag(self):
        self.assertTrue(self.call("server_info")["structuredContent"]["feature_flags"]["tools_list_changed_notifications"])

    def test_nothing_is_sent_when_nothing_changed(self):
        session = self.connect()
        for _ in range(3):
            self.assertFalse(self.notified(self.post("tools/call", {"name": "list_accounts"}, session=session)))
        self.assertFalse(self.notified(self.post("ping", session=session)))

    def test_adding_a_tool_notifies_once_then_relisting_shows_it(self):
        session = self.connect()
        self.register(sample_tool())
        response = self.post("tools/call", {"name": "list_accounts"}, session=session)
        self.assertTrue(self.notified(response))
        self.assertIn("accounts", self.messages(response)[1]["result"]["structuredContent"])
        self.assertFalse(self.notified(self.post("ping", session=session)))
        listed = self.post("tools/list", session=session).json()["result"]["tools"]
        self.assertIn("sample_echo", [item["name"] for item in listed])
        self.assertFalse(self.notified(self.post("ping", session=session)))

    def test_removing_a_tool_notifies(self):
        self.register(sample_tool())
        session = self.connect()
        mcp.unregister_tool("sample_echo")
        self.assertTrue(self.notified(self.post("ping", session=session)))

    def test_changing_a_schema_notifies(self):
        self.register(sample_tool())
        session = self.connect()
        self.register(sample_tool(properties={"text": {"type": "string"}, "times": {"type": "integer"}}))
        self.assertTrue(self.notified(self.post("ping", session=session)))

    def test_a_change_made_while_the_client_was_away_reaches_it_like_a_deploy(self):
        session = self.connect()
        McpSession.objects.filter(session_id=session).update(listed_fingerprint="built-before-the-deploy", notified_fingerprint="")
        self.assertTrue(self.notified(self.post("ping", session=session)))

    def test_each_session_is_told_separately(self):
        first, second = self.connect(), self.connect()
        self.register(sample_tool())
        self.assertTrue(self.notified(self.post("ping", session=first)))
        self.assertTrue(self.notified(self.post("ping", session=second)))

    def test_clients_without_event_stream_or_session_get_plain_json(self):
        session = self.connect()
        self.register(sample_tool())
        self.assertEqual(self.post("ping", session=session, accept="application/json")["Content-Type"], "application/json")
        self.assertEqual(self.post("ping")["Content-Type"], "application/json")
        self.assertTrue(self.notified(self.post("ping", session=session)))

    def test_an_unknown_session_must_initialize_again_and_delete_ends_one(self):
        self.assertEqual(self.post("ping", session="not-a-session").status_code, 404)
        session = self.connect()
        _, other = ApiToken.issue(user=make_user("other", UserProfile.Role.BOOKKEEPER), name="other")
        body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "ping"})
        self.assertEqual(self.client.post(reverse("mcp"), body, content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {other}", HTTP_MCP_SESSION_ID=session).status_code, 404)
        self.assertEqual(self.client.delete(reverse("mcp"), HTTP_AUTHORIZATION=f"Bearer {self.secret}", HTTP_MCP_SESSION_ID=session).status_code, 204)
        self.assertFalse(McpSession.objects.filter(session_id=session).exists())


class RegistryCheckTests(GatewayTestCase):
    def test_a_tool_without_a_schema_is_refused(self):
        with self.assertRaises(ImproperlyConfigured):
            mcp.register_tool(mcp.Tool("sample_broken", "Test only.", None, echo))
        self.assertNotIn("sample_broken", mcp.TOOLS)

    def test_unknown_access_levels_and_unsupported_keywords_are_refused(self):
        with self.assertRaises(ImproperlyConfigured):
            mcp.register_tool(sample_tool(access="admin"))
        with self.assertRaises(ImproperlyConfigured):
            mcp.register_tool(sample_tool(properties={"text": {"type": "string", "pattern": "^a"}}))

    def test_the_startup_check_fails_on_a_tool_that_slipped_in_without_a_schema(self):
        self.assertEqual(mcp_tool_registry(None), [])
        mcp.TOOLS["sample_broken"] = mcp.Tool("sample_broken", "Test only.", {}, echo)
        self.addCleanup(mcp.unregister_tool, "sample_broken")
        errors = mcp_tool_registry(None)
        self.assertEqual(len(errors), 1)
        self.assertIn("sample_broken", errors[0].msg)
