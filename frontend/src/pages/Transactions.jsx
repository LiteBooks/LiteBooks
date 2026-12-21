import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeftRight, History, Paperclip, Pencil, Plus, RotateCcw, Rows3, Trash2, X } from "lucide-react";
import { api, formDataFrom } from "../api";
import { ErrorState, fieldError, formatDate, formatDateTime, formatMoney, LoadingState, localToday, Money, useApiData } from "../components/Common";
import { useApp } from "../context";
import { cn } from "@/lib/utils";
import { easeOut } from "@/lib/motion";
import {
  Badge, Button, Callout, Card, CardContent, CardHeader, Combobox, ConfirmDialog, DataTable, DatePicker,
  DescriptionList, EmptyState, Field, FooterCell, Input, MenuItem, MenuSeparator, Page,
  SearchInput, Section, Select, Textarea, Toolbar, Tooltip,
} from "@/components/ui";

const blankLine = () => ({ account_id: "", description: "", debit: "", credit: "", owner_id: "" });
const blankFilters = { q: "", account: "", source: "", start: "", end: "", deleted: "" };

function accountOptions(accounts) {
  return accounts.map((item) => ({ value: String(item.id), label: `${item.code} · ${item.name}`, group: item.type_label }));
}

/** Deletes one entry, or several selected entries with one shared reason. */
function DeleteDialog({ entries, onClose, onDeleted }) {
  const { refreshOptions, notify } = useApp();
  const [reason, setReason] = useState("");
  const [deleting, setDeleting] = useState(false);
  const many = entries.length > 1;
  const remove = async () => {
    setDeleting(true);
    let done = 0;
    try {
      for (const entry of entries) { await api(`/api/transactions/${entry.id}/`, { method: "DELETE", body: { reason } }); done += 1; }
      notify(many ? `${done} transactions deleted.` : `Transaction ${entries[0].number} deleted.`);
      onClose();
    } catch (error) {
      notify(done ? `${done} deleted, then: ${error.message}` : error.message, "error");
    } finally {
      setDeleting(false);
      if (done) { await refreshOptions(); await onDeleted(); }
    }
  };
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={many ? `Delete ${entries.length} transactions?` : `Delete ${entries[0].number}?`}
      description={`${many ? "They stop" : "It stops"} counting towards every balance and report. ${many ? "The entries stay" : "The entry stays"} in the change history and can be restored.`}
      confirmLabel={many ? `Delete ${entries.length} transactions` : "Delete transaction"}
      loading={deleting}
      onConfirm={remove}
    >
      <Field label="Reason" optional hint="Stored with the deletion in the audit history.">
        <Input value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
    </ConfirmDialog>
  );
}

/** Restores deleted entries, one request each. */
async function restoreEntries(entries, { notify, refreshOptions }) {
  let done = 0;
  try {
    for (const entry of entries) { await api(`/api/transactions/${entry.id}/restore/`, { method: "POST" }); done += 1; }
    notify(entries.length > 1 ? `${done} transactions restored.` : `Transaction ${entries[0].number} restored.`);
  } catch (error) {
    notify(done ? `${done} restored, then: ${error.message}` : error.message, "error");
  }
  if (done) await refreshOptions();
  return done;
}

function toQuery(filters) {
  const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
  return params.toString() ? `?${params}` : "";
}

