import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { motion } from "motion/react";
import Layout from "./components/Layout";
import { BrandMark } from "./components/Common";
import { SettingsLayout } from "./components/SectionNav";
import { Button, EmptyState, Page } from "@/components/ui";
import { useApp } from "./context";
import Dashboard from "./pages/Dashboard";
import { AccountsList, AccountDetail, AccountForm } from "./pages/Accounts";
import AuditPage from "./pages/Audit";
import { ContactsList, ContactForm } from "./pages/Contacts";
import { DocumentsList, DocumentDetail, DocumentForm, PaymentForm } from "./pages/Documents";
import FounderExpensesPage from "./pages/FounderExpenses";
import LoginPage from "./pages/Login";
import { OwnersList, OwnerActivityForm } from "./pages/Owners";
import { PartnershipSettingsPage } from "./pages/Partnership";
import { ReportDetail, ReportsIndex } from "./pages/Reports";
import { AiAccessPage, ImportSettingsPage, NotificationsPage, PeriodsPage, ProfilePage, UserEditPage, UsersPage } from "./pages/Settings";
import SystemUpdatePage from "./pages/SystemUpdate";
import { TransactionDetail, TransactionForm, TransactionsList } from "./pages/Transactions";
import { Link } from "react-router-dom";
import { Compass } from "lucide-react";

function FullPageLoading() {
  return (
    <div className="grid min-h-screen place-items-center bg-background">
      <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.4 }} className="flex flex-col items-center gap-4">
        <motion.div animate={{ y: [0, -4, 0] }} transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}><BrandMark size={48} /></motion.div>
        <p className="text-sm text-muted-foreground">Loading your books…</p>
      </motion.div>
    </div>
  );
}

function NotFound() {
  return <Page title="Page not found"><EmptyState icon={Compass} title="We couldn't find that page" description="It may have moved. Try the search, or head back home." action={<Button asChild variant="primary"><Link to="/">Go home</Link></Button>} /></Page>;
}

export default function App() {
  const { session, options } = useApp();
  const location = useLocation();
  if (!session) return <FullPageLoading />;
  if (!session.authenticated) return location.pathname === "/login/" ? <LoginPage /> : <Navigate to="/login/" replace state={{ from: location.pathname }} />;
  if (!options) return <FullPageLoading />;
  if (location.pathname === "/login/") return <Navigate to="/" replace />;
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/transactions/" element={<TransactionsList />} />
        <Route path="/transactions/new/" element={<TransactionForm />} />
        <Route path="/transactions/new/split/" element={<TransactionForm />} />
        <Route path="/transactions/:id/" element={<TransactionDetail />} />
        <Route path="/transactions/:id/edit/" element={<TransactionForm />} />
        <Route path="/accounts/" element={<AccountsList />} />
        <Route path="/accounts/new/" element={<AccountForm />} />
        <Route path="/accounts/:id/" element={<AccountDetail />} />
        <Route path="/accounts/:id/edit/" element={<AccountForm />} />
        <Route path="/contacts/" element={<ContactsList />} />
        <Route path="/contacts/new/" element={<ContactForm />} />
        <Route path="/contacts/:id/edit/" element={<ContactForm />} />
        <Route path="/documents/" element={<DocumentsList />} />
        <Route path="/documents/new/:kind/" element={<DocumentForm />} />
        <Route path="/documents/:id/" element={<DocumentDetail />} />
        <Route path="/documents/:id/edit/" element={<DocumentForm />} />
        <Route path="/documents/:id/payment/" element={<PaymentForm />} />
        <Route path="/owners/" element={<OwnersList />} />
        <Route path="/owners/ownership/" element={<PartnershipSettingsPage />} />
        <Route path="/owners/founder-expenses/" element={<FounderExpensesPage />} />
        <Route path="/owners/activity/new/" element={<OwnerActivityForm />} />
        <Route path="/owners/activity/:id/edit/" element={<OwnerActivityForm />} />
        <Route path="/reports/" element={<ReportsIndex />} />
        <Route path="/reports/audit/" element={<AuditPage />} />
        <Route path="/reports/:report/" element={<ReportDetail />} />
        <Route path="/settings/" element={<SettingsLayout />}>
          <Route index element={<Navigate to="/settings/profile/" replace />} />
          <Route path="profile/" element={<ProfilePage />} />
          <Route path="users/" element={<UsersPage />} />
          <Route path="users/:id/edit/" element={<UserEditPage />} />
          <Route path="periods/" element={<PeriodsPage />} />
          <Route path="imports/" element={<ImportSettingsPage />} />
          <Route path="notifications/" element={<NotificationsPage />} />
          <Route path="ai/" element={<AiAccessPage />} />
          <Route path="updates/" element={<SystemUpdatePage />} />
        </Route>
        {/* Addresses from before the navigation was reorganised. */}
        <Route path="/settings/partnership/" element={<Navigate to="/owners/ownership/" replace />} />
        <Route path="/founder-expenses/" element={<Navigate to={`/owners/founder-expenses/${location.search}`} replace />} />
        <Route path="/audit/" element={<Navigate to={`/reports/audit/${location.search}`} replace />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Layout>
  );
}
