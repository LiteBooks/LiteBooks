import { NavLink, Outlet } from "react-router-dom";
import { motion } from "motion/react";
import { useApp } from "../context";
import { cn } from "@/lib/utils";
import { spring } from "@/lib/motion";
import { ownerTabs, reportTabs, settingsNav } from "@/lib/nav";
import { Tabs } from "@/components/ui";

/** Tabs shared by the Owners screens: pass as <Page tabs={<OwnerTabs />}>. */
export function OwnerTabs() {
  const { session } = useApp();
  return <Tabs items={ownerTabs(session)} />;
}

/** Tabs shared by the Reports screens. */
export function ReportTabs() {
  return <Tabs items={reportTabs()} />;
}

/**
 * Settings: one place for every preference, with a sub-navigation on the left
 * (a scrolling row of links on small screens). Each settings page renders a
 * normal <Page> inside.
 */
export function SettingsLayout() {
  const { session } = useApp();
  const groups = settingsNav(session);
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 lg:flex-row lg:gap-10">
      <aside className="lg:w-56 lg:shrink-0">
        <h1 className="mb-4 hidden text-2xl font-semibold tracking-tight lg:block">Settings</h1>
        <nav aria-label="Settings" className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-1 [scrollbar-width:none] lg:mx-0 lg:flex-col lg:gap-5 lg:overflow-visible lg:px-0">
          {groups.map((group) => (
            <div key={group.group} className="contents lg:block">
              <p className="mb-1.5 hidden px-2.5 text-xs font-medium text-subtle-foreground lg:block">{group.group}</p>
              <div className="contents lg:flex lg:flex-col lg:gap-0.5">
                {group.items.map((item) => (
                  <NavLink key={item.to} to={item.to} className={({ isActive }) => cn("relative flex h-9 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium whitespace-nowrap transition-colors", isActive ? "text-foreground" : "text-muted-foreground hover:bg-accent/70 hover:text-foreground")}>
                    {({ isActive }) => <>
                      {isActive && <motion.span layoutId="settings-pill" transition={spring} className="absolute inset-0 rounded-lg border border-border bg-surface shadow-xs" />}
                      <item.icon className={cn("relative z-10 size-4", isActive ? "text-primary" : "text-subtle-foreground")} />
                      <span className="relative z-10">{item.label}</span>
                      {item.badge && <span className="relative z-10 ml-auto size-2 rounded-full bg-warning" />}
                    </>}
                  </NavLink>
                ))}
              </div>
            </div>
          ))}
        </nav>
      </aside>
      <div className="min-w-0 flex-1"><Outlet /></div>
    </div>
  );
}
