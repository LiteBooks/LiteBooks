<p align="center">
  <img src="static/brand/litebooks-512.png" alt="LiteBooks" width="112">
</p>

<h1 align="center">LiteBooks</h1>

<p align="center">
  Self-hosted bookkeeping for a small business.<br>
  Real double-entry books on your own server: no subscription, no cloud, no one else's database.
</p>

<p align="center">
  <a href="INSTALL.md">Install</a> ·
  <a href="docs/guide.md">Guide</a> ·
  <a href="docs/guide.md#connect-an-ai-assistant">Connect an AI assistant</a> ·
  <a href="docs/guide.md#update-litebooks">Updates</a>
</p>

<p align="center">
  <a href="INSTALL.md"><img src="https://img.shields.io/badge/Install-Docker%20Compose-176B52.svg?logo=docker&logoColor=white" alt="Install with Docker Compose"></a>
  <a href="https://github.com/LiteBooks/LiteBooks/wiki"><img src="https://img.shields.io/badge/Docs-Wiki-A75B27.svg" alt="Documentation wiki"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-CC%20BY--SA%204.0-lightgrey.svg" alt="License: CC BY-SA 4.0"></a>
</p>

---

LiteBooks keeps the books for one business, the way an accountant would expect them: a balanced general ledger, a chart of accounts, and reports that tie out. It runs in Docker on a home server, a NAS, a mini PC, or a small VM, and everything (the ledger, your receipts, your backups) stays there.

## What it does

- **A real ledger.** Every transaction balances, closed months reject changes, and the audit history records who changed what.
- **Invoices and bills.** Create invoices, track bills, record payments against them, and see what's overdue on the aging report.
- **Statements without the typing.** Connect an AI assistant such as Claude, hand it a bank or card CSV, and it categorizes each row the way you booked it before. It shows you a dry run first, and it books a transfer between two of your accounts only once.
- **Reports you can hand over.** Balance sheet, income statement, trial balance, general ledger, aging, and owner balances, with an Excel export of the whole set of books.
- **Built for owners and partners.** Track contributions, draws, and owner loans; record ownership changes over time; and produce partner allocations and capital account rollforwards at tax time.
- **Never miss a card payment.** Reminders arrive in Discord, Slack, or ntfy a few days before each credit card is due.
- **The right access for everyone.** Viewers read, bookkeepers record, administrators manage the chart of accounts and settings.
- **Updates in one click.** LiteBooks checks for new versions, backs up the database, and updates itself from the web interface.

## Get started

You need a machine with Docker and Docker Compose.

```bash
git clone https://github.com/LiteBooks/LiteBooks.git
cd LiteBooks
./install.sh
```

The installer generates secrets, starts LiteBooks with PostgreSQL, and asks for the first owner's password. Then open `http://localhost:8000`.

See [INSTALL.md](INSTALL.md) for installer options and the [guide](docs/guide.md) for HTTPS, users, backups, updates, and troubleshooting.

## AI assistant tools (MCP)

