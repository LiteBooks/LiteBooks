import { useEffect, useId, useState } from "react";
import { CalendarX2, ChartPie, Pencil, Plus, Trash2 } from "lucide-react";
import { api } from "../api";
import { ErrorState, fieldError, formatDate, formatMoney, LoadingState, Money, useApiData } from "../components/Common";
import { OwnerTabs } from "../components/SectionNav";
import { useApp } from "../context";
import {
  Button, Callout, Card, CardContent, CardFooter, CardHeader, ConfirmDialog, DataTable, DatePicker, Dialog, EmptyState, Field,
  FooterCell, Input, MenuItem, MenuSeparator, Page, Select, Textarea,
} from "@/components/ui";

const blankPeriod = { label: "", effective_start: "", effective_end: "", percentage: "", notes: "", source_document: "" };

function formatPct(value) {
  return `${Number(value).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 4 })}%`;
}

// One table of dated percentages, either an owner's interests ("owner") or the unissued pools ("reserved").
function InterestTable({ kind, ownerId, title, description, className }) {
  const { session, notify } = useApp();
  const canEdit = session.permissions.administer;
  const formId = useId();
  const endFormId = useId();
  const listUrl = kind === "owner" ? `/api/ownership/owners/?owner_id=${ownerId}` : "/api/ownership/reserved/";
  const baseUrl = kind === "owner" ? "/api/ownership/owners/" : "/api/ownership/reserved/";
  const { data, loading, error, reload } = useApiData(listUrl, [listUrl]);
  const [editing, setEditing] = useState(null);
  const [values, setValues] = useState(blankPeriod);
  const [ending, setEnding] = useState(null);
  const [endDate, setEndDate] = useState("");
  const [removing, setRemoving] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const open = (row) => { setErrors({}); setEditing(row || "new"); setValues(row ? { ...blankPeriod, ...row, effective_end: row.effective_end || "" } : blankPeriod); };
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const fail = (failure) => setErrors({ ...(failure.fields || {}), __all__: failure.message });

  const save = async (event) => {
    event.preventDefault();
    setSaving(true); setErrors({});
    const body = { ...values, effective_end: values.effective_end || null, ...(kind === "owner" ? { owner_id: ownerId } : {}) };
    try {
      await api(editing === "new" ? baseUrl : `${baseUrl}${editing.id}/`, { method: "POST", body });
      notify(editing === "new" ? "Ownership period added." : "Ownership period updated.");
      setEditing(null); await reload();
    } catch (failure) { fail(failure); } finally { setSaving(false); }
  };
  const end = async (event) => {
    event.preventDefault();
    setSaving(true); setErrors({});
    try {
      await api(`/api/ownership/${kind}/${ending.id}/end/`, { method: "POST", body: { effective_end: endDate } });
      notify("Ownership period ended."); setEnding(null); await reload();
    } catch (failure) { fail(failure); } finally { setSaving(false); }
  };
  const remove = async () => {
    let done = 0;
    try {
      for (const row of removing) { await api(`${baseUrl}${row.id}/`, { method: "DELETE" }); done += 1; }
      notify(done > 1 ? `${done} ownership periods deleted.` : "Ownership period deleted."); setRemoving(null);
    } catch (failure) { notify(done ? `${done} deleted, then: ${failure.message}` : failure.message, "error"); }
    if (done) await reload();
  };

  const columns = [
    ...(kind === "reserved" ? [{ key: "label", label: "Interest", render: (row) => <span className="font-medium">{row.label}</span> }] : []),
    { key: "percentage", label: "Percentage", align: "right", render: (row) => <span className={kind === "owner" ? "font-medium" : undefined}>{formatPct(row.percentage)}</span> },
    { key: "effective_start", label: "From", render: (row) => <span className="whitespace-nowrap">{formatDate(row.effective_start)}</span> },
    { key: "effective_end", label: "Through", render: (row) => row.effective_end ? <span className="whitespace-nowrap">{formatDate(row.effective_end)}</span> : <span className="text-muted-foreground">Open</span> },
    { key: "source_document", label: "Source", headerClassName: "hidden md:table-cell", className: "hidden md:table-cell text-muted-foreground", render: (row) => row.source_document || "—" },
    { key: "notes", label: "Notes", headerClassName: "hidden lg:table-cell", className: "hidden lg:table-cell max-w-64 text-muted-foreground", render: (row) => <span className="line-clamp-2">{row.notes || "—"}</span> },
  ];
  const rowActions = canEdit ? (row) => (
    <>
      <MenuItem icon={Pencil} onSelect={() => open(row)}>Edit</MenuItem>
      {!row.effective_end && <MenuItem icon={CalendarX2} onSelect={() => { setErrors({}); setEndDate(""); setEnding(row); }}>End period</MenuItem>}
      <MenuSeparator />
      <MenuItem icon={Trash2} tone="danger" onSelect={() => setRemoving([row])}>Delete</MenuItem>
    </>
  ) : undefined;
  const batchActions = canEdit ? (rows) => <Button size="sm" variant="danger-ghost" onClick={() => setRemoving(rows)}><Trash2 />Delete</Button> : undefined;

  return (
    <Card className={className}>
      <CardHeader
        title={title}
        description={description}
        action={canEdit && <Button size="sm" onClick={() => open(null)}><Plus />Add period</Button>}
      />
      {loading ? <CardContent><LoadingState rows={2} /></CardContent> : error ? <CardContent><ErrorState error={error} /></CardContent> : (
        <DataTable
          bare
          className="border-t border-border"
          rows={data.periods}
          columns={columns}
          rowActions={rowActions}
          batchActions={batchActions}
          rowLabel={(row) => `the ${formatPct(row.percentage)} period from ${formatDate(row.effective_start)}`}
          empty={<EmptyState
            icon={ChartPie}
            title="No ownership recorded"
            description={kind === "owner" ? "Add the percentage this owner holds and the date it took effect." : "Add unissued interests, such as an option pool, that belong to no owner."}
            action={canEdit && <Button size="sm" variant="primary" onClick={() => open(null)}><Plus />Add period</Button>}
          />}
        />
      )}

      <Dialog
        open={Boolean(editing)}
        onOpenChange={(next) => !next && setEditing(null)}
        title={editing === "new" ? "Add ownership period" : "Edit ownership period"}
        footer={<><Button onClick={() => setEditing(null)}>Cancel</Button><Button type="submit" form={formId} variant="primary" loading={saving}>Save period</Button></>}
      >
        <form id={formId} onSubmit={save} className="grid gap-4 sm:grid-cols-2">
          {errors.__all__ && <Callout tone="danger" className="sm:col-span-2">{errors.__all__}</Callout>}
          {kind === "reserved" && (
            <Field label="Name" error={fieldError(errors, "label")} className="sm:col-span-2">
              <Input required placeholder="Reserved pool" value={values.label} onChange={set("label")} />
            </Field>
          )}
          <Field label="Percentage" hint="0 to 100, up to four decimal places" error={fieldError(errors, "percentage")} className="sm:col-span-2">
            <Input required inputMode="decimal" className="num" value={values.percentage} onChange={set("percentage")} />
          </Field>
          <Field label="Effective from" error={fieldError(errors, "effective_start")}>
            <DatePicker value={values.effective_start} onChange={(value) => setValues({ ...values, effective_start: value })} />
          </Field>
          <Field label="Effective through" hint="Leave empty while still held" error={fieldError(errors, "effective_end")}>
            <DatePicker clearable placeholder="Still held" value={values.effective_end} onChange={(value) => setValues({ ...values, effective_end: value })} />
          </Field>
          <Field label="Source document" optional className="sm:col-span-2">
            <Input placeholder="Operating Agreement v2" value={values.source_document} onChange={set("source_document")} />
          </Field>
          <Field label="Notes" optional className="sm:col-span-2">
            <Textarea rows={2} value={values.notes} onChange={set("notes")} />
          </Field>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(ending)}
        onOpenChange={(next) => !next && setEnding(null)}
        size="sm"
        title="End this period"
        description={ending ? `The ${formatPct(ending.percentage)} interest stops after the last day you choose. Add a new period for any percentage that replaces it.` : undefined}
        footer={<><Button onClick={() => setEnding(null)}>Cancel</Button><Button type="submit" form={endFormId} variant="primary" loading={saving} disabled={!endDate}>End period</Button></>}
      >
        <form id={endFormId} onSubmit={end} className="grid gap-4">
          {errors.__all__ && <Callout tone="danger">{errors.__all__}</Callout>}
          <Field label="Last effective day" error={fieldError(errors, "effective_end")}>
            <DatePicker value={endDate} onChange={setEndDate} />
          </Field>
        </form>
      </Dialog>

      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(next) => !next && setRemoving(null)}
        title={removing?.length > 1 ? `Delete ${removing.length} ownership periods?` : "Delete this ownership period?"}
        description="Use this only for a period entered by mistake. To record that an interest stopped, end it instead so the history stays intact."
        confirmLabel={removing?.length > 1 ? `Delete ${removing.length} periods` : "Delete period"}
        onConfirm={remove}
      />
    </Card>
  );
}

