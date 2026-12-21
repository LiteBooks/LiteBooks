import { useEffect, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { Dialog as RDialog } from "radix-ui";
import {
  ChevronsUpDown, LogOut, Menu as MenuIcon, Monitor, Moon, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings, Sun, UserRound, X,
} from "lucide-react";
import { api } from "../api";
import { useApp } from "../context";
import { cn } from "@/lib/utils";
import { spring, easeOut } from "@/lib/motion";
import { useTheme } from "@/lib/theme";
import { createActions, primaryNav } from "@/lib/nav";
import { Avatar, Button, Menu, MenuContent, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger, Tooltip } from "@/components/ui";
import { BrandMark } from "./Common";
import CommandMenu from "./CommandMenu";

const COLLAPSE_KEY = "litebooks-sidebar-collapsed";

function isActive(pathname, item) {
  return item.end ? pathname === item.to : pathname.startsWith(item.to);
}

function NavItem({ item, active, collapsed, onNavigate, layoutId }) {
  const Icon = item.icon;
  const link = (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group relative flex h-9 items-center gap-3 rounded-lg px-2.5 text-sm font-medium transition-colors duration-150",
        active ? "text-foreground" : "text-muted-foreground hover:bg-accent/70 hover:text-foreground",
        collapsed && "justify-center px-0",
      )}
    >
      {active && <motion.span layoutId={layoutId} transition={spring} className="absolute inset-0 rounded-lg border border-border bg-surface shadow-xs" />}
      <span className="relative z-10 flex items-center">
        <Icon className={cn("size-[18px] shrink-0 transition-colors", active ? "text-primary" : "text-subtle-foreground group-hover:text-foreground")} strokeWidth={active ? 2.2 : 2} />
        {item.badge && <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-warning ring-2 ring-sidebar" />}
      </span>
      {!collapsed && <span className="relative z-10 truncate">{item.label}</span>}
    </NavLink>
  );
  return collapsed ? <Tooltip content={item.label} side="right">{link}</Tooltip> : link;
}

function UserMenu({ collapsed }) {
  const { session, refreshSession } = useApp();
  const { theme, setTheme } = useTheme();
  const navigate = useNavigate();
  const signOut = async () => {
    await api("/api/auth/logout/", { method: "POST" });
    await refreshSession();
    navigate("/login/");
  };
  return (
    <Menu>
      <MenuTrigger asChild>
        <button type="button" aria-label="Account menu" className={cn("flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left transition-colors hover:bg-accent/70 data-[state=open]:bg-accent", collapsed && "justify-center")}>
          <Avatar name={session.user.name} className="ring-sidebar" />
          {!collapsed && <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-foreground">{session.user.name}</span>
              <span className="block truncate text-xs text-muted-foreground">{session.user.role_label}</span>
            </span>
            <ChevronsUpDown className="size-4 text-subtle-foreground" />
          </>}
        </button>
      </MenuTrigger>
      <MenuContent side={collapsed ? "right" : "top"} align={collapsed ? "end" : "start"} className="w-60">
        <MenuLabel>Signed in as {session.user.username}</MenuLabel>
        <MenuItem icon={UserRound} onSelect={() => navigate("/settings/profile/")}>Profile</MenuItem>
        <MenuItem icon={Settings} onSelect={() => navigate("/settings/")}>Settings</MenuItem>
        <MenuSeparator />
        <MenuLabel>Appearance</MenuLabel>
        <MenuRadioGroup value={theme} onValueChange={setTheme}>
          <MenuRadioItem value="light" icon={Sun}>Light</MenuRadioItem>
          <MenuRadioItem value="dark" icon={Moon}>Dark</MenuRadioItem>
          <MenuRadioItem value="system" icon={Monitor}>System</MenuRadioItem>
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuItem icon={LogOut} onSelect={signOut}>Sign out</MenuItem>
      </MenuContent>
    </Menu>
  );
}

function SidebarContents({ collapsed, onToggle, onNavigate, mobile = false }) {
  const { session } = useApp();
  const { pathname } = useLocation();
  const items = primaryNav(session);
  const settings = { label: "Settings", to: "/settings/", icon: Settings, badge: Boolean(session.update_available) };
  const layoutId = mobile ? "nav-pill-mobile" : "nav-pill";
  return (
    <div className="flex h-full flex-col">
      <div className={cn("flex h-14 shrink-0 items-center gap-2 px-3", collapsed && "justify-center px-0")}>
        <Link to="/" onClick={onNavigate} className={cn("flex min-w-0 items-center gap-2.5 rounded-md p-1", collapsed && "p-0")}>
          <BrandMark size={28} />
          {!collapsed && <span className="truncate text-[15px] font-semibold tracking-tight text-foreground">LiteBooks</span>}
        </Link>
        {!collapsed && onToggle && (
          <Tooltip content="Collapse sidebar" side="right">
            <Button variant="ghost" size="icon-sm" className="ml-auto text-subtle-foreground" onClick={onToggle} aria-label="Collapse sidebar"><PanelLeftClose /></Button>
          </Tooltip>
        )}
      </div>
      <nav aria-label="Primary" className={cn("flex-1 space-y-0.5 overflow-y-auto px-3 pt-2", collapsed && "px-2.5")}>
        {items.map((item) => <NavItem key={item.to} item={item} active={isActive(pathname, item)} collapsed={collapsed} onNavigate={onNavigate} layoutId={layoutId} />)}
      </nav>
      <div className={cn("shrink-0 space-y-1 border-t border-border p-3", collapsed && "px-2.5")}>
        {collapsed && onToggle && (
          <Tooltip content="Expand sidebar" side="right">
            <button type="button" onClick={onToggle} aria-label="Expand sidebar" className="flex h-9 w-full items-center justify-center rounded-lg text-subtle-foreground transition-colors hover:bg-accent/70 hover:text-foreground"><PanelLeftOpen className="size-[18px]" /></button>
          </Tooltip>
        )}
        <NavItem item={settings} active={pathname.startsWith("/settings/")} collapsed={collapsed} onNavigate={onNavigate} layoutId={layoutId} />
        <UserMenu collapsed={collapsed} />
      </div>
    </div>
  );
}

