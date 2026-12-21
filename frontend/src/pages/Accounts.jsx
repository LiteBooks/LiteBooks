import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { BookOpen, Landmark, Minus, Pencil, Plus } from "lucide-react";
import { api } from "../api";
import { ErrorState, fieldError, formatDate, formatDateTime, formatMoney, LoadingState, Money, plural, useApiData } from "../components/Common";
import { useApp } from "../context";
import { cn } from "@/lib/utils";
import {
  Badge, Button, Callout, Card, CardContent, CardFooter, CardHeader, CheckboxField, DataTable, EmptyState, Field, Input,
  Page, SearchInput, Segmented, Select, Separator, SwitchField, Textarea, Toolbar, DatePicker,
} from "@/components/ui";
import { SchedulerStatus } from "./Settings";

const subtypeTypes = {
  bank: "asset", cash: "asset", accounts_receivable: "asset", fixed_asset: "asset", other_asset: "asset",
  credit_card: "liability", accounts_payable: "liability", owner_loan_payable: "liability", other_liability: "liability",
  owner_contribution: "equity", owner_draw: "equity", retained_earnings: "equity",
  sales: "revenue", other_revenue: "revenue",
  cost_of_goods: "expense", operating_expense: "expense", other_expense: "expense",
};

const TYPE_ORDER = ["asset", "liability", "equity", "revenue", "expense"];

function whenOrNever(value) {
  return value ? formatDateTime(value) : "Never";
}

export function AccountsList() {
  const { session } = useApp();
  const { data, loading, error } = useApiData("/api/accounts/", []);
  const [search, setSearch] = useState("");
  const [type, setType] = useState("all");
  const accounts = data?.accounts || [];

  const groups = useMemo(() => {
    const byType = new Map();
    for (const account of accounts) {
      if (!byType.has(account.type)) byType.set(account.type, { type: account.type, label: account.type_label, accounts: [] });
      byType.get(account.type).accounts.push(account);
    }
    const rank = (key) => (TYPE_ORDER.indexOf(key) === -1 ? TYPE_ORDER.length : TYPE_ORDER.indexOf(key));
    return [...byType.values()].sort((a, b) => rank(a.type) - rank(b.type));
  }, [accounts]);

  const needle = search.trim().toLowerCase();
  const visible = groups
    .filter((group) => type === "all" || group.type === type)
    .map((group) => ({
      ...group,
      accounts: needle
        ? group.accounts.filter((a) => [a.code, a.name, a.description, a.subtype_label].some((v) => v && String(v).toLowerCase().includes(needle)))
        : group.accounts,
    }))
    .filter((group) => group.accounts.length);

  const newAccount = session.permissions.administer && <Button asChild variant="primary"><Link to="/accounts/new/"><Plus />New account</Link></Button>;

  return (
    <Page title="Accounts" description="Your chart of accounts, grouped by type." actions={newAccount}>
      {loading ? <LoadingState /> : error ? <ErrorState error={error} /> : !accounts.length ? (
        <Card>
          <EmptyState icon={Landmark} title="No accounts yet" description="Add bank, card, income, and expense accounts to start keeping books." action={session.permissions.administer && <Button asChild variant="primary" size="sm"><Link to="/accounts/new/"><Plus />New account</Link></Button>} />
        </Card>
      ) : (
        <>
          <Toolbar>
            <SearchInput value={search} onChange={setSearch} placeholder="Search accounts" aria-label="Search accounts" />
            {groups.length > 1 && (
              <div className="max-w-full overflow-x-auto [scrollbar-width:none]">
                <Segmented
                  value={type}
                  onValueChange={setType}
                  options={[{ value: "all", label: "All" }, ...groups.map((group) => ({ value: group.type, label: group.label }))]}
                />
              </div>
            )}
          </Toolbar>
          {visible.length ? (
            <div className="space-y-6">
              {visible.map((group) => (
                <Card key={group.type} className="overflow-hidden">
                  <CardHeader title={group.label} description={plural(group.accounts.length, "account")} />
                  <DataTable
                    bare
                    className="border-t border-border"
                    rows={group.accounts}
                    rowHref={(row) => `/accounts/${row.id}/`}
                    columns={[
                      { key: "code", label: "Code", headerClassName: "w-24", className: "num w-24 text-muted-foreground" },
                      {
                        key: "name", label: "Name", render: (row) => (
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate font-medium">{row.name}</span>
                              {!row.is_active && <Badge>Inactive</Badge>}
                            </div>
                            {row.description && <p className="truncate text-[13px] text-muted-foreground">{row.description}</p>}
                          </div>
                        ), className: "max-w-[28rem]",
                      },
                      { key: "subtype", label: "Subtype", render: (row) => <span className="text-muted-foreground">{row.subtype_label || "—"}</span>, headerClassName: "hidden md:table-cell w-48", className: "hidden md:table-cell w-48" },
                      { key: "balance", label: "Balance", align: "right", render: (row) => <Money value={row.balance} className="font-medium" />, headerClassName: "w-40", className: "w-40" },
                    ]}
                  />
                </Card>
              ))}
            </div>
          ) : (
            <Card><EmptyState title="No matching accounts" description="Try a different search or account type." action={<Button size="sm" onClick={() => { setSearch(""); setType("all"); }}>Clear filters</Button>} /></Card>
          )}
        </>
      )}
    </Page>
  );
}