export function OwnershipHistory({ ownerId }) {
  return (
    <InterestTable
      kind="owner"
      ownerId={ownerId}
      title="Ownership history"
      description="This owner's percentage over time, used to split income when ownership changes."
      className="mt-6"
    />
  );
}

export function PartnershipSettingsPage() {
  const { session, notify } = useApp();
  const canEdit = session.permissions.administer;
  const detail = useApiData("/api/partnership/settings/", []);
  const [values, setValues] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (detail.data?.settings) setValues({ ...detail.data.settings, written_statement_date: detail.data.settings.written_statement_date || "" }); }, [detail.data]);

  const page = (children) => (
    <Page title="Ownership" description="How income is split among owners when ownership changes during the year. Nothing here posts to the ledger." tabs={<OwnerTabs />}>
      {children}
    </Page>
  );
  if (detail.error) return page(<ErrorState error={detail.error} />);
  if (detail.loading || !values) return page(<LoadingState rows={4} />);

  const choices = detail.data.settings.choices;
  const set = (key) => (event) => setValues({ ...values, [key]: event.target.value });
  const select = (key, label, hint) => (
    <Field label={label} hint={hint} error={fieldError(errors, key)}>
      <Select value={values[key]} onChange={set(key)} disabled={!canEdit}>
        {choices[key].map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
      </Select>
    </Field>
  );
  const submit = async (event) => {
    event.preventDefault();
    setSaving(true); setErrors({});
    const { choices: _, updated_at: __, ...body } = values;
    try { await api("/api/partnership/settings/", { method: "POST", body: { ...body, written_statement_date: body.written_statement_date || null } }); notify("Partnership settings saved."); await detail.reload(); } catch (failure) { setErrors({ ...(failure.fields || {}), __all__: failure.message }); } finally { setSaving(false); }
  };

  return page(
    <div className="space-y-6">
      <Card>
        <form onSubmit={submit}>
          <CardHeader title="Income allocation" description="Drives the partner allocation and capital account reports (IRC §706(d))." />
          <CardContent className="space-y-4">
            {errors.__all__ && <Callout tone="danger">{errors.__all__}</Callout>}
            {values.allocation_method === "proration" && values.convention !== "calendar_day" && (
              <Callout tone="warning">Treas. Reg. §1.706-4 pairs the proration method with the calendar day convention. Confirm this combination with your tax advisor.</Callout>
            )}
            <div className="grid gap-4 md:grid-cols-2">
              {select("allocation_method", "Allocation method", "Interim closing allocates each segment's actual income; proration spreads the year's income by days.")}
              {select("convention", "Convention", "When a mid-month change is treated as taking effect.")}
              {select("change_day_belongs_to", "Activity on the variation date goes to", "Calendar day convention only: who gets income booked on the last day of the outgoing interest. Outgoing matches Treas. Reg. §1.706-4.")}
              {select("unissued_allocation_policy", "Unissued interests", "Reserved pools and any unissued percentage are shared by issued owners in proportion to their holdings.")}
            </div>
          </CardContent>
          <div className="border-t border-border px-5 pt-4 pb-5">
            <h3 className="text-sm font-semibold">Written statement</h3>
            <p className="mt-0.5 mb-4 text-sm text-muted-foreground">The partnership's record of the method and convention it chose, and when.</p>
            <div className="grid items-start gap-4 md:grid-cols-[220px_1fr]">
              <Field label="Statement date" error={fieldError(errors, "written_statement_date")}>
                <DatePicker clearable disabled={!canEdit} value={values.written_statement_date} onChange={(value) => setValues({ ...values, written_statement_date: value })} />
              </Field>
              <Field label="Statement">
                <Textarea rows={3} value={values.written_statement} onChange={set("written_statement")} disabled={!canEdit} />
              </Field>
            </div>
          </div>
          {canEdit && <CardFooter className="justify-end"><Button type="submit" variant="primary" loading={saving}>Save settings</Button></CardFooter>}
        </form>
      </Card>
      <InterestTable
        kind="reserved"
        title="Reserved interests"
        description="Authorized interests that belong to no owner, such as an option pool. Issued and reserved interests may not exceed 100% on any day."
      />
    </div>,
  );
}

