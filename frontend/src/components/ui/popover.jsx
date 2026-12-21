import { Popover as P, Tooltip as T } from "radix-ui";
import { cn } from "@/lib/utils";

export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;
export const PopoverAnchor = P.Anchor;
export const PopoverClose = P.Close;

export function PopoverContent({ className, align = "start", sideOffset = 6, ...props }) {
  return <P.Portal><P.Content align={align} sideOffset={sideOffset} className={cn("z-50 rounded-lg border border-border bg-surface p-3 shadow-lg outline-none origin-(--radix-popover-content-transform-origin) data-[state=open]:animate-[menu-in_.16s_var(--ease-out-soft)] data-[state=closed]:animate-[menu-out_.1s_ease-in]", className)} {...props} /></P.Portal>;
}

export function TooltipProvider({ children }) {
  return <T.Provider delayDuration={250} skipDelayDuration={100}>{children}</T.Provider>;
}

export function Tooltip({ content, children, side = "top", ...props }) {
  if (!content) return children;
  return (
    <T.Root {...props}>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal><T.Content side={side} sideOffset={6} className="z-50 max-w-xs rounded-md bg-foreground px-2 py-1 text-xs font-medium text-background shadow-md data-[state=delayed-open]:animate-[menu-in_.12s_var(--ease-out-soft)]">{content}</T.Content></T.Portal>
    </T.Root>
  );
}
