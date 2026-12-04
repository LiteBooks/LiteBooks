import { useEffect, useState } from "react";
import { Link as RouterLink, useNavigate, useParams } from "react-router-dom";
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Divider,
  FormControlLabel, MenuItem, Paper, Stack, Switch, TextField, Typography,
} from "@mui/material";
import AddRounded from "@mui/icons-material/AddRounded";
import ContentCopyRounded from "@mui/icons-material/ContentCopyRounded";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import EditRounded from "@mui/icons-material/EditRounded";
import LockOpenRounded from "@mui/icons-material/LockOpenRounded";
import LockRounded from "@mui/icons-material/LockRounded";
import { api } from "../api";
import { DataTable, ErrorState, fieldError, formatDate, FormActions, LoadingState, Page, PageLoading, useApiData } from "../components/Common";
import { useApp } from "../context";

const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function PeriodsPage() {
  const { notify } = useApp();
  const { data, loading, error, reload } = useApiData("/api/periods/", []);
  const [values, setValues] = useState({ year: new Date().getFullYear(), month: new Date().getMonth() + 1 });
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const add = async (event) => { event.preventDefault(); setSaving(true); try { const response = await api("/api/periods/", { method: "POST", body: values }); notify(response.created ? "Accounting period added." : "That period already exists.", response.created ? "success" : "info"); await reload(); } catch (error) { notify(error.message, "error"); } finally { setSaving(false); } };
  const toggle = async () => { try { const response = await api(`/api/periods/${confirm.id}/toggle/`, { method: "POST" }); notify(`${confirm.label} ${response.action}.`); setConfirm(null); await reload(); } catch (error) { notify(error.message, "error"); } };
  return (
    <Page title="Monthly period locks" eyebrow="Accounting controls" crumbs={[{ label: "Settings" }, { label: "Period locks" }]}>
      <Paper component="form" onSubmit={add} variant="outlined" sx={{ p: 2, mb: 3, display: "flex", gap: 1.5, alignItems: "center", flexWrap: "wrap" }}>
        <TextField label="Year" type="number" value={values.year} onChange={(event) => setValues({ ...values, year: event.target.value })} sx={{ width: 140 }} />
        <TextField select label="Month" value={values.month} onChange={(event) => setValues({ ...values, month: event.target.value })} sx={{ width: 180 }}>{months.map((label, index) => <MenuItem key={label} value={index + 1}>{label}</MenuItem>)}</TextField>
        <Button type="submit" variant="outlined" disabled={saving} startIcon={<AddRounded />}>Add period</Button>
      </Paper>
      {loading ? <LoadingState /> : error ? <ErrorState error={error} /> : <DataTable rows={data.periods} emptyTitle="No explicit periods yet" emptyDetail="Months remain open until a period is added and closed." columns={[
        { key: "label", label: "Period", render: (row) => <Typography sx={{ fontWeight: 700 }}>{row.label}</Typography> },
        { key: "status", label: "Status", render: (row) => <Chip size="small" color={row.is_closed ? "error" : "success"} variant="outlined" icon={row.is_closed ? <LockRounded /> : <LockOpenRounded />} label={row.is_closed ? "Closed" : "Open"} /> },
        { key: "closed_by", label: "Changed by", render: (row) => row.closed_by || "—" },
        { key: "closed_at", label: "Changed at", render: (row) => row.closed_at ? formatDate(row.closed_at) : "—" },
        { key: "actions", label: "", align: "right", render: (row) => <Button size="small" color={row.is_closed ? "primary" : "error"} onClick={() => setConfirm(row)}>{row.is_closed ? "Reopen" : "Close"}</Button> },
      ]} />}
      <Dialog open={Boolean(confirm)} onClose={() => setConfirm(null)}><DialogTitle>{confirm?.is_closed ? "Reopen" : "Close"} {confirm?.label}?</DialogTitle><DialogContent><DialogContentText>{confirm?.is_closed ? "Transactions in this month will become editable again." : "New postings and edits dated in this month will be blocked."}</DialogContentText></DialogContent><DialogActions><Button onClick={() => setConfirm(null)} color="inherit">Cancel</Button><Button onClick={toggle} variant="contained" color={confirm?.is_closed ? "primary" : "error"}>{confirm?.is_closed ? "Reopen period" : "Close period"}</Button></DialogActions></Dialog>
    </Page>
  );
}