export function AccountDetail() {
  const { id } = useParams();
  const { data, loading, error } = useApiData(`/api/accounts/${id}/`, [id]);
  if (loading) return <Page title="Account" crumbs={[{ label: "Accounts", to: "/accounts/" }, { label: "Loading…" }]}><LoadingState /></Page>;
  if (error) return <Page title="Account" crumbs={[{ label: "Accounts", to: "/accounts/" }, { label: "Unavailable" }]}><ErrorState error={error} /></Page>;
  return <AccountView key={data.account.id} data={data} />;
}

function AccountView({ data }) {
  const { session } = useApp();
  const account = data.account;
  const [sync, setSync] = useState(data.sync);
  const isCard = account.subtype === "credit_card";
  const canEdit = session.permissions.edit_books;
  const showStatementForm = Boolean(sync) && canEdit;
  const hasSide = showStatementForm || isCard || Boolean(data.import_reminder);

  const actions = (
    <>
      {session.permissions.administer && <Button asChild variant="ghost"><Link to={`/accounts/${account.id}/edit/`}><Pencil />Edit</Link></Button>}
      {canEdit && (
        <>
          <Button asChild><Link to={`/transactions/new/?account=${account.id}&side=credit`}><Minus />Credit</Link></Button>
          <Button asChild variant="primary"><Link to={`/transactions/new/?account=${account.id}&side=debit`}><Plus />Debit</Link></Button>
        </>
      )}
    </>
  );

  const ledger = (
    <Card className="overflow-hidden">
      <CardHeader title="Ledger" description="Posted activity in this account." />
      <DataTable
        bare
        className="border-t border-border"
        rows={data.ledger}
        rowHref={(row) => `/transactions/${row.entry.id}/`}
        empty={<EmptyState icon={BookOpen} title="No posted activity" description="Transactions that touch this account will show here." />}
        columns={[
          { key: "date", label: "Date", render: (row) => <span className="whitespace-nowrap text-muted-foreground">{formatDate(row.date)}</span> },
          { key: "entry", label: "Entry", render: (row) => <Link to={`/transactions/${row.entry.id}/`} className="num text-muted-foreground hover:text-primary">{row.entry.number}</Link>, headerClassName: "hidden md:table-cell", className: "hidden md:table-cell" },
          { key: "description", label: "Description", render: (row) => <span className="line-clamp-2">{row.description}</span>, className: "min-w-48 max-w-[24rem]" },
          { key: "debit", label: "Debit", align: "right", render: (row) => Number(row.debit) ? <Money value={row.debit} /> : <span className="text-subtle-foreground">—</span> },
          { key: "credit", label: "Credit", align: "right", render: (row) => Number(row.credit) ? <Money value={row.credit} /> : <span className="text-subtle-foreground">—</span> },
          { key: "balance", label: "Balance", align: "right", render: (row) => <Money value={row.balance} className="font-medium" /> },
        ]}
      />
    </Card>
  );

  return (
    <Page
      title={account.name}
      meta={<><span className="num">{account.code}</span><span aria-hidden>·</span><span>{account.type_label}</span>{account.subtype_label && <><span aria-hidden>·</span><span>{account.subtype_label}</span></>}{!account.is_active && <Badge>Inactive</Badge>}</>}
      description={account.description}
      crumbs={[{ label: "Accounts", to: "/accounts/" }, { label: account.name }]}
      actions={actions}
    >
      <div className="space-y-6">
        <BalanceSummary account={account} sync={sync} />
        <div className={cn("grid gap-6", hasSide && "xl:grid-cols-[minmax(0,1fr)_360px] xl:items-start")}>
          <div className="min-w-0">{ledger}</div>
          {hasSide && (
            <div className="grid gap-6 lg:grid-cols-2 xl:grid-cols-1">
              {showStatementForm && <StatementForm accountId={account.id} isCard={isCard} onSaved={setSync} />}
              {isCard && <ReminderPanel key={`reminder-${account.id}`} accountId={account.id} initial={data.reminder} canEdit={canEdit} isAdmin={session.permissions.administer} />}
              {data.import_reminder && <ImportReminderPanel key={`import-reminder-${account.id}`} accountId={account.id} initial={data.import_reminder} canEdit={canEdit} />}
            </div>
          )}
        </div>
      </div>
    </Page>
  );
}

