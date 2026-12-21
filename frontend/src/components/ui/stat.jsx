import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { NumberTicker, SpotlightCard } from "./effects";

const money = (n) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(n);

/** A headline figure. value is a number; kind "money" formats it as dollars. */
export function StatCard({ label, value, kind = "money", caption, icon: Icon, to, tone, className }) {
  const body = (
    <>
      <div className="flex items-center gap-2 text-[13px] font-medium text-muted-foreground">
        {Icon && <span className={cn("grid size-7 place-items-center rounded-md bg-primary-soft text-primary-soft-foreground", tone === "warning" && "bg-warning-soft text-warning", tone === "danger" && "bg-danger-soft text-danger")}><Icon className="size-4" /></span>}
        <span className="flex-1">{label}</span>
        {to && <ArrowUpRight className="size-4 text-subtle-foreground opacity-0 transition-all duration-200 group-hover/spot:translate-x-0.5 group-hover/spot:-translate-y-0.5 group-hover/spot:opacity-100" />}
      </div>
      <div className="mt-3 text-[26px] leading-none font-semibold tracking-tight text-foreground">
        <NumberTicker value={Number(value) || 0} format={kind === "money" ? money : (n) => Math.round(n).toLocaleString()} />
      </div>
      {caption && <p className="mt-2 text-[13px] text-muted-foreground">{caption}</p>}
    </>
  );
  return to
    ? <SpotlightCard as={Link} to={to} className={cn("block p-4", className)}>{body}</SpotlightCard>
    : <SpotlightCard className={cn("p-4", className)}>{body}</SpotlightCard>;
}
