import { useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Download, FileUp, HandCoins, Paperclip, Pencil, Plus, Trash2, Undo2 } from "lucide-react";
import { api } from "../api";
import { ErrorState, fieldError, formatDate, formatMoney, LoadingState, Money, plural, useApiData } from "../components/Common";
import { OwnerTabs } from "../components/SectionNav";
import { useApp } from "../context";
import { cn } from "@/lib/utils";
import {
  Badge, Button, buttonVariants, Callout, Card, CardContent, CardFooter, CardHeader, Combobox, DataTable, DatePicker, Dialog,
  EmptyState, Field, Input, Label, MenuItem, MenuSeparator, Page, Section, Select, Skeleton,
  Switch, SwitchField, Textarea, Toolbar, Tooltip,
} from "@/components/ui";

const blank = { owner_id: "", date_paid: "", vendor: "", description: "", amount: "", business_amount: "", allocation_note: "", business_purpose: "", property_stays_personal: false, category: "", receipt_url: "" };

function isPartial(full, business) {
  const total = Number(full); const part = Number(business);
  return business !== "" && business !== null && business !== undefined && Number.isFinite(total) && Number.isFinite(part) && part < total;
}

function queryString(params) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => { if (value !== "" && value !== null && value !== undefined && value !== false) search.set(key, value === true ? "1" : value); });
  const text = search.toString();
  return text ? `?${text}` : "";
}

function Flags({ row, onAddReceipt }) {
  return (
    <div className="flex flex-wrap gap-1">
      {row.special_window_late
        ? <Tooltip content={`Paid in the special logging window and logged after its ${formatDate(row.deadline)} deadline.`}><Badge tone="warning" tabIndex={0}>Past window deadline</Badge></Tooltip>
        : row.late && <Tooltip content={`Logged ${row.days_to_log} days after payment, after the ${formatDate(row.deadline)} deadline.`}><Badge tone="warning" tabIndex={0}>Late</Badge></Tooltip>}
      {row.approval_reminder && <Tooltip content={row.approval_note}><Badge tone="info" tabIndex={0}>$250+ review</Badge></Tooltip>}
      {!row.has_receipt && (onAddReceipt
        ? <Tooltip content="Add a receipt"><button type="button" onClick={() => onAddReceipt(row)} className="rounded-full focus-visible:outline-2 focus-visible:outline-ring"><Badge className="cursor-pointer hover:bg-border"><Paperclip />No receipt</Badge></button></Tooltip>
        : <Badge>No receipt</Badge>)}
    </div>
  );
}

/** A button-styled label around a hidden file input. */
function FileButton({ children, accept, multiple, onFiles, size = "sm" }) {
  return (
    <label className={cn(buttonVariants({ variant: "secondary", size }), "cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring")}>
      {children}
      <input type="file" className="sr-only" accept={accept} multiple={multiple} onChange={(event) => { onFiles([...event.target.files]); event.target.value = ""; }} />
    </label>
  );
}

