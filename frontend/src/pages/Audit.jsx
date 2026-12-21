import { useMemo, useState } from "react";
import { Eye, History } from "lucide-react";
import { ErrorState, formatDateTime, LoadingState, useApiData } from "../components/Common";
import { ReportTabs } from "../components/SectionNav";
import { Button, CodeBlock, DataTable, Dialog, EmptyState, Page, SearchInput, Toolbar, Tooltip } from "@/components/ui";

const sentence = (text) => text ? text.charAt(0).toUpperCase() + text.slice(1) : "";

function Snapshot({ label, value }) {
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-sm font-medium">{label}</p>
      {value == null || (typeof value === "object" && !Object.keys(value).length)
        ? <p className="rounded-lg border border-dashed border-border px-3 py-2.5 text-[13px] text-muted-foreground">Nothing recorded</p>
        : <CodeBlock className="max-h-80 overflow-auto whitespace-pre-wrap">{JSON.stringify(value, null, 2)}</CodeBlock>}
    </div>
  );
}

export default function AuditPage() {
  const { data, loading, error } = useApiData("/api/audit/", []);
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState("");
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    const events = data?.events || [];
    if (!term) return events;
    return events.filter((row) => [row.actor, row.action, row.object_type, String(row.object_id ?? "")].some((value) => value?.toLowerCase().includes(term)));
  }, [data, search]);

  return (
    <Page title="Audit log" description="Every change made to the books, who made it, and when." tabs={<ReportTabs />}>
      <Toolbar>
        <SearchInput value={search} onChange={setSearch} placeholder="Search by user, action, or record" aria-label="Search the audit log" />
      </Toolbar>
      {loading ? <LoadingState /> : error ? <ErrorState error={error} /> : (
        <DataTable
          rows={rows}
          onRowClick={setSelected}
          empty={search
            ? <EmptyState icon={History} title="No matching changes" description="Try a different search." action={<Button size="sm" onClick={() => setSearch("")}>Clear search</Button>} />
            : <EmptyState icon={History} title="No audited changes yet" description="Changes to transactions, accounts, contacts, and settings will appear here." />}
          columns={[
            { key: "created_at", label: "When", className: "whitespace-nowrap text-muted-foreground", render: (row) => formatDateTime(row.created_at) },
            { key: "actor", label: "User", className: "whitespace-nowrap" },
            { key: "action", label: "Action", className: "font-medium", render: (row) => sentence(row.action) },
            { key: "object_type", label: "Object", headerClassName: "hidden md:table-cell", className: "hidden md:table-cell text-muted-foreground" },
            { key: "object_id", label: "Record", headerClassName: "hidden md:table-cell", className: "hidden md:table-cell num text-muted-foreground" },
            {
              key: "details", label: <span className="sr-only">Details</span>, align: "right", className: "w-12 py-1.5", render: (row) => (
                <Tooltip content="View details">
                  <Button variant="ghost" size="icon-sm" aria-label={`View details of ${row.action} by ${row.actor}`} onClick={() => setSelected(row)}><Eye /></Button>
                </Tooltip>
              ),
            },
          ]}
        />
      )}
      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => !open && setSelected(null)}
        title="Change details"
        description={selected && `${sentence(selected.action)} by ${selected.actor} · ${formatDateTime(selected.created_at)}`}
        size="lg"
        footer={<Button onClick={() => setSelected(null)}>Close</Button>}
      >
        {selected && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">{selected.object_type} · record {selected.object_id}</p>
            <div className="grid gap-4 md:grid-cols-2">
              <Snapshot label="Before" value={selected.before} />
              <Snapshot label="After" value={selected.after} />
            </div>
          </div>
        )}
      </Dialog>
    </Page>
  );
}