function NewMenu() {
  const { session } = useApp();
  const navigate = useNavigate();
  const actions = createActions(session);
  if (!actions.length) return null;
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="primary" size="sm" className="h-8"><Plus />New</Button>
      </MenuTrigger>
      <MenuContent className="w-52">
        <MenuLabel>Create</MenuLabel>
        {actions.map((action) => <MenuItem key={action.to} icon={action.icon} onSelect={() => navigate(action.to)}>{action.label}</MenuItem>)}
      </MenuContent>
    </Menu>
  );
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  return (
    <Tooltip content={dark ? "Switch to light mode" : "Switch to dark mode"}>
      <Button variant="ghost" size="icon-sm" onClick={() => setTheme(dark ? "light" : "dark")} aria-label="Toggle color theme" className="overflow-hidden">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span key={dark ? "moon" : "sun"} initial={{ y: -14, opacity: 0, rotate: -40 }} animate={{ y: 0, opacity: 1, rotate: 0 }} exit={{ y: 14, opacity: 0, rotate: 40 }} transition={{ duration: 0.2, ease: easeOut }}>
            {dark ? <Moon /> : <Sun />}
          </motion.span>
        </AnimatePresence>
      </Button>
    </Tooltip>
  );
}

function SearchButton({ onOpen }) {
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <button type="button" onClick={onOpen} className="group flex h-8 w-full max-w-sm items-center gap-2 rounded-lg border border-border bg-surface px-2.5 text-sm text-subtle-foreground shadow-xs transition-colors hover:border-border-strong hover:text-muted-foreground">
      <Search className="size-4" />
      <span className="flex-1 truncate text-left">Search or jump to…</span>
      <kbd className="hidden rounded border border-border bg-surface-2 px-1.5 text-[11px] font-medium text-muted-foreground sm:inline">{mac ? "⌘" : "Ctrl"} K</kbd>
    </button>
  );
}

export default function Layout({ children }) {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === "1");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const { pathname } = useLocation();

  const toggle = () => setCollapsed((value) => { localStorage.setItem(COLLAPSE_KEY, value ? "0" : "1"); return !value; });
  useEffect(() => { setMobileOpen(false); }, [pathname]);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [pathname]);
  useEffect(() => {
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); setCommandOpen((open) => !open); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="min-h-screen bg-background">
      {/* Desktop sidebar */}
      <motion.aside
        initial={false}
        animate={{ width: collapsed ? 68 : 248 }}
        transition={spring}
        className="fixed inset-y-0 left-0 z-30 hidden border-r border-border bg-sidebar lg:block"
      >
        <SidebarContents collapsed={collapsed} onToggle={toggle} />
      </motion.aside>

      {/* Mobile sidebar */}
      <RDialog.Root open={mobileOpen} onOpenChange={setMobileOpen}>
        <AnimatePresence>
          {mobileOpen && (
            <RDialog.Portal forceMount>
              <RDialog.Overlay asChild forceMount><motion.div className="fixed inset-0 z-40 bg-black/40 lg:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} /></RDialog.Overlay>
              <RDialog.Content asChild forceMount>
                <motion.div className="fixed inset-y-0 left-0 z-50 w-72 border-r border-border bg-sidebar shadow-lg lg:hidden" initial={{ x: "-100%" }} animate={{ x: 0 }} exit={{ x: "-100%" }} transition={spring}>
                  <RDialog.Title className="sr-only">Navigation</RDialog.Title>
                  <RDialog.Description className="sr-only">Main navigation</RDialog.Description>
                  <RDialog.Close asChild><Button variant="ghost" size="icon-sm" className="absolute top-3 right-3" aria-label="Close navigation"><X /></Button></RDialog.Close>
                  <SidebarContents collapsed={false} mobile onNavigate={() => setMobileOpen(false)} />
                </motion.div>
              </RDialog.Content>
            </RDialog.Portal>
          )}
        </AnimatePresence>
      </RDialog.Root>

      <div className={cn("min-w-0 transition-[padding] duration-300 ease-(--ease-out-soft)", collapsed ? "lg:pl-[68px]" : "lg:pl-[248px]")}>
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-border bg-background/80 px-4 backdrop-blur-md sm:px-6">
          <Button variant="ghost" size="icon-sm" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><MenuIcon /></Button>
          <Link to="/" className="lg:hidden" aria-label="LiteBooks home"><BrandMark size={26} /></Link>
          <div className="flex flex-1 justify-center px-2 sm:justify-start sm:px-0"><SearchButton onOpen={() => setCommandOpen(true)} /></div>
          <ThemeToggle />
          <NewMenu />
        </header>
        <main className="px-4 pt-6 pb-16 sm:px-6 lg:px-8 lg:pt-8">{children}</main>
      </div>

      <CommandMenu open={commandOpen} onOpenChange={setCommandOpen} />
    </div>
  );
}
