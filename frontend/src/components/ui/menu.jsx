import { createContext, useContext } from "react";
import { ContextMenu as C, DropdownMenu as M } from "radix-ui";
import { cn } from "@/lib/utils";

// The same MenuItem, MenuSeparator, etc. work inside a dropdown menu (opened
// from a button) and a context menu (opened by right-clicking), so a table
// row's actions are written once and shown in both.
const Kind = createContext(M);
const usePrimitive = () => useContext(Kind);

export const Menu = M.Root;
export const MenuTrigger = M.Trigger;
export const MenuGroup = M.Group;
export const MenuSub = M.Sub;

const surface = "z-50 min-w-48 overflow-hidden rounded-lg border border-border bg-surface p-1 text-sm shadow-lg data-[state=open]:animate-[menu-in_.16s_var(--ease-out-soft)] data-[state=closed]:animate-[menu-out_.1s_ease-in]";

export function MenuContent({ className, align = "end", sideOffset = 6, ...props }) {
  return <Kind.Provider value={M}><M.Portal><M.Content align={align} sideOffset={sideOffset} className={cn(surface, "origin-(--radix-dropdown-menu-content-transform-origin)", className)} {...props} /></M.Portal></Kind.Provider>;
}

export const ContextMenu = C.Root;
export const ContextMenuTrigger = C.Trigger;

export function ContextMenuContent({ className, ...props }) {
  return <Kind.Provider value={C}><C.Portal><C.Content className={cn(surface, "origin-(--radix-context-menu-content-transform-origin)", className)} {...props} /></C.Portal></Kind.Provider>;
}

const itemClass = "flex cursor-pointer data-[disabled]:cursor-not-allowed select-none items-center gap-2.5 rounded-md px-2 py-1.5 text-foreground outline-none data-[highlighted]:bg-accent data-[disabled]:opacity-50 [&_svg]:size-4 [&_svg]:text-muted-foreground";

export function MenuItem({ className, icon: Icon, children, hint, tone, ...props }) {
  const P = usePrimitive();
  return (
    <P.Item className={cn(itemClass, tone === "danger" && "text-danger [&_svg]:text-danger data-[highlighted]:bg-danger-soft", className)} {...props}>
      {Icon && <Icon />}
      <span className="flex-1">{children}</span>
      {hint && <span className="text-xs text-subtle-foreground">{hint}</span>}
    </P.Item>
  );
}

export function MenuLabel({ className, ...props }) {
  const P = usePrimitive();
  return <P.Label className={cn("px-2 pt-1.5 pb-1 text-xs font-medium text-subtle-foreground", className)} {...props} />;
}

export function MenuSeparator({ className }) {
  const P = usePrimitive();
  return <P.Separator className={cn("-mx-1 my-1 h-px bg-border", className)} />;
}

export function MenuRadioGroup(props) {
  const P = usePrimitive();
  return <P.RadioGroup {...props} />;
}

export function MenuRadioItem({ className, icon: Icon, children, ...props }) {
  const P = usePrimitive();
  return (
    <P.RadioItem className={cn(itemClass, "data-[state=checked]:text-primary", className)} {...props}>
      {Icon && <Icon />}<span className="flex-1">{children}</span>
      <P.ItemIndicator><span className="block size-1.5 rounded-full bg-primary" /></P.ItemIndicator>
    </P.RadioItem>
  );
}