export function UsersPage() {
  const { options, notify, session } = useApp();
  const { data, loading, error, reload } = useApiData("/api/users/", []);
  const [values, setValues] = useState({ username: "", first_name: "", last_name: "", role: "viewer", password: "", is_active: true });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const remove = async () => { setDeleting(true); try { await api(`/api/users/${confirm.id}/`, { method: "DELETE" }); notify(`${confirm.username} deleted.`); setConfirm(null); await reload(); } catch (error) { notify(error.message, "error"); } finally { setDeleting(false); } };
  const submit = async (event) => { event.preventDefault(); setSaving(true); setErrors({}); try { await api("/api/users/", { method: "POST", body: values }); notify("User created."); setValues({ username: "", first_name: "", last_name: "", role: "viewer", password: "", is_active: true }); await reload(); } catch (error) { setErrors({ ...(error.fields || {}), __all__: error.message }); } finally { setSaving(false); } };
  return (
    <Page title="Users" eyebrow="Access control" crumbs={[{ label: "Settings" }, { label: "Users" }]}>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", xl: "minmax(0, 1.5fr) 380px" }, gap: 3, alignItems: "start" }}>
        <Box>{loading ? <LoadingState /> : error ? <ErrorState error={error} /> : <DataTable rows={data.users} columns={[
          { key: "username", label: "Username", render: (row) => <Typography sx={{ fontWeight: 700 }}>{row.username}</Typography> }, { key: "name", label: "Name", render: (row) => row.name || "—" },
          { key: "role", label: "Role", render: (row) => <Chip size="small" label={row.role_label} variant="outlined" /> }, { key: "status", label: "Status", render: (row) => row.is_active ? "Active" : "Inactive" },
          { key: "actions", label: "", align: "right", render: (row) => <Stack sx={{ justifyContent: "flex-end" }} direction="row" spacing={1}><Button component={RouterLink} to={`/settings/users/${row.id}/edit/`} size="small" startIcon={<EditRounded />}>Edit</Button><Button size="small" color="error" startIcon={<DeleteOutlineRounded />} disabled={row.id === session?.user?.id} onClick={() => setConfirm(row)}>Delete</Button></Stack> },
        ]} />}</Box>
        <Paper component="form" onSubmit={submit} variant="outlined" sx={{ p: 2.5 }}><Typography variant="h2" sx={{ mb: 2 }}>New user</Typography>{errors.__all__ && <Alert severity="error" sx={{ mb: 2 }}>{errors.__all__}</Alert>}<Stack spacing={2}><TextField required label="Username" value={values.username} onChange={set("username")} error={Boolean(fieldError(errors, "username"))} helperText={fieldError(errors, "username")} /><TextField label="First name" value={values.first_name} onChange={set("first_name")} /><TextField label="Last name" value={values.last_name} onChange={set("last_name")} /><TextField required select label="Role" value={values.role} onChange={set("role")}>{options?.choices.roles.map((item) => <MenuItem key={item.value} value={item.value}>{item.label}</MenuItem>)}</TextField><TextField required type="password" label="Temporary password" value={values.password} onChange={set("password")} error={Boolean(fieldError(errors, "password"))} helperText={fieldError(errors, "password") || "At least 8 characters"} /><FormControlLabel control={<Switch checked={values.is_active} onChange={(event) => setValues({ ...values, is_active: event.target.checked })} />} label="Active login" /><Button type="submit" variant="contained" disabled={saving}>Create user</Button></Stack></Paper>
      </Box>
      <Dialog open={Boolean(confirm)} onClose={() => setConfirm(null)}><DialogTitle>Delete {confirm?.username}?</DialogTitle><DialogContent><DialogContentText>This permanently removes the login. Users who have already posted transactions cannot be deleted — deactivate them instead.</DialogContentText></DialogContent><DialogActions><Button onClick={() => setConfirm(null)} color="inherit">Cancel</Button><Button onClick={remove} variant="contained" color="error" disabled={deleting}>Delete user</Button></DialogActions></Dialog>
    </Page>
  );
}

