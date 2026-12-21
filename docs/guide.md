# LiteBooks guide

LiteBooks is a self-hosted accounting application for one business. It provides a double-entry general ledger, chart of accounts, transactions, invoices and bills, linked payments, owner contributions and loans, attachments, monthly locks, financial reports, user logins, and Excel exports.

The recommended installation uses Docker Compose. It runs LiteBooks and PostgreSQL together, keeps all accounting data on your server, and works on a Linux VM, home server, mini PC, or NAS that supports Docker Compose.

> LiteBooks helps maintain your books, but it does not replace review by a qualified accountant or guarantee GAAP compliance for every business-specific transaction.

## Before you start

You need:

- A server with Docker Engine and the Docker Compose plugin installed
- Git installed on the server
- A terminal or SSH connection to the server
- TCP port `8000` available, unless you will place LiteBooks behind a reverse proxy
- Enough disk space for your database, receipts, invoices, and backups

These instructions use `docker compose`, the current Compose command. If your system only provides the older `docker-compose` command, install the Docker Compose plugin before continuing.

## Install LiteBooks

### 1. Download the application

```bash
git clone https://github.com/LiteBooks/LiteBooks.git
cd LiteBooks
```

### 2. Run the installer

```bash
./install.sh
```

The installer creates `.env`, generates private secrets, builds and starts the Docker Compose stack, runs database migrations, and prompts for the first owner login password.

For access from another computer on your network, add the server's IP address or local hostname to `DJANGO_ALLOWED_HOSTS` in `.env`, then apply the setting:

```dotenv
DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1,192.168.1.50,books.lan
```

```bash
docker compose up -d
```

### 3. Open the application

On the server, open:

```text
http://localhost:8000
```

From another computer on the same network, replace `SERVER-IP` with the address of your server:

```text
http://SERVER-IP:8000
```

Sign in with the owner username and password from the previous step. Additional local users can be created from **Settings > Users**. LiteBooks does not send email, so give each user their username and temporary password directly.

## Internet access and HTTPS

Do not expose port `8000` directly to the public internet. Put LiteBooks behind an HTTPS reverse proxy such as Caddy, Nginx Proxy Manager, Traefik, or Nginx, and restrict direct access to port `8000` with your server firewall.

For a public hostname, update `.env` with the exact hostname and HTTPS origin:

```dotenv
DJANGO_ALLOWED_HOSTS=books.example.com
DJANGO_CSRF_TRUSTED_ORIGINS=https://books.example.com
DJANGO_SECURE_COOKIES=true
DJANGO_SECURE_SSL_REDIRECT=true
```

Then apply the settings:

```bash
docker compose up -d
```

Your reverse proxy must forward the original host and protocol. A minimal Caddy site is:

```caddyfile
books.example.com {
    reverse_proxy 127.0.0.1:8000
}
```

Only set `DJANGO_SECURE_SSL_REDIRECT=true` after HTTPS is working. Enable HSTS later, and deliberately, by setting `DJANGO_SECURE_HSTS_SECONDS`; an incorrect HSTS configuration can make a hostname difficult to recover in a browser.

## Everyday administration

Check service status:

```bash
docker compose ps
```

View application logs:

```bash
docker compose logs -f web
```

Restart LiteBooks:

```bash
docker compose restart
```

Stop and start it without deleting data:

```bash
docker compose stop
docker compose start
```

`docker compose down` removes the containers and network but preserves the named data volumes. Do not add `-v` unless you intentionally want to permanently delete the database and every uploaded attachment.

## Connect an AI assistant

