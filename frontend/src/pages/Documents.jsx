import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { CreditCard, FileText, Paperclip, Pencil, Plus, ReceiptText, X } from "lucide-react";
import { api, formDataFrom } from "../api";
import { ErrorState, fieldError, formatDate, formatMoney, LoadingState, localToday, Money, useApiData } from "../components/Common";
import { useApp } from "../context";
import { Badge, Button, Callout, Card, CardContent, CardFooter, CardHeader, Combobox, DataTable, DatePicker, DescriptionList, EmptyState, Field, Input, Page, Section, Segmented, Textarea, Toolbar } from "@/components/ui";

const STATUS_TONES = { open: "info", partial: "warning", paid: "success", void: "neutral" };
const ACCEPTED_FILES = "application/pdf,image/png,image/jpeg,image/webp";

/** Open and partially paid documents past their due date read as overdue. */
function isOverdue(item) {
  return ["open", "partial"].includes(item.status) && Number(item.balance_due) > 0 && item.due_date < localToday();
}

export function DocumentStatus({ item }) {
  if (isOverdue(item)) return <Badge tone="danger" dot>Overdue</Badge>;
  return <Badge tone={STATUS_TONES[item.status] || "neutral"} dot={item.status !== "void"}>{item.status_label}</Badge>;
}

function accountOption(account) {
  return { value: String(account.id), label: `${account.code} · ${account.name}`, group: account.type_label };
}

/** A file picker that looks like a secondary button and shows the chosen file. */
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

const KIND_OPTIONS = [
  { value: "all", label: "All" },
  { value: "invoice", label: "Invoices" },
  { value: "bill", label: "Bills" },
];

export function DocumentsList() {
  const { session } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const param = new URLSearchParams(location.search).get("kind");
  const kind = param === "bill" || param === "invoice" ? param : "all";
  // The API lists one kind at a time, so "All" loads both and merges them.
  const invoices = useApiData(kind !== "bill" ? "/api/documents/?kind=invoice" : null, [kind]);
  const bills = useApiData(kind !== "invoice" ? "/api/documents/?kind=bill" : null, [kind]);
  const loading = invoices.loading || bills.loading;
  const error = invoices.error || bills.error;
  const rows = [...(invoices.data?.documents || []), ...(bills.data?.documents || [])];
  if (kind === "all") rows.sort((a, b) => b.issue_date.localeCompare(a.issue_date) || b.id - a.id);
  const canEdit = session.permissions.edit_books;
  const noun = kind === "invoice" ? "invoices" : kind === "bill" ? "bills" : "invoices or bills";
  return (
    <Page
      title="Invoices & bills"
      description="What customers owe you and what you owe vendors."
      actions={canEdit && <>
        <Button asChild><Link to="/documents/new/bill/"><Plus />New bill</Link></Button>
        <Button asChild variant="primary"><Link to="/documents/new/invoice/"><Plus />New invoice</Link></Button>
      </>}
    >
      <Toolbar>
        <Segmented options={KIND_OPTIONS} value={kind} onValueChange={(value) => navigate(value === "all" ? "/documents/" : `/documents/?kind=${value}`)} />
      </Toolbar>
      {loading ? <LoadingState /> : error ? <ErrorState error={error} /> : (
        <DataTable
          rows={rows}
          rowHref={(row) => `/documents/${row.id}/`}
          empty={<EmptyState
            icon={kind === "bill" ? ReceiptText : FileText}
            title={`No ${noun} yet`}
            description={kind === "bill" ? "Enter a bill when a vendor sends you one." : kind === "invoice" ? "Create an invoice to bill a customer." : "Invoices you send and bills you receive show up here."}
            action={canEdit && kind !== "all" && <Button asChild variant="primary"><Link to={`/documents/new/${kind}/`}><Plus />New {kind}</Link></Button>}
          />}
          columns={[
            { key: "number", label: "Number", render: (row) => (
              <div className="min-w-0 max-w-72">
                <Link to={`/documents/${row.id}/`} className="font-medium hover:text-primary">{row.number}</Link>
                {row.description && <p className="truncate text-[13px] text-muted-foreground">{row.description}</p>}
              </div>
            ) },
            ...(kind === "all" ? [{ key: "kind", label: "Type", headerClassName: "hidden xl:table-cell", className: "hidden xl:table-cell text-muted-foreground", render: (row) => row.kind_label }] : []),
            { key: "contact", label: kind === "invoice" ? "Customer" : kind === "bill" ? "Vendor" : "Contact", headerClassName: "hidden md:table-cell", className: "hidden md:table-cell whitespace-nowrap", render: (row) => row.contact.name },
            { key: "issue_date", label: "Issued", headerClassName: "hidden xl:table-cell", className: "hidden xl:table-cell whitespace-nowrap text-muted-foreground", render: (row) => formatDate(row.issue_date) },
            { key: "due_date", label: "Due", headerClassName: "hidden sm:table-cell", className: "hidden sm:table-cell whitespace-nowrap text-muted-foreground", render: (row) => formatDate(row.due_date) },
            { key: "status", label: "Status", render: (row) => <DocumentStatus item={row} /> },
            { key: "amount", label: "Total", align: "right", headerClassName: "hidden lg:table-cell", className: "hidden lg:table-cell text-muted-foreground", render: (row) => <Money value={row.amount} /> },
            { key: "balance_due", label: "Balance due", align: "right", render: (row) => <Money value={row.balance_due} className="font-medium" /> },
          ]}
        />
      )}
    </Page>
  );
}