export function UserEditPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { options, notify, refreshSession, session } = useApp();
  const detail = useApiData(`/api/users/${id}/`, [id]);
  const [values, setValues] = useState({ first_name: "", last_name: "", role: "viewer", is_active: true });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  useEffect(() => { if (detail.data?.user) { const item = detail.data.user; setValues({ first_name: item.first_name, last_name: item.last_name, role: item.role, is_active: item.is_active }); } }, [detail.data]);
  if (detail.loading) return <PageLoading title="Edit user" />;
  if (detail.error) return <Page title="Edit user"><ErrorState error={detail.error} /></Page>;
  const item = detail.data.user;
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const submit = async (event) => { event.preventDefault(); setSaving(true); setErrors({}); try { await api(`/api/users/${id}/`, { method: "POST", body: values }); await refreshSession(); notify("User updated."); navigate("/settings/users/"); } catch (error) { setErrors({ ...(error.fields || {}), __all__: error.message }); } finally { setSaving(false); } };
  const remove = async () => { setDeleting(true); try { await api(`/api/users/${id}/`, { method: "DELETE" }); notify(`${item.username} deleted.`); navigate("/settings/users/"); } catch (error) { notify(error.message, "error"); setConfirm(false); } finally { setDeleting(false); } };
  return (
    <Page title={`Edit ${item.username}`} eyebrow="Access control" crumbs={[{ label: "Settings" }, { label: "Users", to: "/settings/users/" }, { label: item.username }]}>
      <Paper component="form" onSubmit={submit} variant="outlined" sx={{ p: { xs: 2, sm: 3 }, maxWidth: 650 }}>{errors.__all__ && <Alert severity="error" sx={{ mb: 2 }}>{errors.__all__}</Alert>}<Stack spacing={2}><TextField label="Username" value={item.username} disabled /><TextField label="First name" value={values.first_name} onChange={set("first_name")} /><TextField label="Last name" value={values.last_name} onChange={set("last_name")} /><TextField required select label="Role" value={values.role} onChange={set("role")}>{options?.choices.roles.map((option) => <MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>)}</TextField><FormControlLabel control={<Switch checked={values.is_active} onChange={(event) => setValues({ ...values, is_active: event.target.checked })} />} label="Active login" /></Stack><FormActions saving={saving} submitLabel="Save user" cancelTo="/settings/users/" /></Paper>
      {item.id !== session?.user?.id && (
        <Paper variant="outlined" sx={{ p: { xs: 2, sm: 3 }, mt: 3, maxWidth: 650, borderColor: "error.light" }}>
          <Typography variant="h2" sx={{ mb: 1 }}>Delete this user</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Removing the login is permanent. If this user has posted transactions, deactivate them above instead.</Typography>
          <Button color="error" variant="outlined" startIcon={<DeleteOutlineRounded />} onClick={() => setConfirm(true)}>Delete {item.username}</Button>
        </Paper>
      )}
      <Dialog open={confirm} onClose={() => setConfirm(false)}><DialogTitle>Delete {item.username}?</DialogTitle><DialogContent><DialogContentText>This permanently removes the login and cannot be undone.</DialogContentText></DialogContent><DialogActions><Button onClick={() => setConfirm(false)} color="inherit">Cancel</Button><Button onClick={remove} variant="contained" color="error" disabled={deleting}>Delete user</Button></DialogActions></Dialog>
    </Page>
  );
}

