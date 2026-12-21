import { useId, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { motion } from "motion/react";
import { ArrowUpRight, BookOpen, CalendarClock, Download, FileDown, HandCoins, Landmark, PieChart, Printer, Scale, TrendingUp, Users, Wallet } from "lucide-react";
import { ErrorState, formatDate, LoadingState, localToday, Money, useApiData } from "../components/Common";
import { ReportTabs } from "../components/SectionNav";
import { cn } from "@/lib/utils";
import { easeOut } from "@/lib/motion";
import { Button, Card, DataTable, DatePicker, EmptyState, FooterCell, Label, Page, SpotlightCard, Toolbar } from "@/components/ui";
import { CapitalRollforwardBody, PartnerAllocationBody } from "./Partnership";

const reports = [
  ["balance-sheet", "Balance sheet", "Assets, liabilities, and equity as of a date", Landmark],
  ["income-statement", "Profit and loss", "Revenue and expenses over a period", TrendingUp],
  ["trial-balance", "Trial balance", "Net debit and credit balances by account", Scale],
  ["general-ledger", "General ledger", "Every posted journal line", BookOpen],
  ["receivables-aging", "Receivables aging", "Open customer invoices by age", CalendarClock],
  ["payables-aging", "Payables aging", "Open vendor bills by age", HandCoins],
  ["owner-balances", "Owner balances", "Contributions, draws, and loans payable", Wallet],
  ["partner-allocation", "Partner allocation", "Income split among owners as ownership changes", PieChart],
  ["capital-rollforward", "Capital account rollforward", "Each owner's capital from beginning to end of a period", Users],
];
const reportGroups = [
  ["Financial statements", ["balance-sheet", "income-statement"]],
  ["Ledgers", ["trial-balance", "general-ledger"]],
  ["Receivables and payables", ["receivables-aging", "payables-aging"]],
  ["Owners and partners", ["owner-balances", "partner-allocation", "capital-rollforward"]],
];
const csvReports = ["partner-allocation", "capital-rollforward"];

export function ReportsIndex() {
  const bySlug = Object.fromEntries(reports.map((report) => [report[0], report]));
  return (
    <Page
      title="Reports"
      description="Financial statements, ledgers, and owner reports."
      tabs={<ReportTabs />}
      actions={<Button asChild><a href="/export/excel/"><FileDown />Export to Excel</a></Button>}
    >
      <div className="space-y-8">
        {reportGroups.map(([group, slugs], groupIndex) => (
          <section key={group}>
            <h2 className="mb-3 text-[15px] font-semibold tracking-tight">{group}</h2>
            <motion.div
              className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
              initial="initial"
              animate="animate"
              variants={{ animate: { transition: { staggerChildren: 0.04, delayChildren: groupIndex * 0.05 } } }}
            >
              {slugs.map((slug) => {
                const [, title, detail, Icon] = bySlug[slug];
                return (
                  <motion.div key={slug} variants={{ initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0, transition: { duration: 0.35, ease: easeOut } } }}>
                    <SpotlightCard as={Link} to={`/reports/${slug}/`} className="flex h-full items-start gap-3.5 p-4">
                      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-soft-foreground"><Icon className="size-[18px]" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-foreground">{title}</span>
                        <span className="mt-0.5 block text-[13px] text-muted-foreground">{detail}</span>
                      </span>
                      <ArrowUpRight className="size-4 shrink-0 text-subtle-foreground opacity-0 transition-all duration-200 group-hover/spot:translate-x-0.5 group-hover/spot:-translate-y-0.5 group-hover/spot:opacity-100" />
                    </SpotlightCard>
                  </motion.div>
                );
              })}
            </motion.div>
          </section>
        ))}
      </div>
    </Page>
  );
}

function DateFilter({ label, value, onChange }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={id} className="shrink-0 font-normal text-muted-foreground">{label}</Label>
      <DatePicker id={id} value={value} onChange={onChange} className="w-44" />
    </div>
  );
}

