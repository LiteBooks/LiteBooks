import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { BookUser, Pencil, Plus } from "lucide-react";
import { api } from "../api";
import { ErrorState, fieldError, LoadingState, useApiData } from "../components/Common";
import { useApp } from "../context";
import {
  Badge, Button, Callout, Card, CardContent, CardFooter, DataTable, EmptyState, Field, Input, Page, SearchInput, Segmented,
  Select, SwitchField, Textarea, Toolbar, Tooltip,
} from "@/components/ui";
import { OwnershipHistory } from "./Partnership";

export function ContactsList() {
  const { session, options } = useApp();
  const location = useLocation();
  const [kind, setKind] = useState(new URLSearchParams(location.search).get("kind") || "");
  const [search, setSearch] = useState("");
  const { data, loading, error } = useApiData(`/api/contacts/${kind ? `?kind=${kind}` : ""}`, [kind]);
  const canEdit = session.permissions.edit_books;
  const kinds = [{ value: "", label: "All" }, ...(options?.choices.contact_kinds || [])];
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const contacts = data?.contacts || [];
    if (!term) return contacts;
    return contacts.filter((row) => [row.name, row.email, row.phone].some((value) => value?.toLowerCase().includes(term)));
  }, [data, search]);
  const kindLabel = kinds.find((item) => item.value === kind)?.label;

  return (
    <Page
      title="Contacts"
      description="Customers, vendors, and owners you do business with."
      actions={canEdit && <Button asChild variant="primary"><Link to="/contacts/new/"><Plus />New contact</Link></Button>}
    >
      <Toolbar>
        <div className="-mx-1 max-w-full overflow-x-auto px-1 [scrollbar-width:none]">
          <Segmented options={kinds} value={kind} onValueChange={setKind} />
        </div>
        <SearchInput value={search} onChange={setSearch} placeholder="Search by name, email, or phone" aria-label="Search contacts" className="sm:ml-auto" />
      </Toolbar>
      {loading && !data ? <LoadingState /> : error ? <ErrorState error={error} /> : (
        <DataTable
          className={loading ? "opacity-60 transition-opacity" : "transition-opacity"}
          rows={rows}
          rowHref={canEdit ? (row) => `/contacts/${row.id}/edit/` : undefined}
          empty={search
            ? <EmptyState icon={BookUser} title="No matching contacts" description="Try a different name, email, or phone number." action={<Button size="sm" onClick={() => setSearch("")}>Clear search</Button>} />
            : <EmptyState icon={BookUser} title={kind ? `No ${kindLabel?.toLowerCase()} contacts yet` : "No contacts yet"} description="Add the people and businesses you invoice, pay, or share ownership with." action={canEdit && <Button asChild variant="primary" size="sm"><Link to="/contacts/new/">New contact</Link></Button>} />}
          columns={[
            {
              key: "name", label: "Name", className: "min-w-[12rem]", render: (row) => (
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{row.name}</span>
                    {!row.is_active && <Badge>Inactive</Badge>}
                  </div>
                  {row.email && <p className="truncate text-[13px] text-muted-foreground md:hidden">{row.email}</p>}
                </div>
              ),
            },
            { key: "kind", label: "Type", className: "whitespace-nowrap text-muted-foreground", render: (row) => row.kind_label },
            { key: "email", label: "Email", headerClassName: "hidden md:table-cell", className: "hidden md:table-cell text-muted-foreground", render: (row) => row.email || "—" },
            { key: "phone", label: "Phone", headerClassName: "hidden lg:table-cell", className: "hidden lg:table-cell whitespace-nowrap text-muted-foreground num", render: (row) => row.phone || "—" },
            ...(canEdit ? [{
              key: "actions", label: <span className="sr-only">Actions</span>, align: "right", className: "w-12 py-1.5", render: (row) => (
                <Tooltip content="Edit contact">
                  <Button asChild variant="ghost" size="icon-sm"><Link to={`/contacts/${row.id}/edit/`} aria-label={`Edit ${row.name}`}><Pencil /></Link></Button>
                </Tooltip>
              ),
            }] : []),
          ]}
        />
      )}
    </Page>
  );
}