export function ProfilePage() {
  const { notify, refreshSession } = useApp();
  const detail = useApiData("/api/profile/", []);
  const [values, setValues] = useState({ username: "", first_name: "", last_name: "", current_password: "", new_password: "", confirm_password: "" });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (detail.data?.profile) {
      setValues((current) => ({ ...current, ...detail.data.profile }));
    }
  }, [detail.data]);
  if (detail.loading) return <PageLoading title="Profile settings" />;
  if (detail.error) return <Page title="Profile settings" crumbs={[{ label: "Profile settings" }]}><ErrorState error={detail.error} /></Page>;
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setErrors({});
    try {
      const response = await api("/api/profile/", { method: "POST", body: values });
      setValues((current) => ({ ...current, current_password: "", new_password: "", confirm_password: "" }));
      await refreshSession();
      notify(response.password_changed ? "Profile and password updated." : "Profile updated.");
    } catch (error) {
      setErrors({ ...(error.fields || {}), __all__: error.message });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Page title="Profile settings" eyebrow="Personal account" crumbs={[{ label: "Profile settings" }]}>
      <Paper component="form" onSubmit={submit} variant="outlined" sx={{ p: { xs: 2, sm: 3 }, maxWidth: 680 }}>
        {errors.__all__ && <Alert severity="error" sx={{ mb: 2 }}>{errors.__all__}</Alert>}
        <Stack spacing={2}>
          <TextField required autoComplete="username" label="Username" value={values.username} onChange={set("username")} error={Boolean(fieldError(errors, "username"))} helperText={fieldError(errors, "username")} />
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2 }}>
            <TextField autoComplete="given-name" label="First name" value={values.first_name} onChange={set("first_name")} />
            <TextField autoComplete="family-name" label="Last name" value={values.last_name} onChange={set("last_name")} />
          </Box>
          <Divider />
          <Typography variant="h2">Change password</Typography>
          <TextField type="password" autoComplete="current-password" label="Current password" value={values.current_password} onChange={set("current_password")} error={Boolean(fieldError(errors, "current_password"))} helperText={fieldError(errors, "current_password")} />
          <TextField type="password" autoComplete="new-password" label="New password" value={values.new_password} onChange={set("new_password")} error={Boolean(fieldError(errors, "new_password"))} helperText={fieldError(errors, "new_password")} />
          <TextField type="password" autoComplete="new-password" label="Confirm new password" value={values.confirm_password} onChange={set("confirm_password")} error={Boolean(fieldError(errors, "confirm_password"))} helperText={fieldError(errors, "confirm_password")} />
        </Stack>
        <FormActions saving={saving} submitLabel="Save profile" cancelTo="/" />
      </Paper>
    </Page>
  );
}

function Snippet({ label, value }) {
  const { notify } = useApp();
  const copy = async () => { try { await navigator.clipboard.writeText(value); notify(`${label} copied.`); } catch { notify("Copy failed. Select the text and copy it instead.", "error"); } };
  return (
    <Box>
      <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", mb: 0.5 }}><Typography sx={{ fontWeight: 700 }} variant="body2">{label}</Typography><Button size="small" startIcon={<ContentCopyRounded />} onClick={copy}>Copy</Button></Stack>
      <Box component="pre" sx={{ m: 0, p: 1.5, borderRadius: 1, bgcolor: "grey.100", fontSize: 12.5, overflowX: "auto", whiteSpace: "pre-wrap", wordBreak: "break-all" }}>{value}</Box>
    </Box>
  );
}

