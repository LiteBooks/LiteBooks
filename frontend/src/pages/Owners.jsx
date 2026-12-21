import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Link2, Paperclip, Pencil, Plus, UserPlus, Users, Wallet, X } from "lucide-react";
import { api, formDataFrom } from "../api";
import { ErrorState, fieldError, formatDate, LoadingState, localToday, Money, useApiData } from "../components/Common";
import { OwnerTabs } from "../components/SectionNav";
import { useApp } from "../context";
import { Badge, Button, Callout, Card, CardContent, CardFooter, Combobox, DataTable, DatePicker, Dialog, EmptyState, Field, Input, Page, Section, Select, Textarea, Tooltip } from "@/components/ui";

const ACCEPTED_FILES = "application/pdf,image/png,image/jpeg,image/webp";

function accountOption(account) {
  return { value: String(account.id), label: `${account.code} · ${account.name}`, group: account.type_label };
}

function AttachmentPicker({ file, onChange }) {
  const input = useRef(null);
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Button type="button" onClick={() => input.current?.click()}><Paperclip />{file ? "Replace attachment" : "Add attachment"}</Button>
      {file && <>
        <span className="min-w-0 truncate text-sm text-muted-foreground">{file.name}</span>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove attachment" onClick={() => { onChange(null); if (input.current) input.current.value = ""; }}><X /></Button>
      </>}
      <input ref={input} hidden type="file" accept={ACCEPTED_FILES} onChange={(event) => onChange(event.target.files?.[0] || null)} />
    </div>
  );
}