function listCrumb(kind) {
  return { label: "Invoices & bills", to: kind ? `/documents/?kind=${kind}` : "/documents/" };
}

export function DocumentDetail() {
  const { id } = useParams();
  const { session } = useApp();
  const { data, loading, error } = useApiData(`/api/documents/${id}/`, [id]);
  if (loading) return <Page title="Document" crumbs={[listCrumb(), { label: "Loading" }]}><LoadingState rows={4} /></Page>;
  if (error) return <Page title="Document" crumbs={[listCrumb(), { label: "Unavailable" }]}><ErrorState error={error} /></Page>;
  const item = data.document;
  const label = item.kind_label.toLowerCase();
  const canPay = Number(item.balance_due) > 0 && item.status !== "void";
  return (
    <Page
      title={`${item.kind_label} ${item.number}`}
      crumbs={[listCrumb(item.kind), { label: item.number }]}
      meta={<><DocumentStatus item={item} /><span>{item.contact.name}</span><span aria-hidden="true">·</span><span>Due {formatDate(item.due_date)}</span></>}
      actions={session.permissions.edit_books && <>
        {item.can_edit && <Button asChild><Link to={`/documents/${item.id}/edit/`}><Pencil />Edit {label}</Link></Button>}
        {canPay && <Button asChild variant="primary"><Link to={`/documents/${item.id}/payment/`}><CreditCard />Record payment</Link></Button>}
      </>}
    >
      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Summary" />
          <CardContent>
            <dl className="space-y-3 text-sm">
              <div className="flex items-center justify-between gap-4"><dt className="text-muted-foreground">Total</dt><dd><Money value={item.amount} /></dd></div>
              <div className="flex items-center justify-between gap-4"><dt className="text-muted-foreground">Paid</dt><dd><Money value={item.amount_paid} /></dd></div>
              <div className="flex items-center justify-between gap-4 border-t border-border pt-3"><dt className="font-medium">Balance due</dt><dd className="text-lg font-semibold tracking-tight"><Money value={item.balance_due} /></dd></div>
            </dl>
          </CardContent>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader title="Details" />
          <CardContent>
            <DescriptionList columns={2} items={[
              ["Description", item.description],
              [item.kind === "invoice" ? "Customer" : "Vendor", item.contact.name],
              ["Issued", formatDate(item.issue_date)],
              ["Due", formatDate(item.due_date)],
              ["Control account", item.control_account.display_name],
              ["Category account", item.category_account.display_name],
              ["Posted entry", <Link to={`/transactions/${item.journal_entry.id}/`} className="text-primary hover:underline">{item.journal_entry.number}</Link>],
            ]} />
          </CardContent>
        </Card>
      </div>
      <Section title="Payments">
        <DataTable
          rows={item.payments}
          rowHref={(row) => `/transactions/${row.journal_entry.id}/`}
          empty={<EmptyState
            icon={CreditCard}
            title="No payments recorded"
            description={canPay ? `Record a payment when this ${label} is paid.` : undefined}
            action={session.permissions.edit_books && canPay && <Button asChild variant="primary"><Link to={`/documents/${item.id}/payment/`}><CreditCard />Record payment</Link></Button>}
          />}
          columns={[
            { key: "date", label: "Date", className: "whitespace-nowrap", render: (row) => formatDate(row.date) },
            { key: "journal_entry", label: "Entry", render: (row) => <Link to={`/transactions/${row.journal_entry.id}/`} className="font-medium hover:text-primary">{row.journal_entry.number}</Link> },
            { key: "cash_account", label: "Bank or cash account", headerClassName: "hidden sm:table-cell", className: "hidden sm:table-cell text-muted-foreground", render: (row) => row.cash_account.display_name },
            { key: "amount", label: "Amount", align: "right", render: (row) => <Money value={row.amount} className="font-medium" /> },
          ]}
        />
      </Section>
    </Page>
  );
}