export function AiAccessPage() {
  const { notify, session } = useApp();
  const { data, loading, error, reload } = useApiData("/api/tokens/", []);
  const [name, setName] = useState("");
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [issued, setIssued] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const endpoint = `${window.location.origin}/mcp/`;
  const insecure = window.location.protocol === "http:" && !["localhost", "127.0.0.1"].includes(window.location.hostname);
  const create = async (event) => { event.preventDefault(); setSaving(true); setErrors({}); try { const response = await api("/api/tokens/", { method: "POST", body: { name } }); setIssued(response); setName(""); await reload(); } catch (error) { setErrors({ ...(error.fields || {}), __all__: error.message }); } finally { setSaving(false); } };
  const revoke = async () => { try { await api(`/api/tokens/${confirm.id}/`, { method: "DELETE" }); notify(`${confirm.name} revoked.`); if (issued?.token.id === confirm.id) setIssued(null); setConfirm(null); await reload(); } catch (error) { notify(error.message, "error"); } };
  const desktopConfig = issued && JSON.stringify({ mcpServers: { litebooks: { command: "npx", args: ["-y", "mcp-remote", endpoint, "--header", "Authorization:${LITEBOOKS_AUTH}", ...(insecure ? ["--allow-http"] : [])], env: { LITEBOOKS_AUTH: `Bearer ${issued.secret}` } } } }, null, 2);
  return (
    <Page title="AI access" eyebrow="Integrations" subtitle="Let an AI assistant such as Claude read your books and import bank statements through the Model Context Protocol." crumbs={[{ label: "Settings" }, { label: "AI access" }]}>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", xl: "minmax(0, 1.5fr) 380px" }, gap: 3, alignItems: "start" }}>
        <Stack spacing={3} sx={{ minWidth: 0 }}>
          {issued && (
            <Paper variant="outlined" sx={{ p: 2.5, borderColor: "success.light" }}>
              <Typography variant="h2" sx={{ mb: 1 }}>Connect {issued.token.name}</Typography>
              <Alert severity="warning" sx={{ mb: 2 }}>This token is shown only once. Anyone who has it can act in LiteBooks as {session.user.name} ({session.user.role_label}).</Alert>
              <Stack spacing={2}>
                <Snippet label="Token" value={issued.secret} />
                <Snippet label="Claude Code" value={`claude mcp add --transport http litebooks ${endpoint} --header "Authorization: Bearer ${issued.secret}"`} />
                <Snippet label="Claude Desktop and other apps (claude_desktop_config.json)" value={desktopConfig} />
              </Stack>
            </Paper>
          )}
          {loading ? <LoadingState /> : error ? <ErrorState error={error} /> : <DataTable rows={data.tokens} emptyTitle="No tokens yet" emptyDetail="Create a token for each assistant you connect, so you can revoke one without affecting the others." columns={[
            { key: "name", label: "Name", render: (row) => <Typography sx={{ fontWeight: 700 }}>{row.name}</Typography> },
            { key: "hint", label: "Token", render: (row) => <Typography sx={{ fontFamily: "monospace" }} variant="body2">…{row.hint}</Typography> },
            { key: "created_at", label: "Created", render: (row) => formatDate(row.created_at) },
            { key: "last_used_at", label: "Last used", render: (row) => row.last_used_at ? formatDate(row.last_used_at) : "Never" },
            { key: "actions", label: "", align: "right", render: (row) => <Button size="small" color="error" startIcon={<DeleteOutlineRounded />} onClick={() => setConfirm(row)}>Revoke</Button> },
          ]} />}
        </Stack>
        <Paper component="form" onSubmit={create} variant="outlined" sx={{ p: 2.5 }}>
          <Typography variant="h2" sx={{ mb: 1 }}>New token</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>The assistant gets your role: viewers can only read, bookkeepers can import and edit transactions, and administrators can also change the chart of accounts. Imports are checked with a dry run before anything is posted.</Typography>
          {errors.__all__ && <Alert severity="error" sx={{ mb: 2 }}>{errors.__all__}</Alert>}
          <Stack spacing={2}>
            <TextField required label="Name" placeholder="Claude Desktop" value={name} onChange={(event) => setName(event.target.value)} error={Boolean(fieldError(errors, "name"))} helperText={fieldError(errors, "name")} />
            <Button type="submit" variant="contained" disabled={saving}>Create token</Button>
          </Stack>
        </Paper>
      </Box>
      <Dialog open={Boolean(confirm)} onClose={() => setConfirm(null)}><DialogTitle>Revoke {confirm?.name}?</DialogTitle><DialogContent><DialogContentText>Assistants using this token lose access immediately.</DialogContentText></DialogContent><DialogActions><Button onClick={() => setConfirm(null)} color="inherit">Cancel</Button><Button onClick={revoke} variant="contained" color="error">Revoke token</Button></DialogActions></Dialog>
    </Page>
  );
}

