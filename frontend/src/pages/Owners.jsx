import { useEffect, useState } from "react";
import { Link as RouterLink, useNavigate, useParams } from "react-router-dom";
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Link, MenuItem, Paper, Stack, TextField, Tooltip, Typography } from "@mui/material";
import AddRounded from "@mui/icons-material/AddRounded";
import AttachFileRounded from "@mui/icons-material/AttachFileRounded";
import EditRounded from "@mui/icons-material/EditRounded";
import LinkRounded from "@mui/icons-material/LinkRounded";
import PersonAddRounded from "@mui/icons-material/PersonAddRounded";
import { api, formDataFrom } from "../api";
import { DataTable, DateField, ErrorState, fieldError, formatDate, formatMoney, FormActions, LoadingState, localToday, Page, PageLoading, SubmitButton, useApiData } from "../components/Common";
import { useApp } from "../context";

function StatementLinkDialog({ activity, onClose, onSaved }) {
  const { options, notify } = useApp();
  const [values, setValues] = useState({ statement_account_id: activity.cash_account?.id || "", date: activity.date, description: "", amount: activity.statement_amount || "", reference: "", occurrence: "0" });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const accounts = options?.accounts.filter((item) => item.is_active && ["bank", "cash"].includes(item.subtype)) || [];
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const field = (key) => ({ error: Boolean(fieldError(errors, key)), helperText: fieldError(errors, key) });
  const save = async (event) => {
    event.preventDefault(); setSaving(true); setErrors({});
    try {
      const result = await api(`/api/owners/activity/${activity.id}/link/`, { method: "POST", body: values });
      notify(result.warnings.length ? `Linked to the statement row. ${result.warnings.join(" ")}` : "Linked to the statement row.", result.warnings.length ? "warning" : "success");
      onSaved();
    } catch (failure) { setErrors({ ...(failure.fields || {}), __all__: failure.fields?.__all__ ? fieldError(failure.fields, "__all__") : failure.message }); } finally { setSaving(false); }
  };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" component="form" onSubmit={save}>
      <DialogTitle>Link to statement row</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Enter the row for this {activity.kind_label.toLowerCase()} exactly as the bank statement shows it. Nothing new is posted. When that statement is imported later, the row is skipped because it is already on the books.
        </Typography>
        {errors.__all__ && <Alert severity="error" sx={{ mb: 2 }}>{errors.__all__}</Alert>}
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2, pt: 0.5 }}>
          <TextField required select size="small" label="Statement account" value={values.statement_account_id} onChange={set("statement_account_id")} sx={{ gridColumn: { sm: "1 / -1" } }} {...field("statement_account_id")}>{accounts.map((item) => <MenuItem key={item.id} value={item.id}>{item.display_name}</MenuItem>)}</TextField>
          <DateField required label="Row date" value={values.date} onChange={(value) => setValues({ ...values, date: value })} {...field("date")} />
          <TextField required size="small" label="Amount on statement" slotProps={{ htmlInput: { inputMode: "decimal" } }} value={values.amount} onChange={set("amount")} error={Boolean(fieldError(errors, "amount"))} helperText={fieldError(errors, "amount") || "Positive for money in, negative for money out."} />
          <TextField required size="small" label="Description" value={values.description} onChange={set("description")} sx={{ gridColumn: { sm: "1 / -1" } }} error={Boolean(fieldError(errors, "description"))} helperText={fieldError(errors, "description") || "Copy it from the statement without rewording it."} />
          <TextField size="small" label="Bank reference (optional)" value={values.reference} onChange={set("reference")} {...field("reference")} />
          <TextField size="small" type="number" label="Identical row number" value={values.occurrence} onChange={set("occurrence")} slotProps={{ htmlInput: { min: 0, step: 1 } }} error={Boolean(fieldError(errors, "occurrence"))} helperText={fieldError(errors, "occurrence") || "0 unless the statement repeats this exact row on the same day."} />
        </Box>
      </DialogContent>
      <DialogActions><Button onClick={onClose} color="inherit">Cancel</Button><SubmitButton saving={saving}>Link row</SubmitButton></DialogActions>
    </Dialog>
  );
}