function EntryDialog({ entry, owners, categories, onClose, onSaved }) {
  const { notify } = useApp();
  const formId = useId();
  const editing = entry !== "new";
  const [values, setValues] = useState(editing ? { ...blank, ...entry, category: entry.category || "", owner_id: entry.owner_id, business_amount: entry.business_amount === entry.amount ? "" : entry.business_amount } : blank);
  const [files, setFiles] = useState([]);
  const [receipts, setReceipts] = useState(editing ? entry.receipts : []);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const partial = isPartial(values.amount, values.business_amount);
  const submit = async (confirmDuplicate) => {
    setSaving(true); setErrors({});
    const body = new FormData();
    ["owner_id", "date_paid", "vendor", "description", "amount", "business_amount", "allocation_note", "business_purpose", "category", "receipt_url"].forEach((key) => body.append(key, values[key] ?? ""));
    body.append("property_stays_personal", values.property_stays_personal ? "true" : "false");
    if (confirmDuplicate) body.append("confirm_duplicate", "true");
    files.forEach((file) => body.append("receipts", file));
    try {
      await api(editing ? `/api/founder-expenses/${entry.id}/` : "/api/founder-expenses/", { method: "POST", body });
      notify(editing ? "Entry updated." : "Entry logged."); onSaved();
    } catch (failure) { setErrors({ ...(failure.fields || {}), __all__: failure.fields?.confirm_duplicate ? "" : failure.message }); } finally { setSaving(false); }
  };
  const save = (event) => { event.preventDefault(); submit(false); };
  const duplicate = fieldError(errors, "confirm_duplicate");
  const removeReceipt = async (receipt) => {
    try { const response = await api(`/api/founder-expenses/receipts/${receipt.id}/`, { method: "DELETE" }); setReceipts(response.entry.receipts); notify("Receipt removed."); }
    catch (failure) { notify(failure.message, "error"); }
  };
  const ownerOptions = owners.map((owner) => ({ value: String(owner.id), label: owner.name }));
  const categoryOptions = categories.map((account) => ({ value: account.code, label: `${account.code} · ${account.name}` }));

  return (
    <Dialog
      open
      onOpenChange={(next) => !next && onClose()}
      size="lg"
      title={editing ? "Edit founder expense" : "Log a founder expense"}
      description="Logging an expense here doesn't post anything to the company ledger."
      footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" form={formId} variant="primary" loading={saving}>{editing ? "Save changes" : "Log expense"}</Button></>}
    >
      <form id={formId} onSubmit={save} className="space-y-5">
        {errors.__all__ && <Callout tone="danger">{errors.__all__}</Callout>}
        {duplicate && <Callout tone="warning" action={<Button type="button" size="sm" disabled={saving} onClick={() => submit(true)}>Log anyway</Button>}>{duplicate}</Callout>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Owner who paid" error={fieldError(errors, "owner_id")}>
            <Combobox options={ownerOptions} value={values.owner_id === "" ? "" : String(values.owner_id)} onChange={(value) => setValues({ ...values, owner_id: value })} placeholder="Choose an owner" searchPlaceholder="Search owners…" />
          </Field>
          <Field label="Date paid" error={fieldError(errors, "date_paid")}>
            <DatePicker required disableFuture value={values.date_paid} onChange={(value) => setValues({ ...values, date_paid: value })} />
          </Field>
          <Field label="Vendor" error={fieldError(errors, "vendor")}>
            <Input required value={values.vendor} onChange={set("vendor")} />
          </Field>
          <Field label="Full charge" error={fieldError(errors, "amount")}>
            <Input required inputMode="decimal" className="num" placeholder="0.00" value={values.amount} onChange={set("amount")} />
          </Field>
          <Field label="Business amount" optional hint="Leave empty if all of it was for the business." error={fieldError(errors, "business_amount")}>
            <Input inputMode="decimal" className="num" placeholder={values.amount || "Same as full charge"} value={values.business_amount} onChange={set("business_amount")} />
          </Field>
          <Field
            label="Allocation note"
            optional={!partial}
            hint={partial ? "Required: how the business amount was worked out." : "Needed when the business amount is less than the full charge."}
            error={fieldError(errors, "allocation_note")}
          >
            <Input required={partial} placeholder="e.g. 50% business use" value={values.allocation_note} onChange={set("allocation_note")} />
          </Field>
          <Field label="Description" error={fieldError(errors, "description")} className="sm:col-span-2">
            <Input required value={values.description} onChange={set("description")} />
          </Field>
          <Field label="Business purpose" error={fieldError(errors, "business_purpose")} className="sm:col-span-2">
            <Textarea required rows={2} value={values.business_purpose} onChange={set("business_purpose")} />
          </Field>
          <Field label="Category" hint="A label only; nothing is posted to this account." error={fieldError(errors, "category")}>
            <Combobox options={categoryOptions} value={values.category} onChange={(value) => setValues({ ...values, category: value })} placeholder="Uncategorized" searchPlaceholder="Search expense accounts…" allowClear clearLabel="Uncategorized" />
          </Field>
          <Field label="Receipt link" optional error={fieldError(errors, "receipt_url")}>
            <Input type="url" placeholder="https://" value={values.receipt_url} onChange={set("receipt_url")} />
          </Field>
          <SwitchField
            className="rounded-lg border border-border px-3.5 py-3 sm:col-span-2"
            label="Purchased property stays personal"
            checked={values.property_stays_personal}
            onCheckedChange={(checked) => setValues({ ...values, property_stays_personal: checked })}
          />
        </div>

        <div>
          <div className="flex items-center gap-3">
            <Label className="flex-1">Receipts</Label>
            <FileButton multiple accept="application/pdf,image/jpeg,image/png,image/webp" onFiles={(added) => setFiles([...files, ...added])}><Paperclip />Add files</FileButton>
          </div>
          {(receipts.length > 0 || files.length > 0) ? (
            <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
              {receipts.map((receipt) => (
                <li key={receipt.id} className="flex items-center gap-2.5 px-3 py-1.5 text-sm">
                  <Paperclip className="size-4 shrink-0 text-muted-foreground" />
                  <a href={receipt.download_url} className="min-w-0 flex-1 truncate text-primary hover:underline">{receipt.name}</a>
                  <Tooltip content="Remove receipt">
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${receipt.name}`} onClick={() => removeReceipt(receipt)}><Trash2 /></Button>
                  </Tooltip>
                </li>
              ))}
              {files.map((file, index) => (
                <li key={`${file.name}-${index}`} className="flex items-center gap-2.5 px-3 py-1.5 text-sm">
                  <FileUp className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{file.name}</span>
                  <span className="text-[13px] text-muted-foreground">Uploads on save</span>
                  <Tooltip content="Don't upload">
                    <Button type="button" variant="ghost" size="icon-sm" aria-label={`Don't upload ${file.name}`} onClick={() => setFiles(files.filter((_, i) => i !== index))}><Trash2 /></Button>
                  </Tooltip>
                </li>
              ))}
            </ul>
          ) : <p className="mt-1 text-[13px] text-muted-foreground">PDF, JPEG, PNG, or WebP.</p>}
          {fieldError(errors, "receipts") && <p className="mt-1.5 text-[13px] text-danger">{fieldError(errors, "receipts")}</p>}
        </div>
      </form>
    </Dialog>
  );
}

/** Withdraws one entry, or several selected entries with one shared reason. */
function WithdrawDialog({ entries, onClose, onSaved }) {
  const { notify } = useApp();
  const formId = useId();
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [entry] = entries;
  const many = entries.length > 1;
  const save = async (event) => {
    event.preventDefault(); setSaving(true); setErrors({});
    let done = 0;
    try {
      for (const item of entries) { await api(`/api/founder-expenses/${item.id}/withdraw/`, { method: "POST", body: { reason } }); done += 1; }
      notify(many ? `${plural(done, "entry", "entries")} withdrawn.` : "Entry withdrawn."); onSaved();
    } catch (failure) {
      setErrors({ ...(failure.fields || {}), __all__: done ? `${plural(done, "entry", "entries")} withdrawn, then: ${failure.message}` : failure.message });
      if (done) onSaved(true);
    } finally { setSaving(false); }
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => !next && onClose()}
      title={many ? `Withdraw ${plural(entries.length, "entry", "entries")}?` : "Withdraw this entry?"}
      description={many
        ? `They stay in the log with your reason but no longer count toward totals. This can't be undone.`
        : `${entry.vendor}, ${formatMoney(entry.amount)} paid ${formatDate(entry.date_paid)}. It stays in the log with your reason but no longer counts toward totals. This can't be undone.`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" form={formId} variant="danger" loading={saving}>Withdraw</Button></>}
    >
      <form id={formId} onSubmit={save} className="grid gap-4">
        {errors.__all__ && <Callout tone="danger">{errors.__all__}</Callout>}
        <Field label="Reason" hint={many ? "Recorded on each entry." : undefined} error={fieldError(errors, "withdrawn_reason")}>
          <Textarea required rows={2} value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
      </form>
    </Dialog>
  );
}

function ImportDialog({ onClose, onSaved }) {
  const { notify } = useApp();
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [committing, setCommitting] = useState(false);
  const send = async (commit) => {
    setBusy(true); setCommitting(commit); setError("");
    const body = new FormData(); body.append("file", file); body.append("commit", commit ? "true" : "false");
    try {
      const result = await api("/api/founder-expenses/import/", { method: "POST", body });
      setPreview(result);
      if (result.committed) { notify(result.outcome); onSaved(); }
    } catch (failure) { setError(failure.message); } finally { setBusy(false); }
  };
  const ready = preview && !preview.file_errors.length && !preview.counts.errors;
  return (
    <Dialog
      open
      onOpenChange={(next) => !next && onClose()}
      size="lg"
      className="max-w-4xl"
      title="Import founder expenses"
      description="Preview the file first. If any row has an error, nothing is imported."
      footer={<>
        <Button onClick={onClose}>{preview?.committed ? "Close" : "Cancel"}</Button>
        {!preview?.committed && <Button variant="primary" disabled={!ready || busy} loading={busy && committing} onClick={() => send(true)}>Import {ready ? plural(preview.counts.rows, "entry", "entries") : "entries"}</Button>}
      </>}
    >
      <div className="space-y-4">
        <p className="text-[13px] text-muted-foreground">
          Columns: owner email, date_paid (YYYY-MM-DD), vendor, description, amount, business_purpose, property_stays_personal (Y/N), receipt_url, and optionally business_amount and allocation_note.
        </p>
        <div className="flex flex-col gap-2 rounded-lg border border-dashed border-border-strong bg-surface-2/50 p-3 sm:flex-row sm:items-center">
          <FileButton accept=".csv,text/csv" onFiles={(chosen) => { setFile(chosen[0] || null); setPreview(null); }}><FileUp />Choose CSV</FileButton>
          <span className={cn("min-w-0 flex-1 truncate text-sm", file ? "text-foreground" : "text-muted-foreground")}>{file ? file.name : "No file chosen"}</span>
          <Button size="sm" disabled={!file || busy} loading={busy && !committing} onClick={() => send(false)}>Preview</Button>
        </div>
        {error && <Callout tone="danger">{error}</Callout>}
        {preview && (
          <Callout tone={preview.committed ? "success" : ready ? "info" : "danger"}>
            {preview.outcome}
            {preview.file_errors.map((item) => <div key={item}>{item}</div>)}
          </Callout>
        )}
        {preview?.rows.length > 0 && (
          <DataTable
            dense
            rows={preview.rows}
            getKey={(row) => row.line}
            columns={[
              { key: "line", label: "Line", className: "num text-muted-foreground" },
              { key: "owner_email", label: "Owner email", render: (row) => row.values.owner_email },
              { key: "date_paid", label: "Date paid", className: "whitespace-nowrap", render: (row) => row.values.date_paid },
              { key: "vendor", label: "Vendor", render: (row) => row.values.vendor },
              { key: "amount", label: "Amount", align: "right", render: (row) => row.values.amount },
              { key: "personal", label: "Personal", headerClassName: "hidden md:table-cell", className: "hidden md:table-cell", render: (row) => row.values.property_stays_personal },
              { key: "result", label: "Result", className: "min-w-56", render: (row) => row.errors.length
                ? row.errors.map((item) => <p key={item} className="text-danger">{item}</p>)
                : <><Badge tone="success" dot>Ready</Badge>{row.flags.map((item) => <p key={item} className="mt-0.5 text-[13px] text-muted-foreground">{item}</p>)}</> },
            ]}
          />
        )}
      </div>
    </Dialog>
  );
}

function WindowSettings({ settings, onSaved }) {
  const { notify } = useApp();
  const [values, setValues] = useState({ special_window_start: settings.special_window_start || "", special_window_end: settings.special_window_end || "", special_window_deadline: settings.special_window_deadline || "", standard_deadline_days: String(settings.standard_deadline_days ?? 30) });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const save = async (event) => {
    event.preventDefault(); setSaving(true); setErrors({});
    try { await api("/api/founder-expenses/settings/", { method: "POST", body: { special_window_start: values.special_window_start || null, special_window_end: values.special_window_end || null, special_window_deadline: values.special_window_deadline || null, standard_deadline_days: values.standard_deadline_days } }); notify("Logging deadlines saved."); onSaved(); }
    catch (failure) { setErrors({ ...(failure.fields || {}), __all__: failure.message }); } finally { setSaving(false); }
  };
  const date = (key, label) => (
    <Field label={label} error={fieldError(errors, key)}>
      <DatePicker clearable placeholder="Not set" value={values[key]} onChange={(value) => setValues({ ...values, [key]: value })} />
    </Field>
  );
  return (
    <Card>
      <form onSubmit={save}>
        <CardHeader
          title="Logging deadlines"
          description="Entries logged after their deadline are flagged, not rejected."
        />
        <CardContent className="space-y-5">
          {errors.__all__ && <Callout tone="danger">{errors.__all__}</Callout>}
          <div>
            <p className="text-sm font-medium">Special window</p>
            <p className="mt-0.5 mb-3 text-[13px] text-muted-foreground">Payments made between the first and last date must be logged by the log-by date. Leave all three empty for no window.</p>
            <div className="grid gap-4 sm:grid-cols-3">
              {date("special_window_start", "First payment date")}
              {date("special_window_end", "Last payment date")}
              {date("special_window_deadline", "Log by")}
            </div>
          </div>
          <Field label="Standard deadline" hint="Days after payment, for every payment outside the special window." error={fieldError(errors, "standard_deadline_days")} className="sm:max-w-xs">
            <Input type="number" min={1} max={366} className="num" value={values.standard_deadline_days} onChange={(event) => setValues({ ...values, standard_deadline_days: event.target.value })} />
          </Field>
        </CardContent>
        <CardFooter className="justify-end"><Button type="submit" variant="primary" loading={saving}>Save deadlines</Button></CardFooter>
      </form>
    </Card>
  );
}

function Summary({ year, ownerId, onAddReceipt, uploading }) {
  const { data, loading, error } = useApiData(`/api/founder-expenses/summary/${queryString({ year, owner_id: ownerId })}`, [year, ownerId]);
  if (loading) return <div className="grid gap-4 md:grid-cols-2"><Skeleton className="h-40 rounded-xl" /><Skeleton className="hidden h-40 rounded-xl md:block" /></div>;
  if (error) return <ErrorState error={error} />;
  if (!data.owners.length) return <Card className="px-5 py-4 text-sm text-muted-foreground">No logged entries paid in {year}.</Card>;
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {data.owners.map((owner) => (
        <Card key={owner.owner_id} className="flex flex-col">
          <div className="flex items-start gap-3 px-5 pt-4">
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-[15px] font-semibold tracking-tight">{owner.owner_name}</h3>
              <p className="mt-0.5 text-[13px] text-muted-foreground">{plural(owner.count, "entry", "entries")} in {data.year}</p>
            </div>
            <div className="text-right">
              <p className="num text-2xl leading-tight font-semibold tracking-tight">{formatMoney(owner.total)}</p>
              <p className="num text-[13px] text-muted-foreground">Business {formatMoney(owner.business_total)}</p>
            </div>
          </div>
          {(owner.flagged_count > 0 || owner.missing_receipts_count > 0) && (
            <div className="mt-3 flex flex-wrap gap-1.5 px-5">
              {owner.flagged_count > 0 && <Badge tone="warning">{owner.flagged_count} late</Badge>}
              {owner.missing_receipts_count > 0 && <Badge>{plural(owner.missing_receipts_count, "missing receipt")}</Badge>}
            </div>
          )}
          {owner.by_category.length > 0 && (
            <ul className="mx-5 mt-4 divide-y divide-border border-t border-border text-sm">
              {owner.by_category.map((row) => (
                <li key={row.category || "none"} className="flex items-baseline justify-between gap-4 py-1.5">
                  <span className="min-w-0 truncate">{row.category ? `${row.category} · ${row.category_name || "Unknown account"}` : "Uncategorized"} <span className="text-muted-foreground">({row.count})</span></span>
                  <Money value={row.total} />
                </li>
              ))}
            </ul>
          )}
          {owner.missing_receipts.length > 0 && (
            <div className="mt-auto border-t border-border bg-surface-2/40 px-5 py-3">
              <p className="text-[13px] font-medium">Missing receipts</p>
              <ul className="mt-1 space-y-0.5 text-[13px] text-muted-foreground">
                {owner.missing_receipts.map((row) => (
                  <li key={row.id} className="flex min-h-7 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{formatDate(row.date_paid)} · {row.vendor} · <span className="num">{formatMoney(row.amount)}</span></span>
                    {onAddReceipt && (
                      <Button variant="ghost" size="sm" className="-my-1 -mr-2 h-7 text-primary hover:text-primary" loading={uploading === row.id} onClick={() => onAddReceipt(row)} aria-label={`Add receipt for ${row.vendor} on ${formatDate(row.date_paid)}`}>
                        <Paperclip />Add receipt
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!owner.missing_receipts.length && <div className="pb-4" />}
        </Card>
      ))}
    </div>
  );
}

export default function FounderExpensesPage() {
  const { session, options, notify } = useApp();
  const canEdit = session.permissions.edit_books;
  const thisYear = new Date().getFullYear();
  const [ownerId, setOwnerId] = useState("");
  const [year, setYear] = useState(String(thisYear));
  const [includeWithdrawn, setIncludeWithdrawn] = useState(false);
  const [editing, setEditing] = useState(null);
  const [withdrawing, setWithdrawing] = useState(null);
  const [importing, setImporting] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const filters = { owner_id: ownerId, year, include_withdrawn: includeWithdrawn };
  const { data, loading, error, reload } = useApiData(`/api/founder-expenses/${queryString(filters)}`, [ownerId, year, includeWithdrawn, refresh]);
  const owners = options.contacts.filter((contact) => contact.kind === "owner");
  const categories = options.accounts.filter((account) => account.type === "expense");
  const years = Array.from({ length: 8 }, (_, index) => String(thisYear - index));
  const saved = (partial) => { if (partial !== true) { setEditing(null); setWithdrawing(null); } setRefresh((value) => value + 1); };
  const filtered = Boolean(ownerId || includeWithdrawn) || year !== String(thisYear);

  // One hidden file input serves every "Add receipt" button and menu item.
  const receiptInput = useRef(null);
  const receiptFor = useRef(null);
  const [uploading, setUploading] = useState(null);
  const pickReceipt = (row) => { receiptFor.current = row; receiptInput.current?.click(); };
  const uploadReceipts = async (files) => {
    const row = receiptFor.current;
    if (!row || !files.length) return;
    const body = new FormData();
    files.forEach((file) => body.append("receipts", file));
    setUploading(row.id);
    try {
      await api(`/api/founder-expenses/${row.id}/receipts/`, { method: "POST", body });
      notify(`${files.length > 1 ? "Receipts" : "Receipt"} added to ${row.vendor}.`);
      setRefresh((value) => value + 1);
    } catch (failure) { notify(failure.message, "error"); } finally { setUploading(null); }
  };
  const canAddReceipt = (row) => canEdit && row.status === "logged";

  const rowActions = canEdit ? (row) => row.status === "logged" && (
    <>
      <MenuItem icon={Pencil} onSelect={() => setEditing(row)}>Edit</MenuItem>
      <MenuItem icon={Paperclip} onSelect={() => pickReceipt(row)}>{row.has_receipt ? "Add another receipt" : "Add receipt"}</MenuItem>
      <MenuSeparator />
      <MenuItem icon={Undo2} tone="danger" onSelect={() => setWithdrawing([row])}>Withdraw</MenuItem>
    </>
  ) : undefined;
  const batchActions = canEdit ? (rows) => {
    const logged = rows.filter((row) => row.status === "logged");
    return (
      <Button size="sm" variant="danger-ghost" disabled={!logged.length} onClick={() => setWithdrawing(logged)}>
        <Undo2 />Withdraw{logged.length && logged.length !== rows.length ? ` ${logged.length}` : ""}
      </Button>
    );
  } : undefined;

  const columns = [
    { key: "date_paid", label: "Paid", className: "whitespace-nowrap text-muted-foreground", render: (row) => formatDate(row.date_paid) },
    { key: "owner", label: "Owner", headerClassName: "hidden md:table-cell", className: "hidden md:table-cell whitespace-nowrap", render: (row) => row.owner_name },
    { key: "vendor", label: "Vendor", className: "min-w-48 max-w-xs", render: (row) => (
      <div className="min-w-0">
        <p className={cn("font-medium", row.status === "withdrawn" && "text-muted-foreground line-through")}>{row.vendor}</p>
        <p className="text-[13px]">{row.description}</p>
        {row.allocation_note && <p className="text-[13px] text-muted-foreground">Allocation: {row.allocation_note}</p>}
        {row.status === "withdrawn" && <p className="text-[13px] text-warning">Withdrawn: {row.withdrawn_reason}</p>}
      </div>
    ) },
    { key: "category", label: "Category", headerClassName: "hidden xl:table-cell", className: "hidden xl:table-cell text-muted-foreground", render: (row) => row.category ? `${row.category} · ${row.category_name || "?"}` : "—" },
    { key: "amount", label: "Amount", align: "right", render: (row) => (
      <>
        <Money value={row.amount} className="font-medium" />
        {row.business_amount !== row.amount && <p className="text-[13px] whitespace-nowrap text-muted-foreground">Business {formatMoney(row.business_amount)}</p>}
      </>
    ) },
    { key: "receipts", label: "Receipt", headerClassName: "hidden md:table-cell", className: "hidden md:table-cell", render: (row) => (
      <div className="flex flex-col gap-0.5 text-[13px]">
        {row.receipts.map((item) => <a key={item.id} href={item.download_url} className="max-w-40 truncate text-primary hover:underline">{item.name}</a>)}
        {row.receipt_url && <a href={row.receipt_url} target="_blank" rel="noreferrer noopener" className="text-primary hover:underline">Link</a>}
        {!row.has_receipt && (canAddReceipt(row)
          ? <Button variant="link" size="sm" className="h-auto justify-start text-[13px]" loading={uploading === row.id} onClick={() => pickReceipt(row)}><Paperclip />Add receipt</Button>
          : <span className="text-muted-foreground">—</span>)}
      </div>
    ) },
    { key: "logged", label: "Logged", headerClassName: "hidden lg:table-cell", className: "hidden lg:table-cell whitespace-nowrap", render: (row) => (
      <>
        <p>{formatDate(row.logged_at)}</p>
        <p className="text-[13px] text-muted-foreground">{plural(row.days_to_log, "day")} after{row.source === "csv_import" ? " · CSV" : ""}</p>
        <p className={cn("text-[13px]", row.late ? "text-warning" : "text-muted-foreground")}>Deadline {formatDate(row.deadline)}</p>
      </>
    ) },
    { key: "purpose", label: "Purpose", className: "min-w-48 max-w-xs text-[13px]", render: (row) => (
      <>
        <p>{row.business_purpose || <span className="text-muted-foreground">—</span>}</p>
        {row.property_stays_personal && <p className="text-muted-foreground">Property stays personal</p>}
      </>
    ) },
    { key: "flags", label: "Flags", className: "min-w-28", render: (row) => <Flags row={row} onAddReceipt={canAddReceipt(row) ? pickReceipt : undefined} /> },
  ];

  return (
    <Page
      title="Founder expenses"
      description="Business expenses owners paid personally and agreed not to be reimbursed for."
      tabs={<OwnerTabs />}
      actions={<>
        <Button asChild variant="ghost"><a href={`/api/founder-expenses/export/${queryString(filters)}`}><Download />Export CSV</a></Button>
        {canEdit && <Button onClick={() => setImporting(true)}><FileUp />Import CSV</Button>}
        {canEdit && <Button variant="primary" onClick={() => setEditing("new")} disabled={!owners.length}><Plus />Log expense</Button>}
      </>}
    >
      <div className="space-y-8">
        <Callout tone="warning" title="Kept outside the company books">
          These aren't company expenses and never appear in the ledger, financial statements, or the company's tax return.
        </Callout>
        {!owners.length && (
          <Callout tone="info" action={<Button asChild size="sm"><Link to="/contacts/new/">Add contact</Link></Button>}>
            Add an owner contact before logging founder expenses.
          </Callout>
        )}

        <div>
          <Toolbar
            end={<label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground"><Switch checked={includeWithdrawn} onCheckedChange={setIncludeWithdrawn} />Show withdrawn</label>}
          >
            <Select aria-label="Owner" className="w-48" value={ownerId} onChange={(event) => setOwnerId(event.target.value)}>
              <option value="">All owners</option>
              {owners.map((owner) => <option key={owner.id} value={owner.id}>{owner.name}</option>)}
            </Select>
            <Select aria-label="Year paid" className="w-36" value={year} onChange={(event) => setYear(event.target.value)}>
              <option value="">All years</option>
              {years.map((item) => <option key={item} value={item}>{item}</option>)}
            </Select>
          </Toolbar>
          {year && (
            <Section title={`${year} summary`} className="mt-5">
              <Summary key={refresh} year={year} ownerId={ownerId} onAddReceipt={canEdit ? pickReceipt : undefined} uploading={uploading} />
            </Section>
          )}
        </div>

        <Section title="Entries">
          {loading ? <LoadingState /> : error ? <ErrorState error={error} /> : (
            <DataTable
              rows={data.entries}
              columns={columns}
              rowActions={rowActions}
              batchActions={batchActions}
              rowLabel={(row) => `${row.vendor} on ${formatDate(row.date_paid)}`}
              empty={<EmptyState
                icon={HandCoins}
                title="No founder expenses"
                description={filtered ? "Nothing matches these filters." : "Log an expense an owner paid personally so there's a timely record of it."}
                action={canEdit && owners.length > 0 && !filtered && <Button size="sm" variant="primary" onClick={() => setEditing("new")}><Plus />Log expense</Button>}
              />}
            />
          )}
        </Section>

        {session.permissions.administer && data?.settings && <WindowSettings key={JSON.stringify(data.settings)} settings={data.settings} onSaved={reload} />}
      </div>
      {editing && <EntryDialog entry={editing} owners={owners} categories={categories} onClose={() => setEditing(null)} onSaved={saved} />}
      {withdrawing && <WithdrawDialog entries={withdrawing} onClose={() => setWithdrawing(null)} onSaved={saved} />}
      <input ref={receiptInput} type="file" multiple className="sr-only" tabIndex={-1} aria-hidden="true" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(event) => { uploadReceipts([...event.target.files]); event.target.value = ""; }} />
      {importing && <ImportDialog onClose={() => setImporting(false)} onSaved={() => setRefresh((value) => value + 1)} />}
    </Page>
  );
}