function SummaryItem({ label, children, caption }) {
  return (
    <div className="min-w-0">
      <p className="text-[13px] text-muted-foreground">{label}</p>
      <div className="mt-1 text-sm font-medium text-foreground">{children}</div>
      {caption && <p className="mt-0.5 text-[13px] text-muted-foreground">{caption}</p>}
    </div>
  );
}

function BalanceSummary({ account, sync }) {
  const statement = sync?.latest_statement;
  const difference = sync?.difference_vs_statement;
  const matches = statement && Number(difference) === 0;
  return (
    <Card className="p-5">
      <div className="flex flex-col gap-6 lg:flex-row lg:items-center">
        <div className="lg:w-72 lg:shrink-0">
          <p className="text-[13px] font-medium text-muted-foreground">Current balance</p>
          <p className="num mt-1.5 text-3xl leading-none font-semibold tracking-tight text-foreground">{formatMoney(account.balance)}</p>
          <p className="mt-2 text-[13px] text-muted-foreground">{account.normal_balance} normal balance</p>
        </div>
        {sync && (
          <>
            <Separator className="lg:hidden" />
            <div className="hidden w-px self-stretch bg-border lg:block" />
            <div className="grid flex-1 gap-5 sm:grid-cols-3">
              <SummaryItem label="Last synced" caption={`Latest transaction ${formatDate(sync.last_transaction_date)}`}>{whenOrNever(sync.last_synced_at)}</SummaryItem>
              <SummaryItem
                label="Latest statement"
                caption={statement && <>Ending {formatDate(statement.statement_end_date)}{statement.payment_due_date && <><br />Due {formatDate(statement.payment_due_date)}{statement.minimum_payment && ` · min ${formatMoney(statement.minimum_payment)}`}</>}</>}
              >
                {statement ? <span className="num">{formatMoney(statement.statement_ending_balance)}</span> : <span className="font-normal text-muted-foreground">None entered</span>}
              </SummaryItem>
              <SummaryItem label="Books vs. statement" caption={statement && `Books show ${formatMoney(sync.book_balance_at_statement_date)} on that date`}>
                {statement
                  ? <span className={cn("num", matches ? "text-success" : "text-warning")}>{matches ? "Matches" : formatMoney(difference)}</span>
                  : <span className="font-normal text-muted-foreground">—</span>}
              </SummaryItem>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

function StatementForm({ accountId, isCard, onSaved }) {
  const { notify } = useApp();
  const empty = { statement_end_date: "", statement_ending_balance: "", payment_due_date: "", minimum_payment: "" };
  const [values, setValues] = useState(empty);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const submit = async (event) => {
    event.preventDefault(); setSaving(true); setErrors({});
    try { const response = await api(`/api/accounts/${accountId}/statements/`, { method: "POST", body: values }); onSaved(response.sync); setValues(empty); notify("Statement balance saved."); }
    catch (error) { setErrors({ ...(error.fields || {}), __all__: error.message }); }
    finally { setSaving(false); }
  };
  const set = (key) => (value) => setValues({ ...values, [key]: value });
  return (
    <form onSubmit={submit}>
      <Card>
        <CardHeader title="Statement balance" description="Enter a statement to check the books against it." />
        <CardContent className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
          {errors.__all__ && <Callout tone="danger" className="sm:col-span-2 xl:col-span-1">{errors.__all__}</Callout>}
          <Field label="Statement end date" required error={fieldError(errors, "statement_end_date")}>
            <DatePicker value={values.statement_end_date} onChange={set("statement_end_date")} />
          </Field>
          <Field label={isCard ? "Ending balance owed" : "Ending balance"} required error={fieldError(errors, "statement_ending_balance")}>
            <Input inputMode="decimal" className="num" value={values.statement_ending_balance} onChange={(event) => set("statement_ending_balance")(event.target.value)} />
          </Field>
          {isCard && (
            <Field label="Payment due date" optional error={fieldError(errors, "payment_due_date")}>
              <DatePicker clearable value={values.payment_due_date} onChange={set("payment_due_date")} />
            </Field>
          )}
          {isCard && (
            <Field label="Minimum payment" optional error={fieldError(errors, "minimum_payment")}>
              <Input inputMode="decimal" className="num" value={values.minimum_payment} onChange={(event) => set("minimum_payment")(event.target.value)} />
            </Field>
          )}
        </CardContent>
        <CardFooter className="justify-end">
          <Button type="submit" loading={saving}>Save statement</Button>
        </CardFooter>
      </Card>
    </form>
  );
}

function ReminderPanel({ accountId, initial, canEdit, isAdmin }) {
  const { notify } = useApp();
  const channels = useApiData("/api/notifications/channels/", []);
  const [reminder, setReminder] = useState(initial);
  const fromReminder = (item) => ({ is_active: item ? item.is_active : true, due_day: item?.due_day ?? "", days_before: item ? item.days_before.join(", ") : "3, 1", remind_at: item?.remind_at || "09:00", channels: item?.channels || [] });
  const [values, setValues] = useState(fromReminder(initial));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (!initial && channels.data?.channels.length === 1 && !values.channels.length) setValues((current) => ({ ...current, channels: [channels.data.channels[0].id] })); }, [channels.data]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleChannel = (id) => setValues({ ...values, channels: values.channels.includes(id) ? values.channels.filter((item) => item !== id) : [...values.channels, id] });
  const submit = async (event) => {
    event.preventDefault(); setSaving(true); setErrors({});
    try { const response = await api(`/api/accounts/${accountId}/reminder/`, { method: "POST", body: values }); setReminder(response.reminder); setValues(fromReminder(response.reminder)); notify("Payment reminder saved."); }
    catch (failure) { setErrors({ ...(failure.fields || {}), __all__: failure.message }); }
    finally { setSaving(false); }
  };
  const available = channels.data?.channels || [];
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });

  const body = (
    <>
      <CardContent className="space-y-4">
        {channels.data && <SchedulerStatus scheduler={channels.data.scheduler} />}
        {reminder?.upcoming?.length > 0 && (
          <div>
            <p className="mb-1.5 text-[13px] font-medium text-muted-foreground">Next reminders</p>
            <ul className="space-y-1 text-sm">
              {reminder.upcoming.map((item) => (
                <li key={`${item.due_date}-${item.days_before}`}>
                  <span className="font-medium">{formatDateTime(item.send_at)}</span>
                  <span className="text-muted-foreground"> · {item.days_before === 0 ? "on" : `${plural(item.days_before, "day")} before`} the {formatDate(item.due_date)} due date{item.source === "statement" ? " (from statement)" : ""}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {reminder?.is_active && reminder.upcoming?.length === 0 && <Callout tone="info">No due dates in the next 75 days. Set a due day, or enter the next statement with its payment due date.</Callout>}
        {canEdit && (
          <>
            {errors.__all__ && <Callout tone="danger">{errors.__all__}</Callout>}
            {channels.data && available.length === 0 && (
              <Callout tone="warning">
                {isAdmin ? <>Add a Discord, Slack, or ntfy channel in <Link to="/settings/notifications/" className="font-medium text-primary hover:underline">Notification settings</Link> first.</> : "Ask an administrator to add a notification channel first."}
              </Callout>
            )}
            <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-1">
              <Field label="Due day of month" optional hint="Leave blank to use statement due dates only. 31 means the last day. A statement's due date replaces this for its month." error={fieldError(errors, "due_day")}>
                <Input type="number" min={1} max={31} className="num" value={values.due_day} onChange={set("due_day")} />
              </Field>
              <Field label="Days before" required hint="For example 5, 1. Use 0 for the due date itself." error={fieldError(errors, "days_before")}>
                <Input value={values.days_before} onChange={set("days_before")} />
              </Field>
              <Field label="Time" required error={fieldError(errors, "remind_at")}>
                <Input type="time" className="num" value={values.remind_at} onChange={set("remind_at")} />
              </Field>
            </div>
            {available.length > 0 && (
              <fieldset>
                <legend className="mb-2 text-sm font-medium">Send to</legend>
                <div className="space-y-2">
                  {available.map((channel) => (
                    <CheckboxField
                      key={channel.id}
                      label={channel.name}
                      description={`${channel.kind_label}${channel.is_active ? "" : " · off"}`}
                      checked={values.channels.includes(channel.id)}
                      onCheckedChange={() => toggleChannel(channel.id)}
                    />
                  ))}
                </div>
                {fieldError(errors, "channels") && <p className="mt-1.5 text-[13px] text-danger">{fieldError(errors, "channels")}</p>}
              </fieldset>
            )}
            <SwitchField label="Send reminders" checked={values.is_active} onCheckedChange={(checked) => setValues({ ...values, is_active: checked })} />
          </>
        )}
        {reminder?.recent?.length > 0 && (
          <div>
            {canEdit && <Separator className="mb-4" />}
            <p className="mb-1.5 text-[13px] font-medium text-muted-foreground">Recent deliveries</p>
            <ul className="space-y-1 text-[13px]">
              {reminder.recent.map((item) => (
                <li key={item.id} className={item.status === "failed" ? "text-danger" : "text-muted-foreground"}>
                  {formatDateTime(item.at)} · {item.channel} · {item.status_label} for the {formatDate(item.due_date)} due date{item.error && item.status === "failed" ? ` — ${item.error}` : ""}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
      {canEdit && <CardFooter className="justify-end"><Button type="submit" variant="primary" loading={saving}>Save reminder</Button></CardFooter>}
    </>
  );

  return (
    <Card>
      <CardHeader title="Payment reminders" description="Get a reminder before this card's payment is due." />
      {canEdit ? <form onSubmit={submit}>{body}</form> : body}
    </Card>
  );
}

const IMPORT_STATUS = { ok: ["Up to date", "success"], due: ["Import due", "warning"], overdue: ["Import overdue", "danger"] };

function ImportReminderPanel({ accountId, initial, canEdit }) {
  const { notify } = useApp();
  const [reminder, setReminder] = useState(initial);
  const fromReminder = (item) => ({ reminder_enabled: item.reminder_enabled, schedule: item.schedule, day_of_month: item.day_of_month ?? "", every_days: item.every_days ?? 30, grace_days: item.grace_days });
  const [values, setValues] = useState(fromReminder(initial));
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const submit = async (event) => {
    event.preventDefault(); setSaving(true); setErrors({});
    try { const response = await api(`/api/accounts/${accountId}/import-reminder/`, { method: "POST", body: values }); setReminder(response.import_reminder); setValues(fromReminder(response.import_reminder)); notify("Import reminder saved."); }
    catch (failure) { setErrors({ ...(failure.fields || {}), __all__: failure.message }); }
    finally { setSaving(false); }
  };
  const current = reminder.current;
  const [statusLabel, statusTone] = IMPORT_STATUS[current?.status] || ["Off", "neutral"];
  const monthly = values.schedule === "monthly";
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });

  const body = (
    <>
      <CardContent className="space-y-4">
        {current && (
          <p className="text-sm text-foreground">
            {current.due_date ? `${current.status === "ok" ? "Next statement expected" : "Statement expected"} ${formatDate(current.due_date)}.` : "Never imported, so it's due now."}
            {current.status !== "ok" && current.suggested_start_date && <span className="text-muted-foreground"> Download from {formatDate(current.suggested_start_date)}.</span>}
          </p>
        )}
        {canEdit && (
          <>
            {errors.__all__ && <Callout tone="danger">{errors.__all__}</Callout>}
            <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-1">
              <Field label="Schedule">
                <Select value={values.schedule} onChange={set("schedule")}>
                  <option value="monthly">Monthly</option>
                  <option value="every_n_days">Every N days</option>
                </Select>
              </Field>
              {monthly
                ? (
                  <Field label="Day of month" required hint="Usually the day after the statement closes. 31 means the last day." error={fieldError(errors, "day_of_month")}>
                    <Input type="number" min={1} max={31} className="num" value={values.day_of_month} onChange={set("day_of_month")} />
                  </Field>
                ) : (
                  <Field label="Days since last import" required error={fieldError(errors, "every_days")}>
                    <Input type="number" min={1} max={365} className="num" value={values.every_days} onChange={set("every_days")} />
                  </Field>
                )}
              <Field label="Grace days" required hint="Before it shows as overdue." error={fieldError(errors, "grace_days")}>
                <Input type="number" min={0} max={60} className="num" value={values.grace_days} onChange={set("grace_days")} />
              </Field>
            </div>
            <SwitchField label="Remind me to import" checked={values.reminder_enabled} onCheckedChange={(checked) => setValues({ ...values, reminder_enabled: checked })} />
          </>
        )}
      </CardContent>
      {canEdit && <CardFooter className="justify-end"><Button type="submit" variant="primary" loading={saving}>Save reminder</Button></CardFooter>}
    </>
  );

  return (
    <Card>
      <CardHeader
        title="Import reminders"
        description="Flags this account on the dashboard when a statement is waiting to be imported."
        action={<Badge tone={statusTone} dot={current?.status && current.status !== "ok"}>{statusLabel}</Badge>}
      />
      {canEdit ? <form onSubmit={submit}>{body}</form> : body}
    </Card>
  );
}

export function AccountForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const location = useLocation();
  const { options, refreshOptions, notify } = useApp();
  const detail = useApiData(editing ? `/api/accounts/${id}/` : null, [id]);
  const requested = new URLSearchParams(location.search).get("subtype") || "";
  const seeded = subtypeTypes[requested] ? { type: subtypeTypes[requested], subtype: requested } : { type: "asset", subtype: "bank" };
  const [values, setValues] = useState({ code: "", name: "", description: "", is_active: true, ...seeded });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (editing && detail.data?.account) { const account = detail.data.account; setValues({ code: account.code, name: account.name, type: account.type, subtype: account.subtype, description: account.description, is_active: account.is_active }); } }, [editing, detail.data]);
  const accountName = detail.data?.account.name;
  const crumbs = [{ label: "Accounts", to: "/accounts/" }, ...(editing ? [{ label: accountName || "Account", to: `/accounts/${id}/` }, { label: "Edit" }] : [{ label: "New account" }])];
  if (editing && detail.loading) return <Page title="Edit account" crumbs={crumbs} width="narrow"><LoadingState rows={4} /></Page>;
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const submit = async (event) => { event.preventDefault(); setSaving(true); setErrors({}); try { const response = await api(editing ? `/api/accounts/${id}/` : "/api/accounts/", { method: "POST", body: values }); await refreshOptions(); notify(`Account ${editing ? "updated" : "created"}.`); navigate(`/accounts/${response.account.id || id}/`); } catch (error) { setErrors({ ...(error.fields || {}), __all__: error.message }); } finally { setSaving(false); } };
  const subtypes = options?.choices.account_subtypes.filter((item) => subtypeTypes[item.value] === values.type) || [];
  const changeType = (event) => {
    const type = event.target.value;
    const first = options?.choices.account_subtypes.find((item) => subtypeTypes[item.value] === type);
    setValues({ ...values, type, subtype: first?.value || "" });
  };
  return (
    <Page title={editing ? `Edit ${accountName || "account"}` : "New account"} crumbs={crumbs} width="narrow">
      <form onSubmit={submit}>
        <Card>
          <CardContent className="grid gap-4 pt-5 sm:grid-cols-2">
            {errors.__all__ && <Callout tone="danger" className="sm:col-span-2">{errors.__all__}</Callout>}
            <Field label="Code" required error={fieldError(errors, "code")}>
              <Input className="num" value={values.code} onChange={set("code")} />
            </Field>
            <Field label="Name" required error={fieldError(errors, "name")}>
              <Input value={values.name} onChange={set("name")} />
            </Field>
            <Field label="Type" required error={fieldError(errors, "type")}>
              <Select value={values.type} onChange={changeType}>
                {options?.choices.account_types.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </Select>
            </Field>
            <Field label="Subtype" error={fieldError(errors, "subtype")}>
              <Select value={values.subtype} onChange={set("subtype")}>
                <option value="">No subtype</option>
                {subtypes.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </Select>
            </Field>
            <Field label="Description" optional className="sm:col-span-2" error={fieldError(errors, "description")}>
              <Textarea rows={3} value={values.description} onChange={set("description")} />
            </Field>
            <SwitchField
              className="sm:col-span-2"
              label="Active account"
              checked={values.is_active}
              onCheckedChange={(checked) => setValues({ ...values, is_active: checked })}
            />
          </CardContent>
          <CardFooter className="justify-end">
            <Button asChild><Link to={editing ? `/accounts/${id}/` : "/accounts/"}>Cancel</Link></Button>
            <Button type="submit" variant="primary" loading={saving}>Save account</Button>
          </CardFooter>
        </Card>
      </form>
    </Page>
  );
}