export function OwnersList() {
  const { session } = useApp();
  const { data, loading, error, reload } = useApiData("/api/owners/", []);
  const [linking, setLinking] = useState(null);
  return (
    <Page title="Owner balances" eyebrow="Equity and liabilities" crumbs={[{ label: "Owners" }]} actions={session.permissions.edit_books && <><Button component={RouterLink} to="/contacts/new/?kind=owner" variant="outlined" startIcon={<PersonAddRounded />}>New owner</Button><Button component={RouterLink} to="/owners/activity/new/" variant="contained" startIcon={<AddRounded />}>New owner activity</Button></>}>
      {loading ? <LoadingState /> : error ? <ErrorState error={error} /> : <>
        <DataTable rows={data.owners} getKey={(row) => row.owner.id} emptyTitle="No owners yet" emptyDetail="Add an owner, then post owner activity to begin." columns={[
          { key: "owner", label: "Owner", render: (row) => session.permissions.edit_books ? <Link sx={{ fontWeight: 700 }} component={RouterLink} to={`/contacts/${row.owner.id}/edit/`}>{row.owner.name}</Link> : <Typography sx={{ fontWeight: 700 }}>{row.owner.name}</Typography> },
          { key: "contributions", label: "Contributions", align: "right", render: (row) => formatMoney(row.contributions) },
          { key: "draws", label: "Draws", align: "right", render: (row) => formatMoney(row.draws) },
          { key: "owed", label: "Amount owed to owner", align: "right", render: (row) => <Typography sx={{ fontWeight: 700 }}>{formatMoney(row.owed)}</Typography> },
        ]} />
        <Typography variant="h2" sx={{ mt: 4, mb: 1.5 }}>Recent activity</Typography>
        <DataTable rows={data.activities} emptyTitle="No owner activity yet" columns={[
          { key: "date", label: "Date", render: (row) => formatDate(row.date) }, { key: "owner", label: "Owner", render: (row) => row.owner.name },
          { key: "kind", label: "Type", render: (row) => row.kind_label }, { key: "entry", label: "Entry", render: (row) => <Link component={RouterLink} to={`/transactions/${row.entry.id}/`}>{row.entry.number}</Link> },
          { key: "amount", label: "Amount", align: "right", render: (row) => formatMoney(row.amount) },
          { key: "statement", label: "Statement", render: (row) => row.linked_to_statement ? <Tooltip title={`Linked to a ${row.cash_account?.display_name || "bank"} statement row, so importing that statement will not book it again.`}><Chip size="small" color="success" variant="outlined" icon={<LinkRounded />} label="Linked to statement" /></Tooltip> : <Chip size="small" variant="outlined" label="Not linked" /> },
          ...(session.permissions.edit_books ? [{ key: "actions", label: "", align: "right", sx: { whiteSpace: "nowrap" }, render: (row) => row.can_edit && <>
            {!row.linked_to_statement && <Tooltip title="Link to statement row"><IconButton size="small" onClick={() => setLinking(row)} aria-label={`Link ${row.entry.number} to a statement row`}><LinkRounded fontSize="small" /></IconButton></Tooltip>}
            <Tooltip title="Edit owner activity"><IconButton size="small" component={RouterLink} to={`/owners/activity/${row.id}/edit/`} aria-label={`Edit ${row.entry.number}`}><EditRounded fontSize="small" /></IconButton></Tooltip>
          </> }] : []),
        ]} />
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
  if (editing && detail.loading) return <PageLoading title="Edit owner activity" />;
  if (editing && detail.error) return <Page title="Edit owner activity"><ErrorState error={detail.error} /></Page>;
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
  const submit = async (event) => { event.preventDefault(); setSaving(true); setErrors({}); try { const response = await api(editing ? `/api/owners/activity/${id}/` : "/api/owners/", { method: "POST", body: formDataFrom(values, file) }); notify(editing ? "Owner activity updated." : "Owner activity posted."); navigate(`/transactions/${response.entry_id}/`); } catch (error) { setErrors({ ...(error.fields || {}), __all__: error.message }); } finally { setSaving(false); } };
  const title = editing ? `Edit ${original.kind_label.toLowerCase()} ${original.entry.number}` : "New owner activity";
  return (
    <Page title={title} eyebrow="Equity and liabilities" crumbs={[{ label: "Owners", to: "/owners/" }, ...(editing ? [{ label: original.entry.number, to: `/transactions/${original.entry.id}/` }, { label: "Edit" }] : [{ label: "New activity" }])]}>
      <Paper component="form" onSubmit={submit} variant="outlined" sx={{ p: { xs: 2, sm: 3 }, maxWidth: 760 }}>
        {errors.__all__ && <Alert severity="error" sx={{ mb: 2 }}>{errors.__all__}</Alert>}
        {!editing && missing.length > 0 && <Alert severity="warning" sx={{ mb: 2 }}>
          <Typography variant="body2" sx={{ mb: .5 }}>Owner activity cannot be posted until this setup is in place:</Typography>
          <Stack component="ul" spacing={.25} sx={{ m: 0, pl: 2.5 }}>{missing.map((item) => <Typography key={item.key} component="li" variant="body2">
            This ledger has no {item.need}. {item.allowed ? <Link component={RouterLink} to={item.to}>{item.action}</Link> : item.fallback}
          </Typography>)}</Stack>
        </Alert>}
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2 }}>
          <TextField required select label="Owner" value={values.owner_id} onChange={set("owner_id")}><MenuItem value="">Choose owner</MenuItem>{owners.map((item) => <MenuItem key={item.id} value={item.id}>{item.name}</MenuItem>)}</TextField>
          <TextField required select label="Activity type" value={values.kind} onChange={(event) => setValues({ ...values, kind: event.target.value, offset_account_id: "" })}>{options?.choices.owner_activity_kinds.map((item) => <MenuItem key={item.value} value={item.value}>{item.label}</MenuItem>)}</TextField>
          <DateField required label="Date" value={values.date} onChange={(value) => setValues({ ...values, date: value })} />
          <TextField required type="number" label="Amount" value={values.amount} onChange={set("amount")} slotProps={{ htmlInput: { min: .01, step: .01 } }} />
          <TextField required select label="Bank or cash account" value={values.cash_account_id} onChange={set("cash_account_id")}><MenuItem value="">Choose account</MenuItem>{cash.map((item) => <MenuItem key={item.id} value={item.id}>{item.display_name}</MenuItem>)}</TextField>
          <TextField required select label="Owner equity or loan account" value={values.offset_account_id} onChange={set("offset_account_id")}><MenuItem value="">Choose account</MenuItem>{offsets.map((item) => <MenuItem key={item.id} value={item.id}>{item.display_name}</MenuItem>)}</TextField>
          <TextField multiline minRows={3} label="Memo" value={values.memo} onChange={set("memo")} sx={{ gridColumn: { sm: "1 / -1" } }} />
        </Box>
        <Button component="label" variant="outlined" startIcon={<AttachFileRounded />} sx={{ mt: 2 }}>{file ? file.name : "Add attachment"}<input hidden type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(event) => setFile(event.target.files?.[0] || null)} /></Button>
        <FormActions saving={saving} submitLabel={editing ? "Save changes" : "Post owner activity"} cancelTo={editing ? `/transactions/${original.entry.id}/` : "/owners/"} />
      </Paper>
    </Page>
  );
}