function StatementLinkDialog({ activity, onClose, onSaved }) {
  const { options, notify } = useApp();
  const [values, setValues] = useState({ statement_account_id: activity.cash_account?.id || "", date: activity.date, description: "", amount: activity.statement_amount || "", reference: "", occurrence: "0" });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const accounts = options?.accounts.filter((item) => item.is_active && ["bank", "cash"].includes(item.subtype)) || [];
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const save = async (event) => {
    event.preventDefault(); setSaving(true); setErrors({});
    try {
      const result = await api(`/api/owners/activity/${activity.id}/link/`, { method: "POST", body: values });
      notify(result.warnings.length ? `Linked to the statement row. ${result.warnings.join(" ")}` : "Linked to the statement row.", result.warnings.length ? "warning" : "success");
      onSaved();
    } catch (failure) { setErrors({ ...(failure.fields || {}), __all__: failure.fields?.__all__ ? fieldError(failure.fields, "__all__") : failure.message }); } finally { setSaving(false); }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      size="lg"
      title="Link to statement row"
      description={`Enter the row for this ${activity.kind_label.toLowerCase()} exactly as the bank statement shows it. Nothing new is posted, and importing that statement later skips the row.`}
      footer={<>
        <Button type="button" onClick={onClose}>Cancel</Button>
        <Button type="submit" form="statement-link-form" variant="primary" loading={saving}>Link row</Button>
      </>}
    >
      <form id="statement-link-form" onSubmit={save} className="space-y-4">
        {errors.__all__ && <Callout tone="danger">{errors.__all__}</Callout>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Statement account" required error={fieldError(errors, "statement_account_id")} className="sm:col-span-2">
            <Combobox options={accounts.map(accountOption)} value={String(values.statement_account_id)} onChange={(value) => setValues({ ...values, statement_account_id: value })} placeholder="Choose account" searchPlaceholder="Search accounts…" />
          </Field>
          <Field label="Row date" required error={fieldError(errors, "date")}>
            <DatePicker required value={values.date} onChange={(value) => setValues({ ...values, date: value })} />
          </Field>
          <Field label="Amount on statement" required error={fieldError(errors, "amount")} hint="Positive for money in, negative for money out.">
            <Input inputMode="decimal" className="num" value={values.amount} onChange={set("amount")} />
          </Field>
          <Field label="Description" required error={fieldError(errors, "description")} hint="Copy it from the statement without rewording it." className="sm:col-span-2">
            <Input value={values.description} onChange={set("description")} />
          </Field>
          <Field label="Bank reference" optional error={fieldError(errors, "reference")}>
            <Input value={values.reference} onChange={set("reference")} />
          </Field>
          <Field label="Identical row number" error={fieldError(errors, "occurrence")} hint="0 unless the statement repeats this exact row on the same day.">
            <Input type="number" min={0} step={1} className="num" value={values.occurrence} onChange={set("occurrence")} />
          </Field>
        </div>
      </form>
    </Dialog>
  );
}

export function OwnersList() {
  const { session } = useApp();
  const { data, loading, error, reload } = useApiData("/api/owners/", []);
  const [linking, setLinking] = useState(null);
  const canEdit = session.permissions.edit_books;
  return (
    <Page
      title="Owner balances"
      description="Contributions, draws, and what the business owes each owner."
      tabs={<OwnerTabs />}
      actions={canEdit && <>
        <Button asChild><Link to="/contacts/new/?kind=owner"><UserPlus />New owner</Link></Button>
        <Button asChild variant="primary"><Link to="/owners/activity/new/"><Plus />New owner activity</Link></Button>
      </>}
    >
      {loading ? <LoadingState /> : error ? <ErrorState error={error} /> : <>
        <DataTable
          rows={data.owners}
          getKey={(row) => row.owner.id}
          rowHref={canEdit ? (row) => `/contacts/${row.owner.id}/edit/` : undefined}
          empty={<EmptyState
            icon={Users}
            title="No owners yet"
            description="Add an owner, then post owner activity to begin."
            action={canEdit && <Button asChild variant="primary"><Link to="/contacts/new/?kind=owner"><UserPlus />New owner</Link></Button>}
          />}
          columns={[
            { key: "owner", label: "Owner", render: (row) => canEdit ? <Link to={`/contacts/${row.owner.id}/edit/`} className="font-medium hover:text-primary">{row.owner.name}</Link> : <span className="font-medium">{row.owner.name}</span> },
            { key: "contributions", label: "Contributions", align: "right", headerClassName: "hidden sm:table-cell", className: "hidden sm:table-cell", render: (row) => <Money value={row.contributions} /> },
            { key: "draws", label: "Draws", align: "right", headerClassName: "hidden sm:table-cell", className: "hidden sm:table-cell", render: (row) => <Money value={row.draws} /> },
            { key: "owed", label: "Owed to owner", align: "right", render: (row) => <Money value={row.owed} className="font-medium" /> },
          ]}
        />
        <Section title="Recent activity">
          <DataTable
            rows={data.activities}
            rowHref={(row) => `/transactions/${row.entry.id}/`}
            empty={<EmptyState
              icon={Wallet}
              title="No owner activity yet"
              description="Contributions, draws, and owner loans appear here once posted."
              action={canEdit && data.owners.length > 0 && <Button asChild variant="primary"><Link to="/owners/activity/new/"><Plus />New owner activity</Link></Button>}
            />}
            columns={[
              { key: "date", label: "Date", className: "whitespace-nowrap text-muted-foreground", render: (row) => formatDate(row.date) },
              { key: "owner", label: "Owner", className: "whitespace-nowrap", render: (row) => <span className="font-medium">{row.owner.name}</span> },
              { key: "kind", label: "Type", headerClassName: "hidden sm:table-cell", className: "hidden sm:table-cell whitespace-nowrap", render: (row) => row.kind_label },
              { key: "entry", label: "Entry", headerClassName: "hidden md:table-cell", className: "hidden md:table-cell whitespace-nowrap", render: (row) => <Link to={`/transactions/${row.entry.id}/`} className="hover:text-primary">{row.entry.number}</Link> },
              { key: "statement", label: "Statement", headerClassName: "hidden xl:table-cell", className: "hidden xl:table-cell whitespace-nowrap", render: (row) => row.linked_to_statement
                ? <Tooltip content={`Linked to a ${row.cash_account?.display_name || "bank"} statement row, so importing that statement will not book it again.`}><Badge tone="success"><Link2 />Linked</Badge></Tooltip>
                : <span className="text-subtle-foreground">Not linked</span> },
              { key: "amount", label: "Amount", align: "right", render: (row) => <Money value={row.amount} /> },
              ...(canEdit ? [{ key: "actions", label: <span className="sr-only">Actions</span>, align: "right", className: "w-0 whitespace-nowrap", render: (row) => row.can_edit && (
                <div className="flex justify-end gap-0.5">
                  {!row.linked_to_statement && <Tooltip content="Link to statement row"><Button variant="ghost" size="icon-sm" onClick={() => setLinking(row)} aria-label={`Link ${row.entry.number} to a statement row`}><Link2 /></Button></Tooltip>}
                  <Tooltip content="Edit owner activity"><Button asChild variant="ghost" size="icon-sm"><Link to={`/owners/activity/${row.id}/edit/`} aria-label={`Edit ${row.entry.number}`}><Pencil /></Link></Button></Tooltip>
                </div>
              ) }] : []),
            ]}
          />
        </Section>
        {linking && <StatementLinkDialog activity={linking} onClose={() => setLinking(null)} onSaved={() => { setLinking(null); reload(); }} />}
      </>}
    </Page>
  );
}

export function OwnerActivityForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { session, options, notify } = useApp();
  const editing = Boolean(id);
  const detail = useApiData(editing ? `/api/owners/activity/${id}/` : null, [id]);
  const original = detail.data?.activity;
  const [values, setValues] = useState({ owner_id: "", kind: "contribution", date: localToday(), amount: "", cash_account_id: "", offset_account_id: "", memo: "" });
  const [file, setFile] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (original) setValues({ owner_id: original.owner.id, kind: original.kind, date: original.date, amount: original.amount, cash_account_id: original.cash_account?.id || "", offset_account_id: original.offset_account?.id || "", memo: original.memo });
  }, [original]);
  const baseCrumbs = [{ label: "Owners", to: "/owners/" }];
  if (editing && detail.loading) return <Page title="Edit owner activity" crumbs={[...baseCrumbs, { label: "Edit" }]} width="narrow"><LoadingState rows={4} /></Page>;
  if (editing && detail.error) return <Page title="Edit owner activity" crumbs={[...baseCrumbs, { label: "Edit" }]} width="narrow"><ErrorState error={detail.error} /></Page>;
  // Keep the activity's current owner and accounts selectable even if they have since been deactivated.
  const keep = (item, key) => editing && String(item.id) === String(original[key]?.id);
  const owners = options?.contacts.filter((item) => item.kind === "owner" && (item.is_active || keep(item, "owner"))) || [];
  const cash = options?.accounts.filter((item) => (item.is_active || keep(item, "cash_account")) && ["bank", "cash"].includes(item.subtype)) || [];
  const expectedSubtype = values.kind === "contribution" ? "owner_contribution" : values.kind === "draw" ? "owner_draw" : "owner_loan_payable";
  const offsets = options?.accounts.filter((item) => (item.is_active || keep(item, "offset_account")) && item.subtype === expectedSubtype) || [];
  const offsetLabel = (options?.choices.account_subtypes.find((item) => item.value === expectedSubtype)?.label || "owner equity or loan").toLowerCase();
  const missing = [
    !owners.length && { key: "owners", need: "active owner contact", to: "/contacts/new/?kind=owner", action: "Add an owner", allowed: session.permissions.edit_books, fallback: "Ask a bookkeeper to add one." },
    !cash.length && { key: "cash", need: "active bank or cash account", to: "/accounts/new/?subtype=bank", action: "Add a bank account", allowed: session.permissions.administer, fallback: "Ask an administrator to add one." },
    !offsets.length && { key: "offsets", need: `active ${offsetLabel} account, which this activity type posts against`, to: `/accounts/new/?subtype=${expectedSubtype}`, action: `Add ${/^[aeiou]/.test(offsetLabel) ? "an" : "a"} ${offsetLabel} account`, allowed: session.permissions.administer, fallback: "Ask an administrator to add one." },
  ].filter(Boolean);
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const setValue = (key) => (value) => setValues({ ...values, [key]: value });
  const submit = async (event) => { event.preventDefault(); setSaving(true); setErrors({}); try { const response = await api(editing ? `/api/owners/activity/${id}/` : "/api/owners/", { method: "POST", body: formDataFrom(values, file) }); notify(editing ? "Owner activity updated." : "Owner activity posted."); navigate(`/transactions/${response.entry_id}/`); } catch (error) { setErrors({ ...(error.fields || {}), __all__: error.message }); } finally { setSaving(false); } };
  const title = editing ? `Edit ${original.kind_label.toLowerCase()} ${original.entry.number}` : "New owner activity";
  return (
    <Page
      title={title}
      width="narrow"
      crumbs={[...baseCrumbs, ...(editing ? [{ label: original.entry.number, to: `/transactions/${original.entry.id}/` }, { label: "Edit" }] : [{ label: "New activity" }])]}
    >
      <form onSubmit={submit} className="space-y-4">
        {errors.__all__ && <Callout tone="danger">{errors.__all__}</Callout>}
        {!editing && missing.length > 0 && <Callout tone="warning" title="Owner activity cannot be posted until this setup is in place">
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {missing.map((item) => <li key={item.key}>
              This ledger has no {item.need}. {item.allowed ? <Link to={item.to} className="font-medium text-primary hover:underline">{item.action}</Link> : item.fallback}
            </li>)}
          </ul>
        </Callout>}
        <Card>
          <CardContent className="grid gap-4 pt-5 sm:grid-cols-2">
            <Field label="Owner" required error={fieldError(errors, "owner_id")}>
              <Combobox required options={owners.map((item) => ({ value: String(item.id), label: item.name }))} value={String(values.owner_id)} onChange={setValue("owner_id")} placeholder="Choose owner" searchPlaceholder="Search owners…" />
            </Field>
            <Field label="Activity type" required error={fieldError(errors, "kind")}>
              <Select value={values.kind} onChange={(event) => setValues({ ...values, kind: event.target.value, offset_account_id: "" })}>
                {options?.choices.owner_activity_kinds.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </Select>
            </Field>
            <Field label="Date" required error={fieldError(errors, "date")}>
              <DatePicker required value={values.date} onChange={setValue("date")} />
            </Field>
            <Field label="Amount" required error={fieldError(errors, "amount")}>
              <Input type="number" inputMode="decimal" min={0.01} step={0.01} className="num" value={values.amount} onChange={set("amount")} />
            </Field>
            <Field label="Bank or cash account" required error={fieldError(errors, "cash_account_id")}>
              <Combobox required options={cash.map(accountOption)} value={String(values.cash_account_id)} onChange={setValue("cash_account_id")} placeholder="Choose account" searchPlaceholder="Search accounts…" />
            </Field>
            <Field label="Owner equity or loan account" required error={fieldError(errors, "offset_account_id")}>
              <Combobox required options={offsets.map(accountOption)} value={String(values.offset_account_id)} onChange={setValue("offset_account_id")} placeholder="Choose account" searchPlaceholder="Search accounts…" />
            </Field>
            <Field label="Memo" optional error={fieldError(errors, "memo")} className="sm:col-span-2">
              <Textarea value={values.memo} onChange={set("memo")} />
            </Field>
            <div className="sm:col-span-2">
              <AttachmentPicker file={file} onChange={setFile} />
              {fieldError(errors, "attachment") && <p className="mt-1.5 text-[13px] text-danger">{fieldError(errors, "attachment")}</p>}
            </div>
          </CardContent>
          <CardFooter className="justify-end">
            <Button asChild><Link to={editing ? `/transactions/${original.entry.id}/` : "/owners/"}>Cancel</Link></Button>
            <Button type="submit" variant="primary" loading={saving}>{editing ? "Save changes" : "Post owner activity"}</Button>
          </CardFooter>
        </Card>
      </form>
    </Page>
  );
}