export function DocumentForm() {
  const { kind: routeKind, id } = useParams();
  const navigate = useNavigate();
  const { options, refreshOptions, notify } = useApp();
  const editing = Boolean(id);
  const detail = useApiData(editing ? `/api/documents/${id}/` : null, [id]);
  const original = detail.data?.document;
  const kind = editing ? original?.kind : routeKind;
  const isInvoice = kind === "invoice";
  const [values, setValues] = useState({ kind, number: "", contact: "", issue_date: localToday(), due_date: localToday(), description: "", amount: "", control_account: "", category_account: "" });
  const [file, setFile] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (original) setValues({ kind: original.kind, number: original.number, contact: original.contact.id, issue_date: original.issue_date, due_date: original.due_date, description: original.description, amount: original.amount, control_account: original.control_account.id, category_account: original.category_account.id });
  }, [original]);
  if (editing && detail.loading) return <Page title="Edit document" crumbs={[listCrumb(), { label: "Edit" }]} width="narrow"><LoadingState rows={4} /></Page>;
  if (editing && detail.error) return <Page title="Edit document" crumbs={[listCrumb(), { label: "Edit" }]} width="narrow"><ErrorState error={detail.error} /></Page>;
  // Once payments exist they post against this contact and control account, so the server keeps them fixed.
  const locked = editing && original.payments.length > 0;
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const setValue = (key) => (value) => setValues({ ...values, [key]: value });
  const keep = (item, key) => editing && String(item.id) === String(original[key].id);
  const contacts = options?.contacts.filter((item) => (item.is_active && (isInvoice ? ["customer", "both"].includes(item.kind) : ["vendor", "both"].includes(item.kind))) || keep(item, "contact")) || [];
  const controls = options?.accounts.filter((item) => item.is_active && item.subtype === (isInvoice ? "accounts_receivable" : "accounts_payable")) || [];
  const categories = options?.accounts.filter((item) => item.is_active && item.type === (isInvoice ? "revenue" : "expense")) || [];
  const label = isInvoice ? "invoice" : "bill";
  const submit = async (event) => { event.preventDefault(); setSaving(true); setErrors({}); try { const response = await api(editing ? `/api/documents/${id}/` : "/api/documents/", { method: "POST", body: formDataFrom(values, file) }); await refreshOptions(); notify(`${isInvoice ? "Invoice" : "Bill"} ${editing ? "updated" : "posted"}.`); navigate(`/documents/${response.document.id}/`); } catch (error) { setErrors({ ...(error.fields || {}), __all__: error.message }); } finally { setSaving(false); } };
  const title = editing ? `Edit ${label} ${original.number}` : `New ${label}`;
  const cancelTo = editing ? `/documents/${id}/` : `/documents/?kind=${kind}`;
  return (
    <Page
      title={title}
      width="narrow"
      crumbs={[listCrumb(kind), ...(editing ? [{ label: original.number, to: `/documents/${id}/` }, { label: "Edit" }] : [{ label: `New ${label}` }])]}
    >
      <form onSubmit={submit} className="space-y-4">
        {errors.__all__ && <Callout tone="danger">{errors.__all__}</Callout>}
        {editing && <Callout tone="info">
          Saving rewrites posted entry {original.journal_entry.number} to match.{locked && ` Payments of ${formatMoney(original.amount_paid)} are recorded, so the ${isInvoice ? "customer" : "vendor"} and control account are fixed and the amount cannot go below that.`}
        </Callout>}
        <Card>
          <CardContent className="grid gap-4 pt-5 sm:grid-cols-2">
            <Field label={`${isInvoice ? "Invoice" : "Bill"} number`} required error={fieldError(errors, "number")}>
              <Input value={values.number} onChange={set("number")} />
            </Field>
            <Field label={isInvoice ? "Customer" : "Vendor"} required error={fieldError(errors, "contact")}>
              <Combobox
                options={contacts.map((item) => ({ value: String(item.id), label: item.name }))}
                value={String(values.contact)}
                onChange={setValue("contact")}
                placeholder={`Choose ${isInvoice ? "customer" : "vendor"}`}
                searchPlaceholder="Search contacts…"
                disabled={locked}
              />
            </Field>
            <Field label="Issue date" required error={fieldError(errors, "issue_date")}>
              <DatePicker required value={values.issue_date} onChange={setValue("issue_date")} />
            </Field>
            <Field label="Due date" required error={fieldError(errors, "due_date")}>
              <DatePicker value={values.due_date} onChange={setValue("due_date")} />
            </Field>
            <Field label="Description" required error={fieldError(errors, "description")} className="sm:col-span-2">
              <Input value={values.description} onChange={set("description")} />
            </Field>
            <Field label="Amount" required error={fieldError(errors, "amount")}>
              <Input type="number" inputMode="decimal" min={0.01} step={0.01} className="num" value={values.amount} onChange={set("amount")} />
            </Field>
            <div className="hidden sm:block" />
            <Field label={isInvoice ? "Accounts receivable account" : "Accounts payable account"} required error={fieldError(errors, "control_account")}>
              <Combobox required options={controls.map(accountOption)} value={String(values.control_account)} onChange={setValue("control_account")} placeholder="Choose control account" searchPlaceholder="Search accounts…" disabled={locked} />
            </Field>
            <Field label={isInvoice ? "Revenue account" : "Expense account"} required error={fieldError(errors, "category_account")}>
              <Combobox required options={categories.map(accountOption)} value={String(values.category_account)} onChange={setValue("category_account")} placeholder="Choose category account" searchPlaceholder="Search accounts…" />
            </Field>
            <div className="sm:col-span-2">
              <AttachmentPicker file={file} onChange={setFile} />
              {fieldError(errors, "attachment") && <p className="mt-1.5 text-[13px] text-danger">{fieldError(errors, "attachment")}</p>}
            </div>
          </CardContent>
          <CardFooter className="justify-end">
            <Button asChild><Link to={cancelTo}>Cancel</Link></Button>
            <Button type="submit" variant="primary" loading={saving}>{editing ? "Save changes" : `Post ${label}`}</Button>
          </CardFooter>
        </Card>
      </form>
    </Page>
  );
}

