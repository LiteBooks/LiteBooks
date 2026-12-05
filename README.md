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

## Good to know

LiteBooks helps you keep accurate books, but it isn't a substitute for a qualified accountant, and it doesn't guarantee GAAP treatment for every situation your business runs into.

## License

LiteBooks is licensed under the [Creative Commons Attribution-ShareAlike 4.0 International License](https://creativecommons.org/licenses/by-sa/4.0/). You may use, share, and adapt it, including commercially, as long as you:

- **Give credit** to LiteBooks, link to the license, and say whether you made changes.
- **Share alike:** release your changes under the same license.

The full legal text is in [LICENSE](LICENSE).