export function ReportDetail() {
  const { report } = useParams();
  const dateNow = localToday();
  const [filters, setFilters] = useState({ as_of: dateNow, start: `${dateNow.slice(0, 4)}-01-01`, end: dateNow });
  const [query, setQuery] = useState("");
  const { data, loading, error } = useApiData(`/api/reports/${report}/${query}`, [report, query]);
  const ranged = ["income-statement", "general-ledger", ...csvReports].includes(report);
  const run = (event) => { event.preventDefault(); const params = new URLSearchParams(ranged ? { start: filters.start, end: filters.end } : { as_of: filters.as_of }); setQuery(`?${params}`); };
  const title = data?.title || reports.find(([slug]) => slug === report)?.[1] || "Report";
  const period = data && (ranged
    ? (data.start && data.end ? `${formatDate(data.start)} – ${formatDate(data.end)}` : null)
    : (data.as_of ? `As of ${formatDate(data.as_of)}` : null));
  const actions = (
    <div className="flex items-center gap-2 print:hidden">
      {csvReports.includes(report) && data && <Button asChild><a href={`/api/reports/${report}/csv/?${new URLSearchParams({ start: data.start, end: data.end })}`}><Download />Export CSV</a></Button>}
      <Button onClick={() => window.print()}><Printer />Print</Button>
    </div>
  );
  return (
    <Page title={title} meta={period && <span className="num">{period}</span>} crumbs={[{ label: "Reports", to: "/reports/" }, { label: title }]} actions={actions}>
      <Card className="mb-6 p-3 print:hidden">
        <form onSubmit={run}>
          <Toolbar className="mb-0" end={<Button type="submit" variant="primary">Run report</Button>}>
            {ranged ? (
              <>
                <DateFilter label="From" value={filters.start} onChange={(value) => setFilters({ ...filters, start: value })} />
                <DateFilter label="Through" value={filters.end} onChange={(value) => setFilters({ ...filters, end: value })} />
              </>
            ) : (
              <DateFilter label="As of" value={filters.as_of} onChange={(value) => setFilters({ ...filters, as_of: value })} />
            )}
          </Toolbar>
        </form>
      </Card>
      {loading ? <LoadingState /> : error ? <ErrorState error={error} /> : <ReportBody data={data} />}
    </Page>
  );
}

/* Statement layout: a titled block of account rows ending in a subtotal row. */
function StatementGroup({ title, rows, totalLabel, total, extra }) {
  return (
    <tbody className="border-t border-border first:border-t-0">
      <tr>
        <th colSpan={2} scope="colgroup" className="px-5 pt-5 pb-2 text-left text-[15px] font-semibold tracking-tight text-foreground">{title}</th>
      </tr>
      {rows.length === 0 && !extra && (
        <tr><td colSpan={2} className="px-5 py-2 text-muted-foreground">No balances</td></tr>
      )}
      {rows.map((row) => (
        <tr key={row.account.id} className="transition-colors hover:bg-accent/50">
          <td className="py-2 pr-4 pl-8"><Link to={`/accounts/${row.account.id}/`} className="text-foreground hover:text-primary">{row.account.name}</Link></td>
          <td className="px-5 py-2 text-right"><Money value={row.balance} /></td>
        </tr>
      ))}
      {extra}
      <tr className="border-t border-border">
        <td className="px-5 py-2.5 font-semibold">{totalLabel}</td>
        <td className="px-5 py-2.5 text-right font-semibold"><Money value={total} /></td>
      </tr>
    </tbody>
  );
}

function Statement({ children, className }) {
  return (
    <Card className={cn("max-w-3xl overflow-hidden", className)}>
      <table className="w-full border-collapse text-sm">
        <colgroup><col /><col className="w-40" /></colgroup>
        {children}
      </table>
    </Card>
  );
}

const ledgerCell = (key, label) => ({ key, label, align: "right", render: (row) => Number(row[key]) ? <Money value={row[key]} /> : <span className="text-subtle-foreground">—</span> });

