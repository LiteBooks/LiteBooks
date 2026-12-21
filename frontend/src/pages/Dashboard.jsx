import { useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "motion/react";
import { ArrowRight, ArrowLeftRight, Copy, FileText, Landmark, ReceiptText, TrendingUp, Upload, Wallet, CircleCheck } from "lucide-react";
import { ErrorState, formatDate, Money, plural, useApiData } from "../components/Common";
import { useApp } from "../context";
import { easeOut } from "@/lib/motion";
import { Badge, Button, Card, CardHeader, CodeBlock, DataTable, Dialog, EmptyState, Page, Skeleton, StatCard } from "@/components/ui";

const STATUS = { due: { label: "Due", tone: "warning" }, overdue: { label: "Overdue", tone: "danger" } };

function greeting() {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

function ImportNowDialog({ item, onClose }) {
  const { notify } = useApp();
  const range = item.suggested_start_date ? `from ${formatDate(item.suggested_start_date)} through today` : "covering all of its activity so far";
  const prompt = `Import my ${item.name} statement into LiteBooks${item.suggested_start_date ? `, starting ${item.suggested_start_date}` : ""}. Run a dry run first and show me the categories before posting.`;
  const copy = async () => {
    try { await navigator.clipboard.writeText(prompt); notify("Copied. Paste it to your assistant with the CSV."); }
    catch { notify("Couldn't copy. Select the text and copy it instead.", "warning"); }
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Import ${item.name}`}
      description={`Download the statement CSV ${range} from your bank, then give it to your AI assistant with this request.`}
      footer={<><Button asChild variant="ghost"><Link to="/settings/ai/">Set up AI access</Link></Button><Button variant="primary" onClick={copy}><Copy />Copy request</Button></>}
    >
      <CodeBlock>{prompt}</CodeBlock>
      {item.suggested_start_date && <p className="mt-3 text-[13px] text-muted-foreground">Starting earlier than this date can book rows without a bank reference twice.</p>}
    </Dialog>
  );
}

function ImportReminders({ items }) {
  const { session } = useApp();
  const [importing, setImporting] = useState(null);
  if (!items.length) return null;
  return (
    <Card className="overflow-hidden">
      <CardHeader title="Statements to import" description={`${plural(items.length, "account")} ${items.length === 1 ? "is" : "are"} behind on imports.`} />
      <ul className="divide-y divide-border border-t border-border">
        {items.map((item) => (
          <li key={item.account_id} className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-warning-soft text-warning"><Upload className="size-4" /></span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <Link to={`/accounts/${item.account_id}/`} className="truncate text-sm font-medium hover:text-primary">{item.name}</Link>
                <Badge tone={STATUS[item.status]?.tone || "warning"}>{STATUS[item.status]?.label || item.status}</Badge>
              </div>
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                {item.due_date && `Statement expected ${formatDate(item.due_date)} · `}
                {item.last_transaction_date ? `${plural(item.days_behind, "day")} behind · download from ${formatDate(item.suggested_start_date)}` : "Nothing imported yet"}
              </p>
            </div>
            {session.permissions.edit_books && <Button size="sm" onClick={() => setImporting(item)}>Import now</Button>}
          </li>
        ))}
      </ul>
      {importing && <ImportNowDialog item={importing} onClose={() => setImporting(null)} />}
    </Card>
  );
}

function QuickLinks() {
  const { session } = useApp();
  const links = [
    session.permissions.edit_books && { label: "Record a transaction", to: "/transactions/new/", icon: ArrowLeftRight },
    session.permissions.edit_books && { label: "Create an invoice", to: "/documents/new/invoice/", icon: FileText },
    session.permissions.edit_books && { label: "Enter a bill", to: "/documents/new/bill/", icon: ReceiptText },
    { label: "Profit and loss", to: "/reports/income-statement/", icon: TrendingUp },
    { label: "Balance sheet", to: "/reports/balance-sheet/", icon: Landmark },
  ].filter(Boolean);
  return (
    <Card>
      <CardHeader title="Shortcuts" />
      <nav className="px-2 pb-2">
        {links.map((link) => (
          <Link key={link.to} to={link.to} className="group flex h-10 items-center gap-3 rounded-lg px-3 text-sm text-foreground transition-colors hover:bg-accent">
            <link.icon className="size-4 text-subtle-foreground transition-colors group-hover:text-primary" />
            <span className="flex-1">{link.label}</span>
            <ArrowRight className="size-4 -translate-x-1 text-subtle-foreground opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100" />
          </Link>
        ))}
      </nav>
    </Card>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[118px] rounded-xl" />)}</div>
      <Skeleton className="h-80 rounded-xl" />
    </div>
  );
}

export default function Dashboard() {
  const { session } = useApp();
  const { data, loading, error } = useApiData("/api/dashboard/", []);
  const firstName = session.user.name.split(" ")[0];
  const today = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric" }).format(new Date());
  return (
    <Page title={`${greeting()}, ${firstName}`} description={`Here's where the business stands today, ${today}.`}>
      {loading ? <DashboardSkeleton /> : error ? <ErrorState error={error} /> : (
        <div className="space-y-6">
          <motion.div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" initial="initial" animate="animate" variants={{ animate: { transition: { staggerChildren: 0.06 } } }}>
            {[
              { label: "Cash on hand", value: data.metrics.cash, caption: "Bank and cash accounts", icon: Wallet, to: "/reports/balance-sheet/" },
              { label: "Owed to you", value: data.metrics.receivables, caption: "Open customer invoices", icon: FileText, to: "/documents/?kind=invoice" },
              { label: "You owe", value: data.metrics.payables, caption: "Open vendor bills", icon: ReceiptText, to: "/documents/?kind=bill" },
              { label: "Net income this year", value: data.metrics.net_income, caption: "Revenue less expenses", icon: TrendingUp, to: "/reports/income-statement/", tone: Number(data.metrics.net_income) < 0 ? "danger" : undefined },
            ].map((stat) => (
              <motion.div key={stat.label} variants={{ initial: { opacity: 0, y: 10 }, animate: { opacity: 1, y: 0, transition: { duration: 0.4, ease: easeOut } } }}>
                <StatCard {...stat} />
              </motion.div>
            ))}
          </motion.div>

          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
            <div className="min-w-0 space-y-6">
              <ImportReminders items={data.import_reminders || []} />
              <Card className="overflow-hidden">
                <CardHeader title="Recent activity" description="The latest posted transactions." action={<Button asChild variant="ghost" size="sm"><Link to="/transactions/">View all<ArrowRight /></Link></Button>} />
                <DataTable
                  bare
                  className="border-t border-border"
                  rows={data.recent_entries}
                  rowHref={(row) => `/transactions/${row.id}/`}
                  empty={<EmptyState icon={ArrowLeftRight} title="No transactions yet" description="Record your first transaction or import a bank statement to get started." action={session.permissions.edit_books && <Button asChild variant="primary" size="sm"><Link to="/transactions/new/">Record a transaction</Link></Button>} />}
                  columns={[
                    { key: "description", label: "Description", render: (row) => <div className="min-w-0"><p className="truncate font-medium">{row.description}</p><p className="truncate text-[13px] text-muted-foreground">{row.contact?.name || row.accounts.slice(0, 2).join(" · ")}</p></div>, className: "max-w-[22rem]" },
                    { key: "source", label: "Type", render: (row) => <Badge>{row.source_label}</Badge>, headerClassName: "hidden md:table-cell", className: "hidden md:table-cell" },
                    { key: "date", label: "Date", render: (row) => <span className="whitespace-nowrap text-muted-foreground">{formatDate(row.date)}</span> },
                    { key: "total", label: "Amount", align: "right", render: (row) => <Money value={row.total} className="font-medium" /> },
                  ]}
                />
              </Card>
            </div>
            <div className="space-y-6">
              <QuickLinks />
              {!(data.import_reminders || []).length && (
                <Card className="flex items-center gap-3 p-4">
                  <span className="grid size-9 place-items-center rounded-lg bg-success-soft text-success"><CircleCheck className="size-4" /></span>
                  <div><p className="text-sm font-medium">Imports are up to date</p><p className="text-[13px] text-muted-foreground">No statements are waiting.</p></div>
                </Card>
              )}
            </div>
          </div>
        </div>
      )}
    </Page>
  );
}
