import { useId } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { spring } from "@/lib/motion";

/**
 * Underlined tabs with a sliding indicator. Either controlled
 * (value/onValueChange, items with `value`) or route-based (items with `to`).
 */
export function Tabs({ items, value, onValueChange, className }) {
  const layoutId = useId();
  const { pathname, search } = useLocation();
  return (
    <div role="tablist" className={cn("flex gap-1 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--border)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden", className)}>
      {items.map((item) => {
        const active = item.to ? isActiveLink(item, pathname, search) : item.value === value;
        const inner = (
          <>
            <span className="relative z-10 flex items-center gap-1.5">
              {item.icon && <item.icon className="size-4" />}
              {item.label}
              {item.count != null && <span className={cn("num rounded-full px-1.5 text-xs", active ? "bg-primary-soft text-primary-soft-foreground" : "bg-accent text-muted-foreground")}>{item.count}</span>}
            </span>
            {active && <motion.span layoutId={layoutId} transition={spring} className="absolute inset-x-1 bottom-0 h-0.5 rounded-full bg-primary" />}
          </>
        );
        const cls = cn("relative flex h-10 shrink-0 items-center px-2.5 text-sm font-medium transition-colors", active ? "text-foreground" : "text-muted-foreground hover:text-foreground");
        return item.to
          ? <NavLink key={item.to} to={item.to} role="tab" aria-selected={active} className={cls} end={item.end}>{inner}</NavLink>
          : <button key={item.value} type="button" role="tab" aria-selected={active} className={cls} onClick={() => onValueChange(item.value)}>{inner}</button>;
      })}
    </div>
  );
}

function isActiveLink(item, pathname, search) {
  const [path, query = ""] = item.to.split("?");
  if (item.match) return item.match(pathname, search);
  if (query) return pathname === path && new URLSearchParams(search).toString().includes(query);
  return item.end ? pathname === path : pathname.startsWith(path);
}

/** A pill switch for filters with a few options (e.g. All / Invoices / Bills). */
export function Segmented({ options, value, onValueChange, className, size = "md" }) {
  const layoutId = useId();
  return (
    <div role="radiogroup" className={cn("inline-flex rounded-lg border border-border bg-surface-2 p-0.5", className)}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button key={option.value} type="button" role="radio" aria-checked={active} onClick={() => onValueChange(option.value)}
            className={cn("relative rounded-md font-medium transition-colors", size === "sm" ? "h-7 px-2.5 text-xs" : "h-8 px-3 text-[13px]", active ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
            {active && <motion.span layoutId={layoutId} transition={spring} className="absolute inset-0 rounded-md border border-border bg-surface shadow-xs" />}
            <span className="relative z-10 flex items-center gap-1.5">{option.label}{option.count != null && <span className="num text-subtle-foreground">{option.count}</span>}</span>
          </button>
        );
      })}
    </div>
  );
}