function Warnings({ warnings }) {
  return warnings?.length ? <div className="mb-4 space-y-2">{warnings.map((text) => <Callout key={text} tone="warning">{text}</Callout>)}</div> : null;
}

const labels = { interim_closing: "Interim closing", proration: "Proration", calendar_day: "Calendar day", semi_monthly: "Semi-monthly", monthly: "Monthly", outgoing: "outgoing owners", incoming: "incoming owners" };

export function PartnerAllocationBody({ data }) {
  return (
    <div className="space-y-6">
      <div>
        <Warnings warnings={data.warnings} />
        <p className="text-sm text-muted-foreground">
          {labels[data.method]} method, {labels[data.convention]?.toLowerCase()} convention{data.convention === "calendar_day" ? `; activity on the variation date (last day of the outgoing interest) goes to ${labels[data.change_day_belongs_to]}` : ""}. Unissued interests are shared pro rata among issued owners. This report posts nothing.
        </p>
      </div>
      {data.segments.map((segment) => (
        <Card key={segment.start} className="overflow-hidden">
          <CardHeader
            title={`${formatDate(segment.start)} – ${formatDate(segment.end)}`}
            description={`${segment.days} days`}
            action={<span className="num text-right text-[15px] font-semibold">
              {data.method === "proration"
                ? <>{formatMoney(segment.allocated_income)} allocated<span className="block text-[13px] font-normal text-muted-foreground">{formatMoney(segment.net_income)} booked</span></>
                : formatMoney(segment.net_income)}
            </span>}
          />
          <DataTable
            bare
            className="border-t border-border"
            rows={segment.allocations}
            getKey={(row) => row.owner_id}
            empty={<EmptyState title="No owners in this segment" description="Income on these days is not allocated to anyone." />}
            columns={[
              { key: "name", label: "Owner", render: (row) => <span className="font-medium">{row.name}</span> },
              { key: "stated_pct", label: "Stated", align: "right", render: (row) => formatPct(row.stated_pct) },
              { key: "effective_pct", label: "Effective", align: "right", render: (row) => formatPct(row.effective_pct) },
              { key: "amount", label: "Allocated", align: "right", render: (row) => <Money value={row.amount} /> },
            ]}
          />
          {segment.by_account.length > 0 && (
            <ul className="space-y-1 border-t border-border bg-surface-2/40 px-5 py-3 text-[13px] text-muted-foreground">
              {segment.by_account.map((row) => (
                <li key={row.account_id} className="flex justify-between gap-4"><span className="min-w-0 truncate">{row.code} {row.name}</span><Money value={row.net_income_effect} /></li>
              ))}
            </ul>
          )}
        </Card>
      ))}
      <Card className="overflow-hidden">
        <CardHeader title="Totals by owner" />
        <DataTable
          bare
          className="border-t border-border"
          rows={data.totals_by_owner}
          getKey={(row) => row.owner_id}
          empty={<EmptyState title="No owners" />}
          columns={[
            { key: "name", label: "Owner", render: (row) => <span className="font-medium">{row.name}</span> },
            { key: "amount", label: "Allocated income (loss)", align: "right", render: (row) => <Money value={row.amount} signed /> },
          ]}
          footer={<>
            {Number(data.unallocated) !== 0 && <tr className="font-normal"><FooterCell>Unallocated</FooterCell><FooterCell align="right"><Money value={data.unallocated} signed /></FooterCell></tr>}
            <tr><FooterCell>Net income for the period</FooterCell><FooterCell align="right"><Money value={data.net_income} signed /></FooterCell></tr>
          </>}
        />
      </Card>
    </div>
  );
}