LiteBooks has a built-in [Model Context Protocol](https://modelcontextprotocol.io) server at `/mcp/`. With it, an assistant such as Claude can read your chart of accounts, categorize a bank or credit card statement CSV, and import it into the ledger.

1. Open **AI access** in the sidebar and create a token. The assistant acts as you, with your role. Viewers can only read, bookkeepers can import and edit transactions, and administrators can also create and change accounts.
2. Copy the connection command shown with the token. The token is shown only once. For Claude Code:

   ```bash
   claude mcp add --transport http litebooks https://books.example.com/mcp/ --header "Authorization: Bearer lb_..."
   ```

   For Claude Desktop and other apps that start local servers, paste the `claude_desktop_config.json` snippet from the same page. It uses `mcp-remote`, which needs Node.js.
3. Give the assistant a CSV and ask it to import the statement. It looks up how similar transactions were booked before, proposes a category for each row, and runs a dry run so you can review everything before it posts.

Every import and edit goes through the normal posting rules: entries must balance, closed months reject changes, and the audit history records who made each change. Each imported row stores a reference, so importing an overlapping statement again skips the rows that are already on the books. Revoke a token from **AI access** at any time.

### Owner money on bank statements

Owner contributions, draws, loans, and loan repayments that appear on a bank or cash statement can be imported as owner activity. The assistant tags the row with the owner and the kind of activity, and LiteBooks posts it exactly as **New owner activity** would, so owner balances, capital accounts, and partner allocations include it. The row's reference is stored with it, so re-importing the statement does not book the money twice.

If the activity was already entered by hand, the statement row is linked to it instead of being posted again. The match needs the same bank or cash account, the same amount and direction to the cent, a date within the transfer match window (**Settings > Statement imports**), and an open month. When two entries fit, the assistant asks which one it is.

Owner activity entered before the statement was imported shows **Not linked** on the **Owners** page. Use the link button on that row to enter the statement row by hand. Nothing new is posted; the row is just skipped when that statement is imported later. Existing owner activity is never linked automatically.

## Credit card payment reminders

LiteBooks can post a reminder to Discord, Slack, an [ntfy](https://ntfy.sh) topic, or any JSON webhook before a credit card payment is due.

1. In Discord, open the channel's **Edit Channel > Integrations > Webhooks**, create a webhook, and copy its URL. Treat that URL like a password: anyone who has it can post to the channel.
2. In LiteBooks, an administrator opens **Settings > Notifications**, adds the channel, and clicks **Send test**.
3. On each credit card's account page, under **Payment reminders**, set:
   - **Due day of month**: the card's usual due day (the 31st means the last day of shorter months). Leave it blank to rely only on statement due dates.
   - **Days before**: one or more numbers, such as `5, 1`. Use `0` for the morning the payment is due.
   - **Time**: when to post, in the `DJANGO_TIME_ZONE` time zone.
4. When you enter a card statement balance, you can also enter its **Payment due date** and **Minimum payment**. That date replaces the recurring due day for that month, and the reminder includes the statement balance and minimum.

The scheduler runs inside the `web` container and checks once a minute. If LiteBooks was down at a reminder's time, it posts the most recent missed reminder when it comes back, as long as the due date has not passed. Set `LITEBOOKS_REMINDERS_ENABLED=false` in `.env` to turn it off. When running LiteBooks outside Docker, start it with `python manage.py send_reminders --loop`.

## Statement import reminders

Set when each bank or credit card statement is expected, and LiteBooks shows the account under **Statements to import** on the dashboard once it's due and hasn't been imported. Each one shows the expected date, how many days behind the books are, and the date to start the next download from: the day after the latest imported transaction. Starting earlier can book rows that have no bank reference twice. **Import now** shows that date range and a request you can copy to your AI assistant.

Any completed import clears the reminder, even one that adds no new rows.

On each bank, cash, or credit card account page, under **Import reminders**, choose a schedule:

- **Monthly** on a day of the month, usually the day after the statement closes. The 31st means the last day of shorter months.
- **Every N days** since the last import.

You can also ask your AI assistant to set it, for example "the Sample Card statement closes on the 5th, remind me to import it". It uses `set_import_reminder`, and `list_import_reminders` shows what's due.

**Grace days** sets how long an account shows as due before it turns overdue. Bank and credit card accounts are on by default, every 30 days with 3 grace days. Cash accounts are off until turned on.

## Update LiteBooks

LiteBooks updates itself from the web interface. Sign in as an owner and open
**Settings -> Software update**. The page shows the version you are running, whether
a newer [release](https://github.com/LiteBooks/LiteBooks/releases) has been published,
a link to its release notes, and the list of changes you would be installing. Press
**Update now** and LiteBooks will:

1. Take a full database backup into the `update_state` volume.
2. Pull that release's image from GHCR.
3. Restart the web container, which applies database migrations on start.
4. Verify that the new build is actually serving before reporting success.

The browser reconnects on its own when the restart finishes. Administrators see the
page and can check for updates; only an owner can install one.

LiteBooks checks GitHub at most once a day, during a page load. **Check for updates**
forces a check immediately.

Only published releases are offered, never drafts, pre-releases, or unreleased commits
on `main`. An install that is already newer than the latest release (for example, one
running a build of `main`) is not offered an older version. To follow every commit on
`main` instead, set `LITEBOOKS_UPDATE_CHANNEL=branch` and `LITEBOOKS_TAG=main` in `.env`.

### How the update actually runs

The web container runs unprivileged and has no access to Docker, so it cannot update
itself. The `updater` sidecar in `compose.yaml` does that work: the web container writes
an update request into a shared volume, and the updater pulls the image and restarts the
service.

That sidecar mounts the Docker socket, which is **root-equivalent on the host** -- the
same tradeoff Watchtower and the Home Assistant supervisor make. To opt out, set
`LITEBOOKS_UPDATES_ENABLED=false` in `.env` and remove the `updater` service from
`compose.yaml`. The UI then reports that updates are disabled, and you update from the
command line instead.

### If an update fails

LiteBooks stops and shows the log rather than rolling back. This is deliberate: the
container applies database migrations as it starts, Django migrations are not reliably
reversible, and restoring the old image over a migrated database would leave the
application and the schema out of step.

The failure report names the pre-update backup. Restore it with the commands in
[Restore a backup](#restore-a-backup), then set `LITEBOOKS_TAG` in `.env` back to the
previous version (for example `0.3.0`) and run `docker compose up -d web`.

### Updating from the command line

```bash
docker compose pull
docker compose up -d
```

`LITEBOOKS_TAG=latest` follows the newest release. To stay on a specific release, set
`LITEBOOKS_TAG=0.3.0` in `.env` first; `0.3` follows that release's patch updates, and
`sha-abc1234` runs any single commit published from `main`. To build from
your own checkout instead of the published image:

```bash
git pull --ff-only
docker compose -f compose.yaml -f compose.build.yaml up -d --build
```

Check the result with `docker compose ps` and `docker compose logs web`. `GET /healthz/`
reports the running commit and whether migrations are pending.

## Back up your data

LiteBooks stores data in two Docker volumes:

- `postgres_data` contains the PostgreSQL accounting database and user accounts.
- `attachments` contains uploaded receipts, invoices, and other files.

An Excel export is useful for reporting and migration, but it is not a complete backup. Back up both volumes.

The following commands create timestamped database and attachment archives in a local `backups` directory:

```bash
mkdir -p backups
STAMP=$(date +%Y%m%d-%H%M%S)

docker compose exec -T db sh -c \
  'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' \
  | gzip > "backups/litebooks-db-$STAMP.sql.gz"

docker compose exec -T web \
  tar -czf - -C /app media \
  > "backups/litebooks-attachments-$STAMP.tar.gz"
```

Copy backups to a different machine or encrypted backup destination. Test your restore process periodically and keep more than one backup generation.

### Restore a backup

Restoring replaces the current LiteBooks database and attachments. Stop, verify the selected backup filenames, and preserve a copy of the current data before proceeding.

```bash
docker compose stop web

docker compose exec -T db sh -c \
  'dropdb -U "$POSTGRES_USER" --if-exists "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" "$POSTGRES_DB"'

gunzip -c backups/litebooks-db-YYYYMMDD-HHMMSS.sql.gz \
  | docker compose exec -T db sh -c \
    'psql -U "$POSTGRES_USER" "$POSTGRES_DB"'

docker compose run --rm -T --entrypoint sh web -c \
  'rm -rf /app/media/* && tar -xzf - -C /app' \
  < backups/litebooks-attachments-YYYYMMDD-HHMMSS.tar.gz

docker compose up -d
```

Replace both `YYYYMMDD-HHMMSS` placeholders with the same backup timestamp, then sign in and verify recent transactions and attachments.

## Troubleshooting

### The page does not open

Run `docker compose ps` and `docker compose logs web`. Also confirm that port `8000` is allowed through the server firewall and that the server address appears in `DJANGO_ALLOWED_HOSTS`.

### You see a DisallowedHost or CSRF error

Add the hostname to `DJANGO_ALLOWED_HOSTS`. For HTTPS, add the full origin, including `https://`, to `DJANGO_CSRF_TRUSTED_ORIGINS`, then run `docker compose up -d`.

### You forgot a user's password

An owner with user-management access can change it in **Settings > Users**. From the server terminal, you can also reset a known username with:

```bash
docker compose exec web python manage.py changepassword USERNAME
```

### A container keeps restarting

Inspect both logs:

```bash
docker compose logs db
docker compose logs web
```

The most common first-install cause is an unchanged or mismatched `POSTGRES_PASSWORD` in `.env`.

## Where your data goes

LiteBooks does not require a cloud service or email provider. The only outbound messages it sends are the payment reminders you configure, to the channels you add. The application, database, credentials, and uploaded documents remain on the Docker host and in the backups you create. Normal Docker container replacement and application updates preserve the named volumes.