function ReportBody({ data }) {
  if (data.report === "trial-balance") return (
    <DataTable
      rows={data.rows}
      getKey={(row) => row.account.id}
      rowHref={(row) => `/accounts/${row.account.id}/`}
      empty={<EmptyState icon={Scale} title="No balances" description="No accounts have a balance on this date." />}
      columns={[
        { key: "account", label: "Account", render: (row) => <span className="font-medium">{row.account.display_name}</span> },
        ledgerCell("debit", "Debit balance"),
        ledgerCell("credit", "Credit balance"),
      ]}
      footer={<tr><FooterCell>Totals</FooterCell><FooterCell align="right">{<Money value={data.total_debits} />}</FooterCell><FooterCell align="right"><Money value={data.total_credits} /></FooterCell></tr>}
    />
  );
  if (data.report === "balance-sheet") return (
    <Statement>
      {["asset", "liability", "equity"].map((key) => (
        <StatementGroup
          key={key}
          title={{ asset: "Assets", liability: "Liabilities", equity: "Equity" }[key]}
          rows={data.groups[key].rows}
          totalLabel={`Total ${key === "asset" ? "assets" : key === "liability" ? "liabilities" : "equity"}`}
          total={data.groups[key].total}
          extra={key === "equity" && Number(data.groups[key].current_earnings) !== 0 ? (
            <tr><td className="py-2 pr-4 pl-8 text-muted-foreground">Current earnings</td><td className="px-5 py-2 text-right"><Money value={data.groups[key].current_earnings} /></td></tr>
          ) : null}
        />
      ))}
    </Statement>
  );
  if (data.report === "income-statement") return (
    <Statement>
      <StatementGroup title="Revenue" rows={data.revenue} totalLabel="Total revenue" total={data.revenue_total} />
      <StatementGroup title="Expenses" rows={data.expenses} totalLabel="Total expenses" total={data.expense_total} />
      <tbody>
        <tr className="border-t-[3px] border-double border-border-strong bg-surface-2/50">
          <td className="px-5 py-3.5 text-[15px] font-semibold">Net income</td>
          <td className="px-5 py-3.5 text-right text-[15px] font-semibold"><Money value={data.net_income} signed /></td>
        </tr>
      </tbody>
    </Statement>
  );
  if (data.report === "general-ledger") return (
    <DataTable
      rows={data.lines}
      rowHref={(row) => `/transactions/${row.entry.id}/`}
      empty={<EmptyState icon={BookOpen} title="No activity in this period" description="Try a wider date range." />}
      columns={[
        { key: "date", label: "Date", render: (row) => <span className="whitespace-nowrap text-muted-foreground">{formatDate(row.date)}</span> },
        { key: "entry", label: "Entry", render: (row) => <Link to={`/transactions/${row.entry.id}/`} className="num text-muted-foreground hover:text-primary">{row.entry.number}</Link>, headerClassName: "hidden md:table-cell", className: "hidden md:table-cell" },
        { key: "account", label: "Account", render: (row) => <span className="font-medium">{row.account.display_name}</span> },
        { key: "description", label: "Description", render: (row) => <span className="line-clamp-2 text-muted-foreground">{row.description}</span>, headerClassName: "hidden lg:table-cell", className: "hidden lg:table-cell max-w-[24rem]" },
        ledgerCell("debit", "Debit"),
        ledgerCell("credit", "Credit"),
      ]}
    />
  );
  if (["receivables-aging", "payables-aging"].includes(data.report)) return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {Object.entries(data.buckets).map(([label, value]) => (
          <Card key={label} className="p-4">
            <p className="text-[13px] text-muted-foreground">{label}</p>
            <p className="mt-1.5 text-lg font-semibold tracking-tight"><Money value={value} /></p>
          </Card>
        ))}
      </div>
      <DataTable
        rows={data.rows}
        getKey={(row) => row.document.id}
        rowHref={(row) => `/documents/${row.document.id}/`}
        empty={<EmptyState icon={CalendarClock} title="No open items" description="Everything is paid up as of this date." />}
        columns={[
          { key: "document", label: "Document", render: (row) => <Link to={`/documents/${row.document.id}/`} className="num font-medium hover:text-primary">{row.document.number}</Link> },
          { key: "contact", label: "Contact", render: (row) => row.document.contact.name },
          { key: "due", label: "Due", render: (row) => <span className="whitespace-nowrap text-muted-foreground">{formatDate(row.document.due_date)}</span>, headerClassName: "hidden sm:table-cell", className: "hidden sm:table-cell" },
          { key: "days", label: "Days overdue", align: "right", headerClassName: "hidden md:table-cell", className: "hidden md:table-cell" },
          { key: "bucket", label: "Bucket", render: (row) => <span className="text-muted-foreground">{row.bucket}</span>, headerClassName: "hidden md:table-cell", className: "hidden md:table-cell" },
          { key: "balance", label: "Balance", align: "right", render: (row) => <Money value={row.balance} className="font-medium" /> },
        ]}
      />
    </div>
  );
  if (data.report === "owner-balances") return (
    <DataTable
      rows={data.rows}
      getKey={(row) => row.owner.id}
      empty={<EmptyState icon={Users} title="No owner activity" description="Contributions, draws, and loans recorded for owners show here." />}
      columns={[
        { key: "owner", label: "Owner", render: (row) => <span className="font-medium">{row.owner.name}</span> },
        { key: "contributions", label: "Contributions", align: "right", render: (row) => <Money value={row.contributions} /> },
        { key: "draws", label: "Draws", align: "right", render: (row) => <Money value={row.draws} /> },
        { key: "owed", label: "Amount owed", align: "right", render: (row) => <Money value={row.owed} className="font-medium" /> },
      ]}
    />
  );
  if (data.report === "partner-allocation") return <PartnerAllocationBody data={data} />;
  if (data.report === "capital-rollforward") return <CapitalRollforwardBody data={data} />;
  return null;
}