export function CapitalRollforwardBody({ data }) {
  const money = (key) => ({ key, align: "right", render: (row) => <Money value={row[key]} /> });
  return (
    <div className="space-y-4">
      <div>
        <Warnings warnings={data.warnings} />
        <p className="text-sm text-muted-foreground">Allocated income uses the {labels[data.method]?.toLowerCase()} method and {labels[data.convention]?.toLowerCase()} convention. The beginning balance includes income allocated in earlier years. Other movements are capital moved between owners and owner-tagged entries to other equity accounts.</p>
      </div>
      <DataTable
        rows={data.owners}
        getKey={(row) => row.owner_id}
        empty={<EmptyState title="No owner capital in this period" />}
        columns={[
          { key: "owner_name", label: "Owner", render: (row) => <span className="font-medium whitespace-nowrap">{row.owner_name}</span> },
          { ...money("beginning"), label: "Beginning" },
          { ...money("contributions"), label: "Contributions" },
          { ...money("draws"), label: "Draws" },
          { ...money("allocated_income_loss"), label: "Allocated income (loss)", render: (row) => <Money value={row.allocated_income_loss} signed /> },
          { ...money("other"), label: "Other" },
          { ...money("ending"), label: "Ending", render: (row) => <Money value={row.ending} className="font-semibold" /> },
        ]}
      />
    </div>
  );
}
