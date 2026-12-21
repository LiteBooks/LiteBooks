import { forwardRef } from "react";
import { Checkbox as RCheckbox, Switch as RSwitch } from "radix-ui";
import { cva } from "class-variance-authority";
import { Check, Info, TriangleAlert, CircleAlert, CircleCheck, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export const badgeVariants = cva("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium [&_svg]:size-3", {
  variants: {
    tone: {
      neutral: "bg-accent text-muted-foreground inset-ring inset-ring-border",
      primary: "bg-primary-soft text-primary-soft-foreground",
      success: "bg-success-soft text-success",
      warning: "bg-warning-soft text-warning",
      danger: "bg-danger-soft text-danger",
      info: "bg-info-soft text-info",
    },
  },
  defaultVariants: { tone: "neutral" },
});

export function Badge({ tone, dot, className, children, ...props }) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props}>{dot && <span className="size-1.5 rounded-full bg-current" />}{children}</span>;
}

export const Checkbox = forwardRef(function Checkbox({ className, ...props }, ref) {
  return (
    <RCheckbox.Root ref={ref} className={cn("peer grid size-4 shrink-0 place-items-center rounded-[5px] border border-border-strong bg-surface shadow-xs transition-colors data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50", className)} {...props}>
      <RCheckbox.Indicator><Check className="size-3" strokeWidth={3} /></RCheckbox.Indicator>
    </RCheckbox.Root>
  );
});

/** A checkbox with its label and optional description, the whole row clickable. */
export function CheckboxField({ label, description, checked, onCheckedChange, disabled, className }) {
  return (
    <label className={cn("flex cursor-pointer items-start gap-2.5 text-sm", disabled && "cursor-not-allowed opacity-60", className)}>
      <Checkbox className="mt-0.5" checked={checked} onCheckedChange={(value) => onCheckedChange(value === true)} disabled={disabled} />
      <span><span className="font-medium text-foreground">{label}</span>{description && <span className="mt-0.5 block text-muted-foreground">{description}</span>}</span>
    </label>
  );
}

export const Switch = forwardRef(function Switch({ className, ...props }, ref) {
  return (
    <RSwitch.Root ref={ref} className={cn("relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full bg-border-strong transition-colors data-[state=checked]:bg-primary focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50", className)} {...props}>
      <RSwitch.Thumb className="block size-4 translate-x-0.5 rounded-full bg-white shadow-sm transition-transform duration-200 ease-(--ease-out-soft) data-[state=checked]:translate-x-[18px]" />
    </RSwitch.Root>
  );
});

export function SwitchField({ label, description, checked, onCheckedChange, disabled, className }) {
  return (
    <label className={cn("flex cursor-pointer items-start justify-between gap-4 text-sm", disabled && "cursor-not-allowed opacity-60", className)}>
      <span><span className="font-medium text-foreground">{label}</span>{description && <span className="mt-0.5 block text-muted-foreground">{description}</span>}</span>
      <Switch className="mt-0.5" checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} />
    </label>
  );
}

const calloutIcons = { info: Info, warning: TriangleAlert, danger: CircleAlert, success: CircleCheck };
const calloutTones = {
  info: "border-info/25 bg-info-soft/60 [&>svg]:text-info",
  warning: "border-warning/30 bg-warning-soft/60 [&>svg]:text-warning",
  danger: "border-danger/30 bg-danger-soft/60 [&>svg]:text-danger",
  success: "border-success/30 bg-success-soft/60 [&>svg]:text-success",
};

/** An inline message. tone: info | warning | danger | success. */
export function Callout({ tone = "info", title, children, action, className }) {
  const Icon = calloutIcons[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("flex gap-3 rounded-lg border px-3.5 py-3 text-sm text-foreground", calloutTones[tone], className)}>
      <Icon className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={cn("text-foreground/80", title && "mt-0.5")}>{children}</div>}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }) {
  return <div className={cn("animate-pulse rounded-md bg-accent", className)} />;
}

export function Spinner({ className }) {
  return <Loader2 className={cn("size-4 animate-spin text-muted-foreground", className)} />;
}

export function Separator({ className }) {
  return <div role="separator" className={cn("h-px bg-border", className)} />;
}

/** Compact label/value pairs, for the facts about a record. */
export function DescriptionList({ items, columns = 3, className }) {
  return (
    <dl className={cn("grid gap-x-6 gap-y-4", { 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4" }[columns], className)}>
      {items.filter(Boolean).map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-[13px] text-muted-foreground">{label}</dt>
          <dd className="mt-0.5 truncate text-sm font-medium text-foreground">{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Text the user copies, such as a token or a prompt. Not monospace on purpose. */
export function CodeBlock({ className, children }) {
  return <div className={cn("select-all rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-[13px] leading-relaxed break-words text-foreground", className)}>{children}</div>;
}
