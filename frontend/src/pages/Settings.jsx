import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { Bell, Bot, CalendarRange, Copy, Lock, LockOpen, Pencil, Plus, Power, Send, Trash2, UserPlus } from "lucide-react";
import { api } from "../api";
import { ErrorState, fieldError, formatDate, LoadingState, useApiData } from "../components/Common";
import { useApp } from "../context";
import { fadeUp } from "@/lib/motion";
import {
  Badge, Button, Callout, Card, CardContent, CardFooter, CardHeader, CodeBlock, ConfirmDialog, DataTable, Dialog,
  EmptyState, Field, Input, MenuItem, MenuSeparator, Page, Select, Separator,
  Skeleton, SwitchField,
} from "@/components/ui";

const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** A card-shaped placeholder for settings forms while they load. */
function FormSkeleton({ fields = 4 }) {
  return (
    <Card>
      <div className="space-y-2 px-5 pt-4 pb-3"><Skeleton className="h-4 w-32" /><Skeleton className="h-3.5 w-64" /></div>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        {Array.from({ length: fields }, (_, index) => <div key={index} className="space-y-2"><Skeleton className="h-3.5 w-20" /><Skeleton className="h-9 w-full" /></div>)}
      </CardContent>
    </Card>
  );
}

/** Runs action on each row in turn and returns how many succeeded; reports the first failure. */
async function eachInTurn(rows, action, notify) {
  let done = 0;
  try { for (const row of rows) { await action(row); done += 1; } }
  catch (error) { notify(done ? `${done} done, then: ${error.message}` : error.message, "error"); }
  return done;
}

const count = (rows, noun) => `${rows.length} ${noun}${rows.length === 1 ? "" : "s"}`;