export function ContactForm() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const location = useLocation();
  const { options, refreshOptions, notify } = useApp();
  const detail = useApiData(editing ? `/api/contacts/${id}/` : null, [id]);
  const requestedKind = new URLSearchParams(location.search).get("kind") || "";
  const [values, setValues] = useState({ name: "", kind: requestedKind || "customer", email: "", phone: "", address: "", notes: "", is_active: true });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (editing && detail.data?.contact) { const item = detail.data.contact; setValues({ name: item.name, kind: item.kind, email: item.email, phone: item.phone, address: item.address, notes: item.notes, is_active: item.is_active }); } }, [editing, detail.data]);

  const ownerFlow = !editing && requestedKind === "owner";
  const noun = ownerFlow ? "owner" : "contact";
  const returnTo = ownerFlow ? "/owners/" : "/contacts/";
  const label = editing ? detail.data?.contact.name || "contact" : `New ${noun}`;
  const crumbs = ownerFlow ? [{ label: "Owners", to: "/owners/" }, { label: "New owner" }] : [{ label: "Contacts", to: "/contacts/" }, { label: editing ? label : "New contact" }];
  if (editing && detail.loading) return <Page title="Edit contact" crumbs={[{ label: "Contacts", to: "/contacts/" }, { label: "Edit" }]} width="narrow"><LoadingState rows={4} /></Page>;

  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const submit = async (event) => { event.preventDefault(); setSaving(true); setErrors({}); try { await api(editing ? `/api/contacts/${id}/` : "/api/contacts/", { method: "POST", body: values }); await refreshOptions(); notify(`${values.kind === "owner" ? "Owner" : "Contact"} ${editing ? "updated" : "created"}.`); navigate(values.kind === "owner" ? returnTo : "/contacts/"); } catch (error) { setErrors({ ...(error.fields || {}), __all__: error.message }); } finally { setSaving(false); } };

  return (
    <Page title={editing ? `Edit ${label}` : label} crumbs={crumbs} width="narrow">
      <form onSubmit={submit}>
        <Card>
          <CardContent className="grid gap-4 pt-5 sm:grid-cols-2">
            {errors.__all__ && <Callout tone="danger" className="sm:col-span-2">{errors.__all__}</Callout>}
            <Field label="Name" required error={fieldError(errors, "name")}>
              <Input value={values.name} onChange={set("name")} required />
            </Field>
            <Field label="Contact type" required error={fieldError(errors, "kind")}>
              <Select value={values.kind} onChange={set("kind")} required>
                <option value="">Choose type</option>
                {options?.choices.contact_kinds.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </Select>
            </Field>
            <Field label="Email" optional error={fieldError(errors, "email")}>
              <Input type="email" value={values.email} onChange={set("email")} />
            </Field>
            <Field label="Phone" optional error={fieldError(errors, "phone")}>
              <Input type="tel" value={values.phone} onChange={set("phone")} />
            </Field>
            <Field label="Address" optional>
              <Textarea value={values.address} onChange={set("address")} />
            </Field>
            <Field label="Notes" optional>
              <Textarea value={values.notes} onChange={set("notes")} />
            </Field>
            <SwitchField
              className="border-t border-border pt-4 sm:col-span-2"
              label="Active"
              description="Inactive contacts stay on past records but are hidden from pickers."
              checked={values.is_active}
              onCheckedChange={(checked) => setValues({ ...values, is_active: checked })}
            />
          </CardContent>
          <CardFooter className="justify-end">
            <Button asChild><Link to={returnTo}>Cancel</Link></Button>
            <Button type="submit" variant="primary" loading={saving}>Save {noun}</Button>
          </CardFooter>
        </Card>
      </form>
      {editing && detail.data?.contact.kind === "owner" && <OwnershipHistory ownerId={Number(id)} />}
    </Page>
  );
}
