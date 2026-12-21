import { useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import { Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Link, Stack, Typography } from "@mui/material";
import AddRounded from "@mui/icons-material/AddRounded";
import ArrowForwardRounded from "@mui/icons-material/ArrowForwardRounded";
import ContentCopyRounded from "@mui/icons-material/ContentCopyRounded";
import { DataTable, ErrorState, formatDate, formatMoney, LoadingState, Page, useApiData } from "../components/Common";
import { useApp } from "../context";

const STATUS = { due: { label: "Due", color: "warning" }, overdue: { label: "Overdue", color: "error" } };

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function ImportNowDialog({ item, onClose }) {
  const { notify } = useApp();
  const range = item.suggested_start_date ? `from ${formatDate(item.suggested_start_date)} through today` : "covering all of its activity so far";
  const prompt = `Import my ${item.name} statement into LiteBooks${item.suggested_start_date ? `, starting ${item.suggested_start_date}` : ""}. Run a dry run first and show me the categories before posting.`;
  const copy = async () => { try { await navigator.clipboard.writeText(prompt); notify("Copied the request for your assistant."); } catch { notify("Could not copy. Select the text and copy it instead.", "warning"); } };
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Import {item.name}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ mb: 2 }}>Download the statement CSV {range} from your bank, then give it to your AI assistant to import.{item.suggested_start_date && " Starting earlier can book rows that have no bank reference twice."}</Typography>
        <Box sx={{ p: 1.5, bgcolor: "action.hover", borderRadius: 1, fontFamily: "monospace", fontSize: 13, mb: 1 }}>{prompt}</Box>
        <Button size="small" startIcon={<ContentCopyRounded />} onClick={copy}>Copy request</Button>
      </DialogContent>
      <DialogActions><Button component={RouterLink} to="/settings/ai/" color="inherit">AI access</Button><Button onClick={onClose} variant="contained">Done</Button></DialogActions>
    </Dialog>
  );
}

function ImportReminders({ items }) {
  const { session } = useApp();
  const [importing, setImporting] = useState(null);
  if (!items.length) return null;
  return (
    <Box sx={{ mt: 4 }}>
      <Typography variant="h2" sx={{ mb: 1.5 }}>Statements to import</Typography>
      <Stack spacing={1.5}>
        {items.map((item) => <Card key={item.account_id} variant="outlined" sx={{ borderLeft: 4, borderLeftColor: `${STATUS[item.status]?.color || "warning"}.main` }}><CardContent sx={{ display: "flex", flexDirection: { xs: "column", md: "row" }, gap: 2, alignItems: { md: "center" }, "&:last-child": { pb: 2 } }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 0.5 }}>
              <Link component={RouterLink} to={`/accounts/${item.account_id}/`} sx={{ fontWeight: 700 }}>{item.name}</Link>
              <Chip size="small" color={STATUS[item.status]?.color} label={STATUS[item.status]?.label || item.status} />
            </Stack>
            <Typography variant="body2" color="text.secondary">
              {item.due_date ? `Statement expected ${formatDate(item.due_date)} · ` : ""}
              {item.last_transaction_date ? <>Last imported transaction {formatDate(item.last_transaction_date)} · {plural(item.days_behind, "day")} behind · Download from <b>{formatDate(item.suggested_start_date)}</b></> : "Nothing imported yet"}
            </Typography>
          </Box>
          {session.permissions.edit_books && <Button variant="contained" size="small" sx={{ flexShrink: 0 }} onClick={() => setImporting(item)}>Import now</Button>}
        </CardContent></Card>)}
      </Stack>
      {importing && <ImportNowDialog item={importing} onClose={() => setImporting(null)} />}
    </Box>
  );
}

export default function Dashboard() {
  const { session } = useApp();
  const { data, loading, error } = useApiData("/api/dashboard/", []);
  return (
    <Page title="Financial snapshot" eyebrow="Company overview" actions={session.permissions.edit_books && <Button component={RouterLink} to="/transactions/new/" variant="contained" startIcon={<AddRounded />}>New transaction</Button>}>
      {loading ? <LoadingState /> : error ? <ErrorState error={error} /> : <>
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2, 1fr)", xl: "repeat(4, 1fr)" }, gap: 2 }}>
          {[
            ["Cash", data.metrics.cash, "Bank and cash accounts"], ["Receivables", data.metrics.receivables, "Open customer invoices"],
            ["Payables", data.metrics.payables, "Open vendor bills"], ["Year-to-date net income", data.metrics.net_income, "Revenue less expenses"],
          ].map(([label, value, caption]) => <Card key={label}><CardContent><Typography variant="overline" color="text.secondary">{label}</Typography><Typography sx={{ fontSize: 25, fontWeight: 700, fontVariantNumeric: "tabular-nums", color: Number(value) < 0 ? "error.main" : "text.primary" }}>{formatMoney(value)}</Typography><Typography variant="caption" color="text.secondary">{caption}</Typography></CardContent></Card>)}
        </Box>
        <ImportReminders items={data.import_reminders || []} />
        <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", mt: 4, mb: 1.5 }}><Typography variant="h2">Recent transactions</Typography><Button component={RouterLink} to="/transactions/" endIcon={<ArrowForwardRounded />}>View all</Button></Stack>
        <DataTable rows={data.recent_entries} emptyTitle="No transactions yet" columns={[
          { key: "date", label: "Date", render: (row) => formatDate(row.date) },
          { key: "number", label: "Entry", render: (row) => <Link sx={{ fontWeight: 700 }} component={RouterLink} to={`/transactions/${row.id}/`}>{row.number}</Link> },
          { key: "description", label: "Description", sx: { minWidth: 220 } },
          { key: "source", label: "Source", render: (row) => <Chip size="small" label={row.source_label} variant="outlined" /> },
          { key: "total", label: "Amount", align: "right", render: (row) => <Typography sx={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{formatMoney(row.total)}</Typography> },
        ]} />
      </>}
    </Page>
  );
}