export function TransactionsList() {
  const app = useApp();
  const { session, options } = app;
  const navigate = useNavigate();
  const location = useLocation();
  const initial = useMemo(() => new URLSearchParams(location.search), []);
  const [filters, setFilters] = useState({ q: initial.get("q") || "", account: initial.get("account") || "", source: initial.get("source") || "", start: initial.get("start") || "", end: initial.get("end") || "", deleted: initial.get("deleted") || "" });
  const [query, setQuery] = useState(location.search);
  const { data, loading, error, reload } = useApiData(`/api/transactions/${query}`, [query]);
  const [confirm, setConfirm] = useState(null);
  const restore = async (entries) => { if (await restoreEntries(entries, app)) await reload(); };
  // Filters apply as they change; typing in search waits for a pause.
  useEffect(() => {
    const value = toQuery(filters);
    if (value === query) return undefined;
    const timer = setTimeout(() => {
      history.replaceState({}, "", `/transactions/${value}`);
      setQuery(value);
    }, 250);
    return () => clearTimeout(timer);
  }, [filters]);
  const set = (key) => (value) => setFilters((current) => ({ ...current, [key]: value }));
  const filtered = Object.values(filters).some(Boolean);
  const canEdit = session.permissions.edit_books;
  const accounts = useMemo(() => accountOptions(options?.accounts || []), [options]);

  return (
    <Page
      title="Transactions"
      description="Every entry in the general journal."
      actions={canEdit && <>
        <Button asChild><Link to="/transactions/new/split/"><Rows3 />Split entry</Link></Button>
        <Button asChild variant="primary"><Link to="/transactions/new/"><Plus />New transaction</Link></Button>
      </>}
    >
      <Toolbar end={filtered && <Button variant="ghost" size="sm" onClick={() => setFilters(blankFilters)}><X />Clear filters</Button>}>
        <SearchInput value={filters.q} onChange={set("q")} placeholder="Number, description, or contact" aria-label="Search transactions" className="sm:w-64" />
        <Combobox options={accounts} value={filters.account} onChange={set("account")} placeholder="All accounts" searchPlaceholder="Search accounts…" allowClear clearLabel="All accounts" aria-label="Account" className="w-full sm:w-56" />
        <div className="w-full sm:w-40">
          <Select aria-label="Source" value={filters.source} onChange={(event) => set("source")(event.target.value)}>
            <option value="">All sources</option>
            {options?.choices.entry_sources.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </Select>
        </div>
        <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
          <DatePicker value={filters.start} onChange={set("start")} placeholder="From" clearable aria-label="From date" className="sm:w-40" />
          <DatePicker value={filters.end} onChange={set("end")} placeholder="Through" clearable aria-label="Through date" className="sm:w-40" />
        </div>
        <div className="w-full sm:w-40">
          <Select aria-label="Deleted transactions" value={filters.deleted} onChange={(event) => set("deleted")(event.target.value)}>
            <option value="">Hide deleted</option>
            <option value="only">Deleted only</option>
            <option value="all">Include deleted</option>
          </Select>
        </div>
      </Toolbar>

      {loading && !data ? <LoadingState /> : error ? <ErrorState error={error} /> : (
        <DataTable
          className={cn("transition-opacity", loading && "opacity-60")}
          rows={data.entries}
          rowHref={(row) => `/transactions/${row.id}/`}
          rowLabel={(row) => row.number}
          rowActions={canEdit ? (row) => (
            <>
              {row.can_edit && <MenuItem icon={Pencil} onSelect={() => navigate(row.edit_url)}>{row.source === "general" ? "Edit transaction" : `Edit ${row.source_label.toLowerCase()}`}</MenuItem>}
              {row.is_deleted && <MenuItem icon={RotateCcw} onSelect={() => restore([row])}>Restore</MenuItem>}
              {row.can_edit && row.can_delete && <MenuSeparator />}
              {row.can_delete && <MenuItem icon={Trash2} tone="danger" onSelect={() => setConfirm([row])}>Delete</MenuItem>}
            </>
          ) : undefined}
          batchActions={canEdit ? (rows) => {
            const deletable = rows.filter((row) => row.can_delete);
            const restorable = rows.filter((row) => row.is_deleted);
            return (
              <>
                {restorable.length > 0 && <Button size="sm" variant="ghost" onClick={() => restore(restorable)}><RotateCcw />Restore{restorable.length !== rows.length ? ` ${restorable.length}` : ""}</Button>}
                <Button size="sm" variant="danger-ghost" disabled={!deletable.length} onClick={() => setConfirm(deletable)}><Trash2 />Delete{deletable.length && deletable.length !== rows.length ? ` ${deletable.length}` : ""}</Button>
              </>
            );
          } : undefined}
          empty={filtered
            ? <EmptyState icon={ArrowLeftRight} title="No matching transactions" description="Try a different search or clear the filters." action={<Button size="sm" onClick={() => setFilters(blankFilters)}>Clear filters</Button>} />
            : <EmptyState icon={ArrowLeftRight} title="No transactions yet" description="Record your first transaction or import a bank statement." action={canEdit && <Button asChild variant="primary" size="sm"><Link to="/transactions/new/">New transaction</Link></Button>} />}
          columns={[
            { key: "date", label: "Date", render: (row) => <span className="whitespace-nowrap text-muted-foreground">{formatDate(row.date)}</span> },
            {
              key: "number", label: "Entry", render: (row) => (
                <div className="whitespace-nowrap">
                  <Link to={`/transactions/${row.id}/`} className="font-medium text-foreground hover:text-primary">{row.number}</Link>
                  {row.is_deleted && <Badge tone="danger" className="ml-2">Deleted</Badge>}
                  {row.version > 1 && <p className="text-xs text-muted-foreground">Version {row.version}</p>}
                </div>
              ),
            },
            {
              key: "description", label: "Description", className: "min-w-[14rem] max-w-[24rem]", render: (row) => (
                <div className="min-w-0">
                  <p className="truncate">{row.description}</p>
                  <p className="truncate text-[13px] text-muted-foreground">
                    {[row.contact?.name, row.linked_entry && `Linked to ${row.linked_entry.number}`].filter(Boolean).join(" · ") || row.source_label}
                  </p>
                </div>
              ),
            },
            {
              key: "accounts", label: "Accounts", headerClassName: "hidden xl:table-cell", className: "hidden xl:table-cell max-w-[16rem]",
              render: (row) => <div className="text-[13px] text-muted-foreground">{row.accounts.map((name, index) => <p key={`${name}-${index}`} className="truncate">{name}</p>)}</div>,
            },
            { key: "source", label: "Source", headerClassName: "hidden xl:table-cell", className: "hidden xl:table-cell whitespace-nowrap text-muted-foreground", render: (row) => row.source_label },
            { key: "total", label: "Amount", align: "right", render: (row) => <Money value={row.total} className={cn("font-medium", row.is_deleted && "text-subtle-foreground line-through")} /> },

          ]}
        />
      )}
      {confirm && <DeleteDialog entries={confirm} onClose={() => setConfirm(null)} onDeleted={reload} />}
    </Page>
  );
}

export function TransactionDetail() {
  const { id } = useParams();
  const { session, refreshOptions, notify } = useApp();
  const { data, loading, error, reload } = useApiData(`/api/transactions/${id}/`, [id]);
  const [confirm, setConfirm] = useState(false);
  const [restoring, setRestoring] = useState(false);
  if (loading && !data) return <Page title="Transaction" crumbs={[{ label: "Transactions", to: "/transactions/" }, { label: "Loading…" }]}><LoadingState rows={4} /></Page>;
  if (error) return <Page title="Transaction" crumbs={[{ label: "Transactions", to: "/transactions/" }, { label: "Unavailable" }]}><ErrorState error={error} /></Page>;
  const entry = data.entry;
  const restore = async () => {
    setRestoring(true);
    try {
      await api(`/api/transactions/${entry.id}/restore/`, { method: "POST" });
      await refreshOptions();
      notify(`Transaction ${entry.number} restored.`);
      await reload();
    } catch (restoreError) { notify(restoreError.message, "error"); } finally { setRestoring(false); }
  };
  const totals = entry.lines.reduce((sum, line) => ({ debit: sum.debit + Number(line.debit || 0), credit: sum.credit + Number(line.credit || 0) }), { debit: 0, credit: 0 });
  const canEdit = session.permissions.edit_books;

  return (
    <Page
      title={entry.number}
      description={entry.description}
      meta={<>
        <span>{entry.source_label}</span>
        <span aria-hidden="true" className="text-subtle-foreground">·</span>
        {entry.is_deleted ? <Badge tone="danger" dot>{entry.status_label}</Badge> : <span>{entry.status_label}</span>}
      </>}
      crumbs={[{ label: "Transactions", to: "/transactions/" }, { label: entry.number }]}
      actions={canEdit && <>
        {entry.can_delete && <Button variant="danger-ghost" onClick={() => setConfirm(true)}><Trash2 />Delete</Button>}
        {entry.can_edit && <Button asChild><Link to={entry.edit_url}><Pencil />{entry.source === "general" ? "Edit transaction" : `Edit ${entry.source_label.toLowerCase()}`}</Link></Button>}
        {entry.is_deleted && <Button variant="primary" loading={restoring} onClick={restore}><RotateCcw />Restore</Button>}
      </>}
    >
      <div className="space-y-6">
        {entry.is_deleted && (
          <Callout tone="warning" title={`Deleted${entry.deleted_by ? ` by ${entry.deleted_by}` : ""} on ${formatDateTime(entry.deleted_at)}`}>
            It is kept for the record but no longer affects any balance or report.
            {entry.deleted_reason && <span className="mt-1 block">Reason: {entry.deleted_reason}</span>}
          </Callout>
        )}

        <Card>
          <CardContent className="pt-5">
            <DescriptionList columns={4} items={[
              ["Date", formatDate(entry.date, { month: "long", day: "numeric", year: "numeric" })],
              ["Contact", entry.contact?.name || "—"],
              ["Version", entry.version],
              ["Created by", entry.created_by],
              entry.linked_entry && ["Linked entry", <Link key="linked" to={`/transactions/${entry.linked_entry.id}/`} className="text-primary hover:underline">{entry.linked_entry.number}</Link>],
            ]} />
            {entry.memo && (
              <div className="mt-5 border-t border-border pt-4">
                <p className="text-[13px] text-muted-foreground">Memo</p>
                <p className="mt-0.5 text-sm whitespace-pre-wrap text-foreground">{entry.memo}</p>
              </div>
            )}
          </CardContent>
        </Card>

        <Section title="Journal entry">
          <DataTable
            rows={entry.lines}
            getKey={(row) => row.id ?? `${row.account.id}-${row.debit}-${row.credit}-${row.description}`}
            columns={[
              { key: "account", label: "Account", className: "min-w-[12rem]", render: (row) => <Link to={`/accounts/${row.account.id}/`} className="font-medium hover:text-primary">{row.account.display_name}</Link> },
              { key: "description", label: "Description", headerClassName: "hidden md:table-cell", className: "hidden md:table-cell text-muted-foreground", render: (row) => row.description || "—" },
              { key: "owner", label: "Owner", headerClassName: "hidden md:table-cell", className: "hidden md:table-cell text-muted-foreground", render: (row) => row.owner?.name || "—" },
              { key: "debit", label: "Debit", align: "right", render: (row) => Number(row.debit) ? <Money value={row.debit} /> : <span className="text-subtle-foreground">—</span> },
              { key: "credit", label: "Credit", align: "right", render: (row) => Number(row.credit) ? <Money value={row.credit} /> : <span className="text-subtle-foreground">—</span> },
            ]}
            footer={
              <tr>
                <FooterCell>Total</FooterCell>
                <FooterCell className="hidden md:table-cell" />
                <FooterCell className="hidden md:table-cell" />
                <FooterCell align="right">{formatMoney(totals.debit)}</FooterCell>
                <FooterCell align="right">{formatMoney(totals.credit)}</FooterCell>
              </tr>
            }
          />
        </Section>

        {entry.attachments.length > 0 && (
          <Section title="Attachments">
            <div className="flex flex-wrap gap-2">
              {entry.attachments.map((item) => <Button key={item.id} asChild><a href={item.download_url}><Paperclip />{item.name}</a></Button>)}
            </div>
          </Section>
        )}

        {data.audits.length > 0 && (
          <Section title="Change history">
            <Card>
              <ul className="divide-y divide-border">
                {data.audits.map((item) => (
                  <li key={item.id} className="flex flex-col gap-0.5 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <span className="flex items-center gap-2.5 text-sm font-medium"><History className="size-4 text-subtle-foreground" />{item.action.charAt(0).toUpperCase() + item.action.slice(1)}</span>
                    <span className="text-[13px] text-muted-foreground sm:pl-4">{formatDateTime(item.created_at)} by {item.actor}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </Section>
        )}
      </div>
      {confirm && <DeleteDialog entries={[entry]} onClose={() => setConfirm(false)} onDeleted={reload} />}
    </Page>
  );
}

/** The split-entry editor: a grid of journal lines with a live balance check. */
function LinesEditor({ lines, onChange, accounts, owners, error }) {
  const setLine = (index, key, value) => onChange(lines.map((line, lineIndex) => lineIndex === index ? { ...line, [key]: value } : line));
  const remove = (index) => onChange(lines.filter((_, lineIndex) => lineIndex !== index));
  const debit = lines.reduce((sum, line) => sum + Number(line.debit || 0), 0);
  const credit = lines.reduce((sum, line) => sum + Number(line.credit || 0), 0);
  const difference = Math.round((debit - credit) * 100) / 100;
  const balanced = difference === 0 && debit > 0;
  const grid = "xl:grid xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1.2fr)_minmax(0,1fr)_7.5rem_7.5rem_2rem] xl:items-center xl:gap-2";

  return (
    <div>
      <div className={cn("hidden px-5 pb-2 text-[13px] font-medium text-muted-foreground", grid)}>
        <span>Account</span><span>Description</span><span>Owner</span><span className="text-right">Debit</span><span className="text-right">Credit</span><span />
      </div>
      <ul className="divide-y divide-border border-y border-border">
        <AnimatePresence initial={false}>
          {lines.map((line, index) => (
            <motion.li
              key={line.key}
              layout="position"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto", transition: { duration: 0.22, ease: easeOut } }}
              exit={{ opacity: 0, height: 0, transition: { duration: 0.16 } }}
              className="overflow-hidden"
            >
              <div className={cn("grid grid-cols-2 gap-2 px-5 py-3 xl:py-2", grid)}>
                <div className="col-span-2 xl:col-span-1">
                  <Combobox options={accounts} value={line.account_id === "" ? "" : String(line.account_id)} onChange={(value) => setLine(index, "account_id", value)} placeholder="Choose account" searchPlaceholder="Search accounts…" aria-label={`Line ${index + 1} account`} />
                </div>
                <Input className="col-span-2 xl:col-span-1" value={line.description} onChange={(event) => setLine(index, "description", event.target.value)} placeholder="Description" aria-label={`Line ${index + 1} description`} />
                <div className="col-span-2 xl:col-span-1">
                  <Combobox options={owners} value={line.owner_id === "" ? "" : String(line.owner_id)} onChange={(value) => setLine(index, "owner_id", value)} placeholder="No owner" searchPlaceholder="Search owners…" allowClear clearLabel="No owner" emptyText="No owners" aria-label={`Line ${index + 1} owner`} />
                </div>
                <Input type="number" min={0} step={0.01} inputMode="decimal" className="num text-right" value={line.debit} onChange={(event) => setLine(index, "debit", event.target.value)} placeholder="Debit" aria-label={`Line ${index + 1} debit`} />
                <Input type="number" min={0} step={0.01} inputMode="decimal" className="num text-right" value={line.credit} onChange={(event) => setLine(index, "credit", event.target.value)} placeholder="Credit" aria-label={`Line ${index + 1} credit`} />
                <div className="col-span-2 flex justify-end xl:col-span-1">
                  <Tooltip content="Remove line">
                    <span>
                      <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove line ${index + 1}`} disabled={lines.length <= 2} onClick={() => remove(index)}><X /></Button>
                    </span>
                  </Tooltip>
                </div>
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      <div className={cn("flex flex-col gap-3 bg-surface-2/50 px-5 py-3 sm:flex-row sm:items-center", grid)}>
        <div className="xl:col-span-3 flex flex-wrap items-center gap-3">
          <Button type="button" size="sm" onClick={() => onChange([...lines, { ...blankLine(), key: nextKey() }])}><Plus />Add line</Button>
          {balanced
            ? <Badge tone="success" dot>Balanced</Badge>
            : <Badge tone="danger" dot>{debit === 0 && credit === 0 ? "Enter amounts" : `Out of balance by ${formatMoney(Math.abs(difference))}`}</Badge>}
        </div>
        <div className="flex justify-between gap-4 text-sm font-semibold sm:ml-auto sm:justify-end xl:contents">
          <span className="num text-right"><span className="mr-2 font-normal text-muted-foreground xl:hidden">Debits</span>{formatMoney(debit)}</span>
          <span className="num text-right"><span className="mr-2 font-normal text-muted-foreground xl:hidden">Credits</span>{formatMoney(credit)}</span>
          <span className="hidden xl:block" />
        </div>
      </div>
      {error && <p className="px-5 pt-2 text-[13px] text-danger">{error}</p>}
    </div>
  );
}

let lineKey = 0;
const nextKey = () => `line-${++lineKey}`;
const keyed = (line) => ({ ...line, key: nextKey() });
const unkeyed = (lines) => lines.map(({ key, ...line }) => line);

export function TransactionForm() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { options, refreshOptions, notify } = useApp();
  const editing = Boolean(id);
  const split = editing || location.pathname.includes("/split/");
  const detail = useApiData(editing ? `/api/transactions/${id}/` : null, [id]);
  const params = new URLSearchParams(location.search);
  const [values, setValues] = useState({ mode: split ? "split" : "quick", date: localToday(), description: "", amount: "", debit_account_id: params.get("side") === "debit" ? params.get("account") || "" : "", credit_account_id: params.get("side") === "credit" ? params.get("account") || "" : "", contact_id: "", linked_entry_id: "", memo: "", lines: [keyed(blankLine()), keyed(blankLine())] });
  const [file, setFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState({});
  useEffect(() => {
    if (editing && detail.data?.entry) {
      const entry = detail.data.entry;
      setValues({ mode: "split", date: entry.date, description: entry.description, amount: entry.total, debit_account_id: "", credit_account_id: "", contact_id: entry.contact?.id || "", linked_entry_id: entry.linked_entry?.id || "", memo: entry.memo, lines: entry.lines.map((line) => keyed({ account_id: line.account.id, description: line.description, debit: Number(line.debit) ? line.debit : "", credit: Number(line.credit) ? line.credit : "", owner_id: line.owner?.id || "" })) });
    }
  }, [editing, detail.data]);

  const activeAccounts = useMemo(() => accountOptions(options?.accounts.filter((item) => item.is_active) || []), [options]);
  const owners = useMemo(() => (options?.contacts.filter((item) => item.kind === "owner" && item.is_active) || []).map((item) => ({ value: String(item.id), label: item.name })), [options]);
  const contacts = useMemo(() => (options?.contacts.filter((item) => item.is_active) || []).map((item) => ({ value: String(item.id), label: item.name, group: item.kind_label })), [options]);
  const entries = useMemo(() => (options?.entries.filter((item) => String(item.id) !== String(id)) || []).map((item) => ({ value: String(item.id), label: `${item.number} · ${item.description}` })), [options, id]);

  const crumbs = [{ label: "Transactions", to: "/transactions/" }, ...(editing ? [{ label: detail.data?.entry.number || "Transaction", to: `/transactions/${id}/` }, { label: "Edit" }] : [{ label: split ? "New split entry" : "New transaction" }])];
  const title = editing ? `Edit ${detail.data?.entry.number || "transaction"}` : split ? "New split transaction" : "New transaction";
  if (editing && detail.loading) return <Page title="Edit transaction" crumbs={crumbs} width="medium"><LoadingState rows={4} /></Page>;

  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const setValue = (key) => (value) => setValues({ ...values, [key]: value });
  const submit = async (event) => {
    event.preventDefault(); setSaving(true); setErrors({});
    try {
      const data = formDataFrom({ ...values, lines: unkeyed(values.lines) }, file);
      const response = await api(editing ? `/api/transactions/${id}/` : "/api/transactions/", { method: "POST", body: data });
      await refreshOptions(); notify(`Transaction ${response.entry.number} ${editing ? "updated" : "posted"}.`); navigate(`/transactions/${response.entry.id}/`);
    } catch (error) { setErrors({ ...(error.fields || {}), __all__: error.message }); } finally { setSaving(false); }
  };

  return (
    <Page
      title={title}
      crumbs={crumbs}
      width={split ? "default" : "medium"}
      actions={!editing && <Button asChild variant="ghost"><Link to={split ? "/transactions/new/" : "/transactions/new/split/"}>{split ? "Use simple entry" : <><Rows3 />Use split entry</>}</Link></Button>}
    >
      <form onSubmit={submit} className="space-y-6">
        {errors.__all__ && <Callout tone="danger">{errors.__all__}</Callout>}
        <Card>
          <CardHeader title="Details" />
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field label="Date" required error={fieldError(errors, "date")}>
              <DatePicker required value={values.date} onChange={setValue("date")} />
            </Field>
            <Field label="Contact" optional>
              <Combobox options={contacts} value={values.contact_id === "" ? "" : String(values.contact_id)} onChange={setValue("contact_id")} placeholder="None" searchPlaceholder="Search contacts…" allowClear clearLabel="None" />
            </Field>
            <Field label="Description" required error={fieldError(errors, "description")} className="sm:col-span-2">
              <Input value={values.description} onChange={set("description")} required />
            </Field>
            {!split && <>
              <Field label="Amount" required error={fieldError(errors, "amount")}>
                <Input type="number" inputMode="decimal" min={0.01} step={0.01} className="num" value={values.amount} onChange={set("amount")} required />
              </Field>
              <div className="hidden sm:block" />
              <Field label="Debit account" required error={fieldError(errors, "debit_account_id")} hint="Where the money goes.">
                <Combobox required options={activeAccounts} value={values.debit_account_id} onChange={setValue("debit_account_id")} placeholder="Choose account" searchPlaceholder="Search accounts…" />
              </Field>
              <Field label="Credit account" required error={fieldError(errors, "credit_account_id")} hint="Where the money comes from.">
                <Combobox required options={activeAccounts} value={values.credit_account_id} onChange={setValue("credit_account_id")} placeholder="Choose account" searchPlaceholder="Search accounts…" />
              </Field>
            </>}
            <Field label="Linked entry" optional hint="Use when this settles or relates to an earlier entry.">
              <Combobox options={entries} value={values.linked_entry_id === "" ? "" : String(values.linked_entry_id)} onChange={setValue("linked_entry_id")} placeholder="None" searchPlaceholder="Search entries…" allowClear clearLabel="None" />
            </Field>
            <Field label="Memo" optional>
              <Textarea rows={2} className="min-h-9" value={values.memo} onChange={set("memo")} />
            </Field>
            <Field label="Attachment" optional hint="PDF or image." className="sm:col-span-2">
              <AttachmentPicker file={file} onChange={setFile} />
            </Field>
          </CardContent>
        </Card>

        {split && (
          <Card className="overflow-hidden">
            <CardHeader title="Journal lines" description="Debits must equal credits before the entry can post." />
            <LinesEditor lines={values.lines} onChange={(lines) => setValues((current) => ({ ...current, lines }))} accounts={activeAccounts} owners={owners} error={fieldError(errors, "lines")} />
          </Card>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button asChild><Link to={editing ? `/transactions/${id}/` : "/transactions/"}>Cancel</Link></Button>
          <Button type="submit" variant="primary" loading={saving}>{editing ? "Save changes" : "Post transaction"}</Button>
        </div>
      </form>
    </Page>
  );
}

function AttachmentPicker({ file, onChange, id, ...aria }) {
  const input = useRef(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button id={id} type="button" {...aria} onClick={() => input.current?.click()}><Paperclip />{file ? "Replace file" : "Choose file"}</Button>
      {file && (
        <span className="inline-flex min-w-0 items-center gap-1.5 rounded-md bg-accent py-1 pr-1 pl-2.5 text-sm">
          <span className="truncate">{file.name}</span>
          <button type="button" aria-label="Remove attachment" onClick={() => { onChange(null); if (input.current) input.current.value = ""; }} className="grid size-5 place-items-center rounded text-muted-foreground hover:bg-surface hover:text-foreground"><X className="size-3.5" /></button>
        </span>
      )}
      <input ref={input} hidden type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(event) => onChange(event.target.files?.[0] || null)} />
    </div>
  );
}
