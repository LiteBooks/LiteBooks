import { useEffect } from "react";
import { Link } from "react-router-dom";
import { motion } from "motion/react";
import { ChevronRight, Inbox } from "lucide-react";
import { cn } from "@/lib/utils";
import { easeOut } from "@/lib/motion";

/**
 * The frame of every screen: breadcrumbs, title, short description, actions,
 * then content. `back` is a { label, to } link shown above the title on
 * detail and form pages.
 */
export function Page({ title, description, meta, crumbs, actions, children, width = "default", tabs }) {
  useEffect(() => { if (typeof title === "string") document.title = `${title} · LiteBooks`; }, [title]);
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: easeOut }}
      className={cn("mx-auto w-full", width === "narrow" ? "max-w-3xl" : width === "medium" ? "max-w-5xl" : "max-w-7xl")}
    >
      {crumbs?.length > 0 && <Breadcrumbs items={crumbs} />}
      <header className={cn("flex flex-col gap-4 sm:flex-row sm:items-end", tabs ? "mb-4" : "mb-6")}>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight text-balance text-foreground">{title}</h1>
          {meta && <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">{meta}</div>}
          {description && <p className="mt-1.5 max-w-2xl text-sm text-pretty text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </header>
      {tabs && <div className="mb-6">{tabs}</div>}
      {children}
    </motion.div>
  );
}

export function Breadcrumbs({ items }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-3">
      <ol className="flex min-w-0 items-center gap-1 text-[13px] text-muted-foreground">
        {items.map((item, index) => (
          <li key={`${item.label}-${index}`} className="flex min-w-0 items-center gap-1">
            {index > 0 && <ChevronRight className="size-3.5 shrink-0 text-subtle-foreground" />}
            {item.to && index < items.length - 1
              ? <Link to={item.to} className="truncate transition-colors hover:text-foreground">{item.label}</Link>
              : <span className="truncate text-foreground">{item.label}</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** A titled block within a page. */
export function Section({ title, description, actions, children, className }) {
  return (
    <section className={cn("mt-8 first:mt-0", className)}>
      {(title || actions) && (
        <div className="mb-3 flex items-end gap-3">
          <div className="min-w-0 flex-1">
            {title && <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>}
            {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function EmptyState({ icon: Icon = Inbox, title = "Nothing here yet", description, action, className }) {
  return (
    <div className={cn("flex flex-col items-center px-6 py-12 text-center", className)}>
      <div className="mb-3 grid size-10 place-items-center rounded-full border border-border bg-surface-2 text-muted-foreground shadow-xs"><Icon className="size-[18px]" /></div>
      <p className="text-sm font-medium text-foreground">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** A toolbar above a list: filters on the left, extra controls on the right. */
export function Toolbar({ children, end, className }) {
  return (
    <div className={cn("mb-3 flex flex-col gap-2 sm:flex-row sm:items-center", className)}>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">{children}</div>
      {end && <div className="flex shrink-0 items-center gap-2">{end}</div>}
    </div>
  );
}
