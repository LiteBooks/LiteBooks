import {
  ArrowLeftRight, BookUser, ChartPie, FileText, Home, Landmark, Plus, ReceiptText, Settings, Split, UserRound, Users,
  Wallet, BarChart3, History, Bell, Bot, Download, Lock, UserCog, FileInput, HandCoins,
} from "lucide-react";

/*
 * The information architecture, in one place. The sidebar, the settings
 * sub-navigation, and the command menu are all built from these lists.
 *
 * Sidebar: the everyday work first (money in and out), then the records
 * behind it, then reporting. Owner-related screens (balances, ownership,
 * founder expenses) live together under Owners; reports and the audit log
 * together under Reports; every setting under one Settings page.
 */
export function primaryNav(session) {
  return [
    { label: "Home", to: "/", icon: Home, end: true },
    { label: "Transactions", to: "/transactions/", icon: ArrowLeftRight },
    { label: "Invoices & bills", to: "/documents/", icon: ReceiptText },
    { label: "Accounts", to: "/accounts/", icon: Landmark },
    { label: "Contacts", to: "/contacts/", icon: BookUser },
    { label: "Owners", to: "/owners/", icon: Users },
    { label: "Reports", to: "/reports/", icon: BarChart3 },
  ];
}

export function ownerTabs(session) {
  return [
    { label: "Balances", to: "/owners/", end: true, icon: Wallet },
    session.permissions.administer && { label: "Ownership", to: "/owners/ownership/", icon: ChartPie },
    { label: "Founder expenses", to: "/owners/founder-expenses/", icon: HandCoins },
  ].filter(Boolean);
}

export function reportTabs() {
  return [
    { label: "Reports", to: "/reports/", match: (pathname) => pathname.startsWith("/reports/") && !pathname.startsWith("/reports/audit"), icon: BarChart3 },
    { label: "Audit log", to: "/reports/audit/", icon: History },
  ];
}

export function settingsNav(session) {
  const admin = session.permissions.administer;
  return [
    { group: "Account", items: [
      { label: "Profile", to: "/settings/profile/", icon: UserRound, description: "Your name, email, and password" },
    ] },
    { group: "Workspace", items: [
      admin && { label: "Users", to: "/settings/users/", icon: UserCog, description: "Who can sign in and what they can do" },
      admin && { label: "Period locks", to: "/settings/periods/", icon: Lock, description: "Close months so they can't change" },
      admin && { label: "Statement imports", to: "/settings/imports/", icon: FileInput, description: "How imported rows are matched" },
      admin && { label: "Notifications", to: "/settings/notifications/", icon: Bell, description: "Where reminders are posted" },
    ].filter(Boolean) },
    { group: "Integrations & system", items: [
      { label: "AI access", to: "/settings/ai/", icon: Bot, description: "Connect an AI assistant" },
      admin && { label: "Software update", to: "/settings/updates/", icon: Download, description: "Install new LiteBooks versions", badge: Boolean(session.update_available) },
    ].filter(Boolean) },
  ].filter((group) => group.items.length);
}

/** Things you can create from anywhere (the New menu and the command menu). */
export function createActions(session) {
  if (!session.permissions.edit_books) return [];
  return [
    { label: "Transaction", to: "/transactions/new/", icon: ArrowLeftRight },
    { label: "Split transaction", to: "/transactions/new/split/", icon: Split },
    { label: "Invoice", to: "/documents/new/invoice/", icon: FileText },
    { label: "Bill", to: "/documents/new/bill/", icon: ReceiptText },
    { label: "Owner activity", to: "/owners/activity/new/", icon: Wallet },
    { label: "Contact", to: "/contacts/new/", icon: BookUser },
  ];
}

export const settingsIcon = Settings;
export const newIcon = Plus;