export function PeriodsPage() {
  const { notify } = useApp();
  const { data, loading, error, reload } = useApiData("/api/periods/", []);
  const [values, setValues] = useState({ year: new Date().getFullYear(), month: new Date().getMonth() + 1 });
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [toggling, setToggling] = useState(false);
  const add = async (event) => { event.preventDefault(); setSaving(true); try { const response = await api("/api/periods/", { method: "POST", body: values }); notify(response.created ? "Accounting period added." : "That period already exists.", response.created ? "success" : "info"); await reload(); } catch (error) { notify(error.message, "error"); } finally { setSaving(false); } };
  // confirm: { rows, reopen } — rows all closed (reopen) or all open (close).
  const toggle = async () => {
    setToggling(true);
    const { rows, reopen } = confirm;
    const done = await eachInTurn(rows, (row) => api(`/api/periods/${row.id}/toggle/`, { method: "POST" }), notify);
    if (done === rows.length) { notify(rows.length > 1 ? `${count(rows, "period")} ${reopen ? "reopened" : "closed"}.` : `${rows[0].label} ${reopen ? "reopened" : "closed"}.`); setConfirm(null); }
    if (done) await reload();
    setToggling(false);
  };
  const ask = (rows, reopen) => setConfirm({ rows, reopen });
  return (
    <Page title="Period locks" description="Close a month to block new postings and edits dated in it." width="medium">
      <div className="space-y-6">
        <Card>
          <CardHeader title="Add a period" description="Months stay open until you add them here and close them." />
          <form onSubmit={add}>
            <CardContent className="grid items-end gap-4 sm:grid-cols-[10rem_minmax(0,14rem)_auto]">
              <Field label="Year">
                <Input type="number" value={values.year} onChange={(event) => setValues({ ...values, year: event.target.value })} />
              </Field>
              <Field label="Month">
                <Select value={values.month} onChange={(event) => setValues({ ...values, month: Number(event.target.value) })}>
                  {months.map((label, index) => <option key={label} value={index + 1}>{label}</option>)}
                </Select>
              </Field>
              <Button type="submit" loading={saving} className="justify-self-start"><Plus />Add period</Button>
            </CardContent>
          </form>
        </Card>
        {loading ? <LoadingState rows={4} /> : error ? <ErrorState error={error} /> : (
          <DataTable
            rows={data.periods}
            empty={<EmptyState icon={CalendarRange} title="No periods yet" description="Months remain open until a period is added and closed." />}
            columns={[
              { key: "label", label: "Period", render: (row) => <span className="font-medium">{row.label}</span> },
              { key: "status", label: "Status", render: (row) => row.is_closed ? <Badge tone="danger"><Lock />Closed</Badge> : <Badge tone="success"><LockOpen />Open</Badge> },
              { key: "closed_by", label: "Changed by", headerClassName: "hidden md:table-cell", className: "hidden md:table-cell text-muted-foreground", render: (row) => row.closed_by || "—" },
              { key: "closed_at", label: "Changed", headerClassName: "hidden sm:table-cell", className: "hidden sm:table-cell text-muted-foreground", render: (row) => row.closed_at ? formatDate(row.closed_at) : "—" },
              { key: "toggle", label: <span className="sr-only">Close or reopen</span>, align: "right", render: (row) => <Button size="sm" variant={row.is_closed ? "secondary" : "danger-ghost"} onClick={() => ask([row], row.is_closed)}>{row.is_closed ? "Reopen" : "Close"}</Button> },
            ]}
            rowLabel={(row) => row.label}
            actionsColumn={false}
            rowActions={(row) => row.is_closed
              ? <MenuItem icon={LockOpen} onSelect={() => ask([row], true)}>Reopen period</MenuItem>
              : <MenuItem icon={Lock} tone="danger" onSelect={() => ask([row], false)}>Close period</MenuItem>}
            batchActions={(rows) => {
              const open = rows.filter((row) => !row.is_closed);
              const closed = rows.filter((row) => row.is_closed);
              return (
                <>
                  {closed.length > 0 && <Button size="sm" variant="ghost" onClick={() => ask(closed, true)}><LockOpen />Reopen{closed.length !== rows.length ? ` ${closed.length}` : ""}</Button>}
                  {open.length > 0 && <Button size="sm" variant="danger-ghost" onClick={() => ask(open, false)}><Lock />Close{open.length !== rows.length ? ` ${open.length}` : ""}</Button>}
                </>
              );
            }}
          />
        )}
      </div>
      <ConfirmDialog
        open={Boolean(confirm)}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={confirm && `${confirm.reopen ? "Reopen" : "Close"} ${confirm.rows.length > 1 ? count(confirm.rows, "period") : confirm.rows[0].label}?`}
        description={confirm?.reopen
          ? `Transactions in ${confirm.rows.length > 1 ? "these months" : "this month"} will become editable again.`
          : `New postings and edits dated in ${confirm?.rows.length > 1 ? "these months" : "this month"} will be blocked.`}
        confirmLabel={confirm && `${confirm.reopen ? "Reopen" : "Close"} ${confirm.rows.length > 1 ? count(confirm.rows, "period") : "period"}`}
        tone={confirm?.reopen ? "primary" : "danger"}
        loading={toggling}
        onConfirm={toggle}
      />
    </Page>
  );
}

const blankUser = { username: "", first_name: "", last_name: "", role: "viewer", password: "", is_active: true };