LiteBooks has a built-in [Model Context Protocol](https://modelcontextprotocol.io) server at `/mcp/`. Create a token under **AI access** and connect your assistant as described in the [guide](docs/guide.md#connect-an-ai-assistant). The assistant acts as the token's user, with that user's role: **Viewer** tools are open to every role, **Bookkeeper** tools to bookkeepers and administrators, and **Admin** tools to administrators only.

Tools that change data follow the same rules as the web app: closed months reject postings, and every change is recorded in the audit history. Import and logging tools default to a dry run, so nothing is saved until the assistant calls again with `dry_run=false`.

### Gateway

These three tools never change name or schema. If your assistant loaded its tool list before LiteBooks was updated, it can still find and run every current tool through them. LiteBooks also sends `notifications/tools/list_changed` to assistants that support it.

| Tool | Access | Role | What it does |
| --- | --- | --- | --- |
| `litebooks_describe` | read | Viewer | Lists every tool available to your token right now, with its schema and access level, plus the app version and git commit. |
| `litebooks_call_read` | read | Viewer | Runs a read tool by name, exactly as if it were called directly, after checking its arguments against the tool's schema. |
| `litebooks_call_write` | write | Bookkeeper | Runs a write tool by name, with the same permissions, dry-run defaults, and audit history as a direct call. |

### Accounts and contacts

| Tool | Access | Role | What it does |
| --- | --- | --- | --- |
| `list_accounts` | read | Viewer | The chart of accounts with ids, codes, types, and current balances. |
| `create_account` | write | Admin | Adds an account to the chart of accounts. |
| `update_account` | write | Admin | Renames, renumbers, describes, deactivates, or reactivates an account. |
| `list_contacts` | read | Viewer | Customers, vendors, and owners. |
| `create_contact` | write | Bookkeeper | Adds a customer, vendor, or owner. |
| `update_contact` | write | Bookkeeper | Edits a customer, vendor, or owner. |

### Statement imports and transactions

| Tool | Access | Role | What it does |
| --- | --- | --- | --- |
| `categorization_history` | read | Viewer | Shows which accounts similar past transactions were booked to, so new rows are categorized the same way. |
| `import_transactions` | write | Bookkeeper | Books bank, cash, or credit card statement rows, one transaction per row. Dry run by default; rows already imported are skipped, and transfers between your own accounts are booked once. |
| `list_unlinked_transfers` | read | Viewer | Transfers between your own accounts whose other statement row hasn't been imported yet. |
| `search_transactions` | read | Viewer | Finds transactions by text, account, or date range. |
| `get_transaction` | read | Viewer | One transaction in full: lines, history, attachments, and the invoice, bill, payment, or owner activity it came from. |
| `create_journal_entry` | write | Bookkeeper | Posts an adjusting, accrual, reclassification, depreciation, or correcting entry. |
| `update_transaction` | write | Bookkeeper | Edits a general journal transaction, for example to recategorize it. |
| `delete_transaction` | write, destructive | Bookkeeper | Deletes a general journal transaction. It stays in the audit history. |
| `restore_transaction` | write | Bookkeeper | Brings back a deleted transaction exactly as it was. |

### Invoices and bills

| Tool | Access | Role | What it does |
| --- | --- | --- | --- |
| `list_documents` | read | Viewer | Invoices and bills with amount, paid, balance due, and status. |
| `get_document` | read | Viewer | One invoice or bill in full, with every payment against it. |
| `create_document` | write | Bookkeeper | Creates an invoice or bill and posts its journal entry. |
| `update_document` | write | Bookkeeper | Edits an invoice or bill and rewrites its journal entry to match. |
| `record_payment` | write | Bookkeeper | Records money received against an invoice or paid against a bill. |

### Owners and partnership

| Tool | Access | Role | What it does |
| --- | --- | --- | --- |
| `list_owner_activity` | read | Viewer | Owner contributions, draws, loans, and loan repayments. |
| `record_owner_activity` | write | Bookkeeper | Records money moving between an owner and the business, tagged to the owner. |
| `update_owner_activity` | write | Bookkeeper | Edits owner activity and rewrites its journal entry to match. |
| `list_unlinked_owner_activity` | read | Viewer | Owner activity with no bank or cash statement row linked yet. |
| `link_owner_activity_to_statement` | write | Bookkeeper | Ties existing owner activity to its statement row without posting anything, so a later import skips that row. Dry run by default. |
| `owner_balances` | read | Viewer | Each owner's contributions, draws, and owner-loan balance as of a date. |
| `list_owner_interests` | read | Viewer | Each owner's ownership percentage over time, plus reserved interests such as an option pool. |
| `ownership_as_of` | read | Viewer | Every owner's ownership percentage on one date. |
| `partner_allocation_report` | read | Viewer | Splits a period's income or loss among owners when ownership changes mid-year. A report only; nothing is posted. |
| `capital_account_rollforward` | read | Viewer | Each owner's capital account for a period, from beginning to ending balance. |

### Founder-borne expenses

Business expenses an owner paid personally and won't be reimbursed for. They support the owner's personal return and are never part of the company's books.

| Tool | Access | Role | What it does |
| --- | --- | --- | --- |
| `log_founder_expense` | write | Bookkeeper | Logs a founder-borne expense. Dry run by default, with the logging deadline and any warnings. |
| `update_founder_expense` | write | Bookkeeper | Changes a logged expense. |
| `withdraw_founder_expense` | write, destructive | Bookkeeper | Withdraws an expense: it stays in the log but stops counting. This can't be undone. |
| `attach_founder_expense_receipt` | write | Bookkeeper | Attaches a PDF or image receipt to a logged expense. |
| `list_founder_expenses` | read | Viewer | Logged expenses, filtered by owner, year, dates, or late entries. |
| `founder_expense_summary` | read | Viewer | A year's totals per owner, by category, with late entries and missing receipts. |
| `get_founder_expense_settings` | read | Viewer | The logging window and deadline rules. |
| `get_founder_expense_receipt` | read | Viewer | One receipt's details and the file itself. |

### Reports

| Tool | Access | Role | What it does |
| --- | --- | --- | --- |
| `trial_balance` | read | Viewer | Every account's balance as of a date, with totals. |
| `balance_sheet` | read | Viewer | Assets, liabilities, and equity as of a date. |
| `income_statement` | read | Viewer | Revenue, expenses, and net income for a date range. |
| `general_ledger` | read | Viewer | Posted journal lines for a date range, optionally for one account. |
| `aging_report` | read | Viewer | Unpaid invoices or bills bucketed by days past due. |

### Periods, audit, and sync

| Tool | Access | Role | What it does |
| --- | --- | --- | --- |
| `list_periods` | read | Viewer | Which months are closed. |
| `close_period` | write | Admin | Closes a month so nothing dated in it can change. |
| `reopen_period` | write, destructive | Admin | Reopens a closed month. |
| `search_audit_log` | read | Viewer | Who changed what and when, with values before and after. |
| `account_sync_status` | read | Viewer | How current each bank and card account is and how its balance compares with the latest statement. |
| `list_import_reminders` | read | Viewer | Which accounts are due for a statement import, and from what date. |
| `set_import_reminder` | write | Bookkeeper | Sets when an account's next statement is expected. |
| `server_info` | read | Viewer | Which LiteBooks build the assistant is connected to, its tools, and feature flags. |

To confirm that a running server offers every tool in your checkout, run:

```bash
LITEBOOKS_MCP_TOKEN=lb_... python manage.py check_mcp_tools --url https://books.example.com/mcp/ --role viewer
```

## Good to know

LiteBooks helps you keep accurate books, but it isn't a substitute for a qualified accountant, and it doesn't guarantee GAAP treatment for every situation your business runs into.

## License

LiteBooks is licensed under the [Creative Commons Attribution-ShareAlike 4.0 International License](https://creativecommons.org/licenses/by-sa/4.0/). You may use, share, and adapt it, including commercially, as long as you:

- **Give credit** to LiteBooks, link to the license, and say whether you made changes.
- **Share alike:** release your changes under the same license.

The full legal text is in [LICENSE](LICENSE).