export function PaymentForm() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { options, notify } = useApp();
  const detail = useApiData(`/api/documents/${id}/`, [id]);
  const [values, setValues] = useState({ date: localToday(), amount: "", cash_account_id: "", memo: "" });
  const [file, setFile] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (detail.data?.document) {
      setValues((current) => current.amount ? current : { ...current, amount: detail.data.document.balance_due });
    }
  }, [detail.data]);
  if (detail.loading) return <Page title="Record payment" crumbs={[listCrumb(), { label: "Payment" }]} width="narrow"><LoadingState rows={4} /></Page>;
  if (detail.error) return <Page title="Record payment" crumbs={[listCrumb(), { label: "Payment" }]} width="narrow"><ErrorState error={detail.error} /></Page>;
  const item = detail.data.document;
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const cashAccounts = options?.accounts.filter((account) => account.is_active && ["bank", "cash"].includes(account.subtype)) || [];
  const submit = async (event) => { event.preventDefault(); setSaving(true); setErrors({}); try { await api(`/api/documents/${id}/payment/`, { method: "POST", body: formDataFrom(values, file) }); notify("Payment posted and linked to the original entry."); navigate(`/documents/${id}/`); } catch (error) { setErrors({ ...(error.fields || {}), __all__: error.message }); } finally { setSaving(false); } };
  return (
    <Page
      title="Record payment"
      width="narrow"
      meta={<><span>{item.kind_label} {item.number}</span><span aria-hidden="true">·</span><span>{item.contact.name}</span><span aria-hidden="true">·</span><span>Balance due <span className="num font-medium text-foreground">{formatMoney(item.balance_due)}</span></span></>}
      crumbs={[listCrumb(item.kind), { label: item.number, to: `/documents/${id}/` }, { label: "Payment" }]}
    >
      <form onSubmit={submit} className="space-y-4">
        {errors.__all__ && <Callout tone="danger">{errors.__all__}</Callout>}
        <Card>
          <CardContent className="grid gap-4 pt-5 sm:grid-cols-2">
            <Field label="Payment date" required error={fieldError(errors, "date")}>
              <DatePicker required value={values.date} onChange={(value) => setValues({ ...values, date: value })} />
            </Field>
            <Field label="Amount" required error={fieldError(errors, "amount")}>
              <Input type="number" inputMode="decimal" min={0.01} max={item.balance_due} step={0.01} className="num" value={values.amount} onChange={set("amount")} />
            </Field>
            <Field label="Bank or cash account" required error={fieldError(errors, "cash_account_id")} className="sm:col-span-2">
              <Combobox required options={cashAccounts.map(accountOption)} value={String(values.cash_account_id)} onChange={(value) => setValues({ ...values, cash_account_id: value })} placeholder="Choose account" searchPlaceholder="Search accounts…" />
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
            <Button asChild><Link to={`/documents/${id}/`}>Cancel</Link></Button>
            <Button type="submit" variant="primary" loading={saving}>Post payment</Button>
          </CardFooter>
        </Card>
      </form>
    </Page>
  );
}