export function UsersPage() {
  const { options, notify, session } = useApp();
  const navigate = useNavigate();
  const { data, loading, error, reload } = useApiData("/api/users/", []);
  const [adding, setAdding] = useState(false);
  const [values, setValues] = useState(blankUser);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const remove = async () => {
    setDeleting(true);
    const done = await eachInTurn(confirm, (row) => api(`/api/users/${row.id}/`, { method: "DELETE" }), notify);
    if (done === confirm.length) { notify(confirm.length > 1 ? `${count(confirm, "user")} deleted.` : `${confirm[0].username} deleted.`); setConfirm(null); }
    if (done) await reload();
    setDeleting(false);
  };
  const isSelf = (row) => row.id === session?.user?.id;
  const submit = async (event) => { event.preventDefault(); setSaving(true); setErrors({}); try { await api("/api/users/", { method: "POST", body: values }); notify("User created."); setValues(blankUser); setAdding(false); await reload(); } catch (error) { setErrors({ ...(error.fields || {}), __all__: error.message }); } finally { setSaving(false); } };
  const openAdd = () => { setErrors({}); setAdding(true); };
  return (
    <Page title="Users" description="Who can sign in and what they can do." width="medium" actions={<Button variant="primary" onClick={openAdd}><UserPlus />Add user</Button>}>
      {loading ? <LoadingState rows={4} /> : error ? <ErrorState error={error} /> : (
        <DataTable
          rows={data.users}
          rowHref={(row) => `/settings/users/${row.id}/edit/`}
          empty={<EmptyState title="No users yet" action={<Button variant="primary" onClick={openAdd}><UserPlus />Add user</Button>} />}
          columns={[
            { key: "username", label: "Username", render: (row) => <span className="font-medium">{row.username}</span> },
            { key: "name", label: "Name", headerClassName: "hidden sm:table-cell", className: "hidden sm:table-cell", render: (row) => row.name || <span className="text-subtle-foreground">—</span> },
            { key: "role", label: "Role", headerClassName: "hidden md:table-cell", className: "hidden md:table-cell text-muted-foreground", render: (row) => row.role_label },
            { key: "status", label: "Status", render: (row) => row.is_active ? <Badge tone="success" dot>Active</Badge> : <Badge>Inactive</Badge> },
          ]}
          rowLabel={(row) => row.username}
          rowActions={(row) => (
            <>
              <MenuItem icon={Pencil} onSelect={() => navigate(`/settings/users/${row.id}/edit/`)}>Edit</MenuItem>
              <MenuSeparator />
              <MenuItem icon={Trash2} tone="danger" disabled={isSelf(row)} onSelect={() => setConfirm([row])}>Delete</MenuItem>
            </>
          )}
          batchActions={(rows) => {
            const others = rows.filter((row) => !isSelf(row));
            return <Button size="sm" variant="danger-ghost" disabled={!others.length} onClick={() => setConfirm(others)}><Trash2 />Delete{others.length && others.length !== rows.length ? ` ${others.length}` : ""}</Button>;
          }}
        />
      )}
      <Dialog
        open={adding}
        onOpenChange={setAdding}
        title="Add user"
        description="They sign in with this username and temporary password."
        footer={<><Button onClick={() => setAdding(false)}>Cancel</Button><Button type="submit" form="new-user-form" variant="primary" loading={saving}>Create user</Button></>}
      >
        <form id="new-user-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          {errors.__all__ && <Callout tone="danger" className="sm:col-span-2">{errors.__all__}</Callout>}
          <Field label="Username" required error={fieldError(errors, "username")} className="sm:col-span-2">
            <Input autoComplete="off" value={values.username} onChange={set("username")} />
          </Field>
          <Field label="First name"><Input value={values.first_name} onChange={set("first_name")} /></Field>
          <Field label="Last name"><Input value={values.last_name} onChange={set("last_name")} /></Field>
          <Field label="Role" required>
            <Select value={values.role} onChange={set("role")}>
              {options?.choices.roles.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </Select>
          </Field>
          <Field label="Temporary password" required error={fieldError(errors, "password")} hint="At least 8 characters">
            <Input type="password" autoComplete="new-password" value={values.password} onChange={set("password")} />
          </Field>
          <SwitchField className="sm:col-span-2" label="Active login" description="Inactive users can't sign in." checked={values.is_active} onCheckedChange={(checked) => setValues({ ...values, is_active: checked })} />
        </form>
      </Dialog>
      <ConfirmDialog
        open={Boolean(confirm)}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={confirm && `Delete ${confirm.length > 1 ? count(confirm, "user") : confirm[0].username}?`}
        description={`This permanently removes ${confirm?.length > 1 ? "the logins" : "the login"}. Users who have already posted transactions cannot be deleted — deactivate them instead.`}
        confirmLabel={confirm?.length > 1 ? `Delete ${count(confirm, "user")}` : "Delete user"}
        loading={deleting}
        onConfirm={remove}
      />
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
  const crumbs = [{ label: "Users", to: "/settings/users/" }];
  if (detail.loading) return <Page title="Edit user" crumbs={[...crumbs, { label: "Edit" }]} width="medium"><FormSkeleton /></Page>;
  if (detail.error) return <Page title="Edit user" crumbs={[...crumbs, { label: "Edit" }]} width="medium"><ErrorState error={detail.error} /></Page>;
  const item = detail.data.user;
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const submit = async (event) => { event.preventDefault(); setSaving(true); setErrors({}); try { await api(`/api/users/${id}/`, { method: "POST", body: values }); await refreshSession(); notify("User updated."); navigate("/settings/users/"); } catch (error) { setErrors({ ...(error.fields || {}), __all__: error.message }); } finally { setSaving(false); } };
  const remove = async () => { setDeleting(true); try { await api(`/api/users/${id}/`, { method: "DELETE" }); notify(`${item.username} deleted.`); navigate("/settings/users/"); } catch (error) { notify(error.message, "error"); setConfirm(false); } finally { setDeleting(false); } };
  return (
    <Page title={`Edit ${item.username}`} crumbs={[...crumbs, { label: item.username }]} width="medium">
      <div className="space-y-6">
        <Card>
          <CardHeader title="Details" description="Name, role, and whether they can sign in." />
          <form onSubmit={submit}>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              {errors.__all__ && <Callout tone="danger" className="sm:col-span-2">{errors.__all__}</Callout>}
              <Field label="Username" hint="Usernames can't be changed here." className="sm:col-span-2"><Input value={item.username} disabled /></Field>
              <Field label="First name" error={fieldError(errors, "first_name")}><Input value={values.first_name} onChange={set("first_name")} /></Field>
              <Field label="Last name" error={fieldError(errors, "last_name")}><Input value={values.last_name} onChange={set("last_name")} /></Field>
              <Field label="Role" required error={fieldError(errors, "role")}>
                <Select value={values.role} onChange={set("role")}>
                  {options?.choices.roles.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </Select>
              </Field>
              <SwitchField className="self-end pb-1.5" label="Active login" description="Inactive users can't sign in." checked={values.is_active} onCheckedChange={(checked) => setValues({ ...values, is_active: checked })} />
            </CardContent>
            <CardFooter className="justify-end">
              <Button asChild><Link to="/settings/users/">Cancel</Link></Button>
              <Button type="submit" variant="primary" loading={saving}>Save user</Button>
            </CardFooter>
          </form>
        </Card>
        {item.id !== session?.user?.id && (
          <Card>
            <CardHeader
              title="Delete this user"
              description="Removing the login is permanent. If they've posted transactions, deactivate them instead."
              action={<Button variant="danger-ghost" onClick={() => setConfirm(true)}><Trash2 />Delete</Button>}
            />
          </Card>
        )}
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Delete ${item.username}?`}
        description="This permanently removes the login and cannot be undone."
        confirmLabel="Delete user"
        loading={deleting}
        onConfirm={remove}
      />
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
  const description = "Your name, sign-in, and password.";
  if (detail.loading) return <Page title="Profile" description={description} width="medium"><FormSkeleton fields={6} /></Page>;
  if (detail.error) return <Page title="Profile" description={description} width="medium"><ErrorState error={detail.error} /></Page>;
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
    <Page title="Profile" description={description} width="medium">
      <form onSubmit={submit}>
        <Card>
          <CardHeader title="Your details" description="How you appear in the audit log and sign in." />
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {errors.__all__ && <Callout tone="danger" className="sm:col-span-2">{errors.__all__}</Callout>}
            <Field label="Username" required error={fieldError(errors, "username")} className="sm:col-span-2">
              <Input autoComplete="username" value={values.username} onChange={set("username")} />
            </Field>
            <Field label="First name" error={fieldError(errors, "first_name")}><Input autoComplete="given-name" value={values.first_name} onChange={set("first_name")} /></Field>
            <Field label="Last name" error={fieldError(errors, "last_name")}><Input autoComplete="family-name" value={values.last_name} onChange={set("last_name")} /></Field>
          </CardContent>
          <Separator />
          <CardHeader title="Change password" description="Leave these blank to keep your current password." />
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field label="Current password" error={fieldError(errors, "current_password")} className="sm:col-span-2">
              <Input type="password" autoComplete="current-password" value={values.current_password} onChange={set("current_password")} />
            </Field>
            <Field label="New password" error={fieldError(errors, "new_password")}>
              <Input type="password" autoComplete="new-password" value={values.new_password} onChange={set("new_password")} />
            </Field>
            <Field label="Confirm new password" error={fieldError(errors, "confirm_password")}>
              <Input type="password" autoComplete="new-password" value={values.confirm_password} onChange={set("confirm_password")} />
            </Field>
          </CardContent>
          <CardFooter className="justify-end">
            <Button asChild><Link to="/">Cancel</Link></Button>
            <Button type="submit" variant="primary" loading={saving}>Save profile</Button>
          </CardFooter>
        </Card>
      </form>
    </Page>
  );
}

function Snippet({ label, value }) {
  const { notify } = useApp();
  const copy = async () => { try { await navigator.clipboard.writeText(value); notify(`${label} copied.`); } catch { notify("Copy failed. Select the text and copy it instead.", "error"); } };
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-foreground">{label}</p>
        <Button size="sm" variant="ghost" onClick={copy}><Copy />Copy</Button>
      </div>
      <CodeBlock className="max-h-72 overflow-auto whitespace-pre-wrap break-all">{value}</CodeBlock>
    </div>
  );
}

export function AiAccessPage() {
  const { notify, session } = useApp();
  const { data, loading, error, reload } = useApiData("/api/tokens/", []);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [issued, setIssued] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [revoking, setRevoking] = useState(false);
  const endpoint = `${window.location.origin}/mcp/`;
  const insecure = window.location.protocol === "http:" && !["localhost", "127.0.0.1"].includes(window.location.hostname);
  const create = async (event) => { event.preventDefault(); setSaving(true); setErrors({}); try { const response = await api("/api/tokens/", { method: "POST", body: { name } }); setIssued(response); setName(""); setCreating(false); await reload(); } catch (error) { setErrors({ ...(error.fields || {}), __all__: error.message }); } finally { setSaving(false); } };
  const revoke = async () => {
    setRevoking(true);
    const done = await eachInTurn(confirm, async (row) => { await api(`/api/tokens/${row.id}/`, { method: "DELETE" }); if (issued?.token.id === row.id) setIssued(null); }, notify);
    if (done === confirm.length) { notify(confirm.length > 1 ? `${count(confirm, "token")} revoked.` : `${confirm[0].name} revoked.`); setConfirm(null); }
    if (done) await reload();
    setRevoking(false);
  };
  const desktopConfig = issued && JSON.stringify({ mcpServers: { litebooks: { command: "npx", args: ["-y", "mcp-remote", endpoint, "--header", "Authorization:${LITEBOOKS_AUTH}", ...(insecure ? ["--allow-http"] : [])], env: { LITEBOOKS_AUTH: `Bearer ${issued.secret}` } } } }, null, 2);
  const openCreate = () => { setErrors({}); setCreating(true); };
  return (
    <Page
      title="AI access"
      description="Let an assistant such as Claude read your books and import statements over MCP."
      width="medium"
      actions={<Button variant="primary" onClick={openCreate}><Plus />New token</Button>}
    >
      <div className="space-y-6">
        <AnimatePresence initial={false}>
          {issued && (
            <motion.div key={issued.token.id} {...fadeUp} exit={{ opacity: 0, y: -4, transition: { duration: 0.15 } }}>
              <Card>
                <CardHeader title={`Connect ${issued.token.name}`} description="Copy the token or a ready-made config into your assistant." action={<Button size="sm" variant="ghost" onClick={() => setIssued(null)}>Done</Button>} />
                <CardContent className="space-y-5">
                  <Callout tone="warning" title="This token is shown only once">
                    Anyone who has it can act in LiteBooks as {session.user.name} ({session.user.role_label}).
                  </Callout>
                  <Snippet label="Token" value={issued.secret} />
                  <Snippet label="Claude Code" value={`claude mcp add --transport http litebooks ${endpoint} --header "Authorization: Bearer ${issued.secret}"`} />
                  <Snippet label="Claude Desktop and other apps (claude_desktop_config.json)" value={desktopConfig} />
                </CardContent>
              </Card>
            </motion.div>
          )}
        </AnimatePresence>
        {loading ? <LoadingState rows={3} /> : error ? <ErrorState error={error} /> : (
          <DataTable
            rows={data.tokens}
            empty={<EmptyState icon={Bot} title="No tokens yet" description="Create a token for each assistant you connect, so you can revoke one without affecting the others." action={<Button variant="primary" onClick={openCreate}><Plus />New token</Button>} />}
            columns={[
              { key: "name", label: "Name", render: (row) => <span className="font-medium">{row.name}</span> },
              { key: "hint", label: "Token", headerClassName: "hidden sm:table-cell", className: "hidden sm:table-cell text-muted-foreground", render: (row) => <span className="num">…{row.hint}</span> },
              { key: "created_at", label: "Created", headerClassName: "hidden md:table-cell", className: "hidden md:table-cell text-muted-foreground", render: (row) => formatDate(row.created_at) },
              { key: "last_used_at", label: "Last used", className: "text-muted-foreground", render: (row) => row.last_used_at ? formatDate(row.last_used_at) : "Never" },
              { key: "revoke", label: <span className="sr-only">Revoke</span>, align: "right", render: (row) => <Button size="sm" variant="danger-ghost" onClick={() => setConfirm([row])}>Revoke</Button> },
            ]}
            rowLabel={(row) => row.name}
            actionsColumn={false}
            rowActions={(row) => <MenuItem icon={Trash2} tone="danger" onSelect={() => setConfirm([row])}>Revoke token</MenuItem>}
            batchActions={(rows) => <Button size="sm" variant="danger-ghost" onClick={() => setConfirm(rows)}><Trash2 />Revoke</Button>}
          />
        )}
      </div>
      <Dialog
        open={creating}
        onOpenChange={setCreating}
        title="New token"
        description="The assistant gets your role: viewers can only read, bookkeepers can import and edit transactions, and administrators can also change the chart of accounts."
        footer={<><Button onClick={() => setCreating(false)}>Cancel</Button><Button type="submit" form="new-token-form" variant="primary" loading={saving}>Create token</Button></>}
      >
        <form id="new-token-form" onSubmit={create} className="grid gap-4">
          {errors.__all__ && <Callout tone="danger">{errors.__all__}</Callout>}
          <Field label="Name" required error={fieldError(errors, "name")} hint="Imports are checked with a dry run before anything is posted.">
            <Input autoComplete="off" placeholder="Claude Desktop" value={name} onChange={(event) => setName(event.target.value)} />
          </Field>
        </form>
      </Dialog>
      <ConfirmDialog
        open={Boolean(confirm)}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={confirm && `Revoke ${confirm.length > 1 ? count(confirm, "token") : confirm[0].name}?`}
        description={`Assistants using ${confirm?.length > 1 ? "these tokens" : "this token"} lose access immediately.`}
        confirmLabel={confirm?.length > 1 ? `Revoke ${count(confirm, "token")}` : "Revoke token"}
        loading={revoking}
        onConfirm={revoke}
      />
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
  const description = "How imported statement rows are matched to transactions already on the books.";
  if (detail.loading) return <Page title="Statement imports" description={description} width="medium"><FormSkeleton fields={1} /></Page>;
  if (detail.error) return <Page title="Statement imports" description={description} width="medium"><ErrorState error={detail.error} /></Page>;
  const max = detail.data.settings.max_window_days;
  const submit = async (event) => {
    event.preventDefault();
    setSaving(true); setErrors({});
    try { await api("/api/imports/settings/", { method: "POST", body: { transfer_match_window_days: days } }); notify("Import settings saved."); await detail.reload(); } catch (failure) { setErrors({ ...(failure.fields || {}), __all__: failure.message }); } finally { setSaving(false); }
  };
  return (
    <Page title="Statement imports" description={description} width="medium">
      <form onSubmit={submit}>
        <Card>
          <CardHeader
            title="Transfer matching"
            description="A transfer between two of your own accounts appears on both statements. When the second one is imported, its row links to the transfer already booked instead of posting twice. Amounts must match to the cent; dates may differ by the window below to allow for ACH settlement."
          />
          <CardContent className="grid gap-4">
            {errors.__all__ && <Callout tone="danger">{errors.__all__}</Callout>}
            <Field label="Match window (days)" required error={fieldError(errors, "transfer_match_window_days")} hint={`0 to ${max} days. A row dated exactly this many days away still matches.`}>
              <Input type="number" min={0} max={max} step={1} className="sm:w-40" value={days} onChange={(event) => setDays(event.target.value)} disabled={!canEdit} />
            </Field>
          </CardContent>
          {canEdit && (
            <CardFooter className="justify-end">
              <Button type="submit" variant="primary" loading={saving}>Save settings</Button>
            </CardFooter>
          )}
        </Card>
      </form>
    </Page>
  );
}

const channelHelp = {
  discord: "In Discord: Server Settings → Integrations → Webhooks → New Webhook, choose the channel, then Copy Webhook URL.",
  slack: "In Slack: create an app with Incoming Webhooks turned on, add a webhook to a channel, and copy its URL.",
  ntfy: "A topic URL such as https://ntfy.sh/your-long-random-topic (or your own ntfy server). Anyone who knows the topic can read it, so make it hard to guess.",
  webhook: "Any URL that accepts a JSON POST: Home Assistant, Zapier, n8n, or your own script.",
};

function formatWhen(value) {
  return value ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value)) : "Never";
}

/** Whether the background reminder scheduler is running. Also shown on card account pages. */
export function SchedulerStatus({ scheduler, className = "mb-6" }) {
  if (!scheduler) return null;
  if (scheduler.running) {
    return (
      <Callout tone={scheduler.last_error ? "warning" : "success"} title="Reminder scheduler is running" className={className}>
        Last check {formatWhen(scheduler.last_run_at)}. Reminder times are in {scheduler.time_zone}.
        {scheduler.last_error && " Its last run reported an error; check the web container logs."}
      </Callout>
    );
  }
  return (
    <Callout tone="warning" title="Reminders are not being sent" className={className}>
      The reminder scheduler {scheduler.last_run_at ? `last ran ${formatWhen(scheduler.last_run_at)}` : "has not run yet"}. It starts with the web container
      unless <span className="font-medium text-foreground">LITEBOOKS_REMINDERS_ENABLED=false</span>; when running LiteBooks outside Docker,
      run <span className="font-medium text-foreground">python manage.py send_reminders --loop</span>.
    </Callout>
  );
}

export function NotificationsPage() {
  const { notify } = useApp();
  const { data, loading, error, reload } = useApiData("/api/notifications/channels/", []);
  const blank = { name: "", kind: "discord", url: "" };
  const [adding, setAdding] = useState(false);
  const [values, setValues] = useState(blank);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const create = async (event) => {
    event.preventDefault(); setSaving(true); setErrors({});
    try { const response = await api("/api/notifications/channels/", { method: "POST", body: values }); setValues(blank); setAdding(false); await reload(); notify(`${response.channel.name} added. Send a test to check it.`); }
    catch (failure) { setErrors({ ...(failure.fields || {}), __all__: failure.message }); }
    finally { setSaving(false); }
  };
  const test = async (row) => {
    setTesting(row.id);
    try { await api(`/api/notifications/channels/${row.id}/test/`, { method: "POST" }); notify(`Test message sent to ${row.name}.`); }
    catch (failure) { notify(failure.message, "error"); }
    finally { setTesting(null); await reload(); }
  };
  const setActive = async (rows, isActive) => {
    const done = await eachInTurn(rows, (row) => api(`/api/notifications/channels/${row.id}/`, { method: "POST", body: { name: row.name, kind: row.kind, is_active: isActive } }), notify);
    if (done) await reload();
  };
  const remove = async () => {
    setDeleting(true);
    const done = await eachInTurn(confirm, (row) => api(`/api/notifications/channels/${row.id}/`, { method: "DELETE" }), notify);
    if (done === confirm.length) { notify(confirm.length > 1 ? `${count(confirm, "channel")} removed.` : `${confirm[0].name} removed.`); setConfirm(null); }
    if (done) await reload();
    setDeleting(false);
  };
  const openAdd = () => { setErrors({}); setAdding(true); };
  return (
    <Page
      title="Notifications"
      description="Where credit card payment reminders are posted. Set each card's due date on its account page."
      width="medium"
      actions={<Button variant="primary" onClick={openAdd}><Plus />Add channel</Button>}
    >
      {data && <SchedulerStatus scheduler={data.scheduler} />}
      {loading ? <LoadingState rows={3} /> : error ? <ErrorState error={error} /> : (
        <DataTable
          rows={data.channels}
          empty={<EmptyState icon={Bell} title="No channels yet" description="Add a Discord webhook (or Slack, ntfy, or any webhook) to start receiving reminders." action={<Button variant="primary" onClick={openAdd}><Plus />Add channel</Button>} />}
          columns={[
            { key: "name", label: "Name", render: (row) => <div className="min-w-0"><p className="font-medium">{row.name}</p><p className="text-[13px] text-muted-foreground">{row.url_hint}</p></div> },
            { key: "kind", label: "Type", headerClassName: "hidden md:table-cell", className: "hidden md:table-cell text-muted-foreground", render: (row) => row.kind_label },
            { key: "status", label: "Status", render: (row) => !row.is_active ? <Badge>Off</Badge> : row.last_error ? <Badge tone="danger" dot title={row.last_error}>Failing</Badge> : <Badge tone="success" dot>On</Badge> },
            { key: "last_sent_at", label: "Last delivered", headerClassName: "hidden sm:table-cell", className: "hidden sm:table-cell", render: (row) => <><span className="text-muted-foreground">{formatWhen(row.last_sent_at)}</span>{row.last_error && <p className="mt-0.5 max-w-64 text-[13px] text-danger">{row.last_error}</p>}</> },
            { key: "test", label: <span className="sr-only">Send test</span>, align: "right", className: "pr-0", render: (row) => (
              <Button size="sm" variant="ghost" loading={testing === row.id} onClick={() => test(row)}>{testing === row.id ? "Sending…" : <><Send />Send test</>}</Button>
            ) },
          ]}
          rowLabel={(row) => row.name}
          rowActions={(row) => (
            <>
              <MenuItem icon={Send} onSelect={() => test(row)}>Send test</MenuItem>
              <MenuItem icon={Power} onSelect={() => setActive([row], !row.is_active)}>{row.is_active ? "Turn off" : "Turn on"}</MenuItem>
              <MenuSeparator />
              <MenuItem icon={Trash2} tone="danger" onSelect={() => setConfirm([row])}>Delete</MenuItem>
            </>
          )}
          batchActions={(rows) => {
            const on = rows.filter((row) => row.is_active);
            const off = rows.filter((row) => !row.is_active);
            return (
              <>
                {off.length > 0 && <Button size="sm" variant="ghost" onClick={() => setActive(off, true)}><Power />Turn on{off.length !== rows.length ? ` ${off.length}` : ""}</Button>}
                {on.length > 0 && <Button size="sm" variant="ghost" onClick={() => setActive(on, false)}><Power />Turn off{on.length !== rows.length ? ` ${on.length}` : ""}</Button>}
                <Button size="sm" variant="danger-ghost" onClick={() => setConfirm(rows)}><Trash2 />Delete</Button>
              </>
            );
          }}
        />
      )}
      <Dialog
        open={adding}
        onOpenChange={setAdding}
        title="Add channel"
        description="LiteBooks posts reminders to this URL."
        footer={<><Button onClick={() => setAdding(false)}>Cancel</Button><Button type="submit" form="new-channel-form" variant="primary" loading={saving}>Add channel</Button></>}
      >
        <form id="new-channel-form" onSubmit={create} className="grid gap-4 sm:grid-cols-2">
          {errors.__all__ && <Callout tone="danger" className="sm:col-span-2">{errors.__all__}</Callout>}
          <Field label="Type" required>
            <Select value={values.kind} onChange={set("kind")}>
              {(data?.kinds || []).map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </Select>
          </Field>
          <Field label="Name" required error={fieldError(errors, "name")}>
            <Input placeholder="#finance on Discord" value={values.name} onChange={set("name")} />
          </Field>
          <Field label="URL" required error={fieldError(errors, "url")} hint={channelHelp[values.kind]} className="sm:col-span-2">
            <Input type="url" autoComplete="off" value={values.url} onChange={set("url")} />
          </Field>
          <Callout className="sm:col-span-2">Treat the URL like a password: anyone who has it can post to that channel. LiteBooks shows only its last few characters after saving.</Callout>
        </form>
      </Dialog>
      <ConfirmDialog
        open={Boolean(confirm)}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={confirm && `Delete ${confirm.length > 1 ? count(confirm, "channel") : confirm[0].name}?`}
        description={confirm?.length > 1 ? "Cards that remind through these channels stop posting to them. Their delivery history is removed too." : "Cards that remind through this channel stop posting to it. Its delivery history is removed too."}
        confirmLabel={confirm?.length > 1 ? `Delete ${count(confirm, "channel")}` : "Delete channel"}
        loading={deleting}
        onConfirm={remove}
      />
    </Page>
  );
}