export function ImportSettingsPage() {
  const { session, notify } = useApp();
  const canEdit = session.permissions.administer;
  const detail = useApiData("/api/imports/settings/", []);
  const [days, setDays] = useState("");
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (detail.data?.settings) setDays(String(detail.data.settings.transfer_match_window_days)); }, [detail.data]);
  if (detail.loading) return <PageLoading title="Statement imports" />;
  if (detail.error) return <Page title="Statement imports"><ErrorState error={detail.error} /></Page>;
  const max = detail.data.settings.max_window_days;
  const submit = async (event) => {
    event.preventDefault();
    setSaving(true); setErrors({});
    try { await api("/api/imports/settings/", { method: "POST", body: { transfer_match_window_days: days } }); notify("Import settings saved."); await detail.reload(); } catch (failure) { setErrors({ ...(failure.fields || {}), __all__: failure.message }); } finally { setSaving(false); }
  };
  return (
    <Page title="Statement imports" eyebrow="Company settings" subtitle="How imported bank, cash, and credit card statement rows are matched to transactions already on the books." crumbs={[{ label: "Settings" }, { label: "Statement imports" }]}>
      <Paper component="form" onSubmit={submit} variant="outlined" sx={{ p: { xs: 2, sm: 3 }, maxWidth: 680 }}>
        {errors.__all__ && <Alert severity="error" sx={{ mb: 2 }}>{errors.__all__}</Alert>}
        <Typography variant="h2" sx={{ mb: 1 }}>Transfer matching</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>A transfer between two of the business's own accounts, such as paying the credit card from checking, appears on both statements. When the second statement is imported, its row is linked to the transfer already booked instead of being posted twice. The amounts must match to the cent, and the dates may differ by up to this many days to allow for ACH settlement.</Typography>
        <TextField required type="number" label="Match window (days)" value={days} onChange={(event) => setDays(event.target.value)} disabled={!canEdit} slotProps={{ htmlInput: { min: 0, max, step: 1 } }} error={Boolean(fieldError(errors, "transfer_match_window_days"))} helperText={fieldError(errors, "transfer_match_window_days") || `0 to ${max} days. A row dated exactly this many days away still matches.`} sx={{ width: 260 }} />
        {canEdit && <Stack direction="row" sx={{ justifyContent: "flex-end", mt: 3 }}><Button type="submit" variant="contained" disabled={saving}>Save settings</Button></Stack>}
      </Paper>
    </Page>
  );
}

const channelHelp = {
  discord: "In Discord: Server Settings → Integrations → Webhooks → New Webhook, choose the channel, then Copy Webhook URL.",
  slack: "In Slack: create an app with Incoming Webhooks turned on, add a webhook to a channel, and copy its URL.",
  ntfy: "A topic URL such as https://ntfy.sh/your-long-random-topic (or your own ntfy server). Anyone who knows the topic can read it, so make it hard to guess.",
  webhook: "Any URL that accepts a JSON POST: Home Assistant, Zapier, n8n, or your own script.",
};

function formatDateTime(value) {
  return value ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value)) : "Never";
}

export function SchedulerStatus({ scheduler }) {
  if (!scheduler) return null;
  if (scheduler.running) return <Alert severity={scheduler.last_error ? "warning" : "success"} sx={{ mb: 3 }}>Reminder scheduler is running (last check {formatDateTime(scheduler.last_run_at)}). Reminder times are in {scheduler.time_zone}.{scheduler.last_error && " Its last run reported an error; check the web container logs."}</Alert>;
  return <Alert severity="warning" sx={{ mb: 3 }}>The reminder scheduler {scheduler.last_run_at ? `last ran ${formatDateTime(scheduler.last_run_at)}` : "has not run yet"}, so reminders are not being sent. It starts with the web container unless LITEBOOKS_REMINDERS_ENABLED=false; when running LiteBooks outside Docker, run <code>python manage.py send_reminders --loop</code>.</Alert>;
}

export function NotificationsPage() {
  const { notify } = useApp();
  const { data, loading, error, reload } = useApiData("/api/notifications/channels/", []);
  const blank = { name: "", kind: "discord", url: "" };
  const [values, setValues] = useState(blank);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const create = async (event) => {
    event.preventDefault(); setSaving(true); setErrors({});
    try { const response = await api("/api/notifications/channels/", { method: "POST", body: values }); setValues(blank); await reload(); notify(`${response.channel.name} added. Send a test to check it.`); }
    catch (failure) { setErrors({ ...(failure.fields || {}), __all__: failure.message }); }
    finally { setSaving(false); }
  };
  const test = async (row) => {
    setTesting(row.id);
    try { await api(`/api/notifications/channels/${row.id}/test/`, { method: "POST" }); notify(`Test message sent to ${row.name}.`); }
    catch (failure) { notify(failure.message, "error"); }
    finally { setTesting(null); await reload(); }
  };
  const toggle = async (row) => { try { await api(`/api/notifications/channels/${row.id}/`, { method: "POST", body: { name: row.name, kind: row.kind, is_active: !row.is_active } }); await reload(); } catch (failure) { notify(failure.message, "error"); } };
  const remove = async () => { try { await api(`/api/notifications/channels/${confirm.id}/`, { method: "DELETE" }); notify(`${confirm.name} removed.`); setConfirm(null); await reload(); } catch (failure) { notify(failure.message, "error"); } };
  return (
    <Page title="Notifications" eyebrow="Integrations" subtitle="Where LiteBooks posts credit card payment reminders. Set each card's due date and reminder times on its account page." crumbs={[{ label: "Settings" }, { label: "Notifications" }]}>
      {data && <SchedulerStatus scheduler={data.scheduler} />}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", xl: "minmax(0, 1.5fr) 380px" }, gap: 3, alignItems: "start" }}>
        <Box sx={{ minWidth: 0 }}>{loading ? <LoadingState /> : error ? <ErrorState error={error} /> : <DataTable rows={data.channels} emptyTitle="No channels yet" emptyDetail="Add a Discord webhook (or Slack, ntfy, or any webhook) to start receiving reminders." columns={[
          { key: "name", label: "Name", render: (row) => <><Typography sx={{ fontWeight: 700 }}>{row.name}</Typography><Typography variant="caption" color="text.secondary" sx={{ fontFamily: "monospace" }}>{row.url_hint}</Typography></> },
          { key: "kind", label: "Type", render: (row) => <Chip size="small" variant="outlined" label={row.kind_label} /> },
          { key: "status", label: "Status", render: (row) => !row.is_active ? <Chip size="small" label="Off" /> : row.last_error ? <Chip size="small" color="error" variant="outlined" label="Failing" title={row.last_error} /> : <Chip size="small" color="success" variant="outlined" label="On" /> },
          { key: "last_sent_at", label: "Last delivered", render: (row) => <>{formatDateTime(row.last_sent_at)}{row.last_error && <Typography variant="caption" color="error" sx={{ display: "block", maxWidth: 260 }}>{row.last_error}</Typography>}</> },
          { key: "actions", label: "", align: "right", render: (row) => <Stack direction="row" spacing={1} sx={{ justifyContent: "flex-end" }}><Button size="small" disabled={testing === row.id} onClick={() => test(row)}>{testing === row.id ? "Sending…" : "Send test"}</Button><Button size="small" color="inherit" onClick={() => toggle(row)}>{row.is_active ? "Turn off" : "Turn on"}</Button><Button size="small" color="error" startIcon={<DeleteOutlineRounded />} onClick={() => setConfirm(row)}>Delete</Button></Stack> },
        ]} />}</Box>
        <Paper component="form" onSubmit={create} variant="outlined" sx={{ p: 2.5 }}>
          <Typography variant="h2" sx={{ mb: 2 }}>New channel</Typography>
          {errors.__all__ && <Alert severity="error" sx={{ mb: 2 }}>{errors.__all__}</Alert>}
          <Stack spacing={2}>
            <TextField required select label="Type" value={values.kind} onChange={set("kind")}>{(data?.kinds || []).map((item) => <MenuItem key={item.value} value={item.value}>{item.label}</MenuItem>)}</TextField>
            <TextField required label="Name" placeholder="#finance on Discord" value={values.name} onChange={set("name")} error={Boolean(fieldError(errors, "name"))} helperText={fieldError(errors, "name")} />
            <TextField required label="URL" type="url" autoComplete="off" value={values.url} onChange={set("url")} error={Boolean(fieldError(errors, "url"))} helperText={fieldError(errors, "url") || channelHelp[values.kind]} />
            <Alert severity="info" variant="outlined">Treat the URL like a password: anyone who has it can post to that channel. LiteBooks shows only its last few characters after saving.</Alert>
            <Button type="submit" variant="contained" disabled={saving}>Add channel</Button>
          </Stack>
        </Paper>
      </Box>
      <Dialog open={Boolean(confirm)} onClose={() => setConfirm(null)}><DialogTitle>Delete {confirm?.name}?</DialogTitle><DialogContent><DialogContentText>Cards that remind through this channel stop posting to it. Its delivery history is removed too.</DialogContentText></DialogContent><DialogActions><Button onClick={() => setConfirm(null)} color="inherit">Cancel</Button><Button onClick={remove} variant="contained" color="error">Delete channel</Button></DialogActions></Dialog>
    </Page>
  );
}
