import { forwardRef, useMemo, useState } from "react";
import { Command } from "cmdk";
import { Check, ChevronsUpDown, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { controlClass } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

/**
 * A searchable picker for long lists (accounts, contacts).
 * options: [{ value, label, description?, group? }]. value is a string or "".
 */
export const Combobox = forwardRef(function Combobox({ options, value, onChange, placeholder = "Select…", searchPlaceholder = "Search…", emptyText = "No matches", allowClear = false, clearLabel = "None", disabled, className, id, required, ...aria }, ref) {
  const [open, setOpen] = useState(false);
  const selected = options.find((option) => String(option.value) === String(value));
  const groups = useMemo(() => {
    const map = new Map();
    options.forEach((option) => { const key = option.group || ""; if (!map.has(key)) map.set(key, []); map.get(key).push(option); });
    return [...map.entries()];
  }, [options]);
  const choose = (next) => { onChange(next); setOpen(false); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="relative">
      <RequiredProxy value={value} required={required} onFocus={() => setOpen(true)} />
      <PopoverTrigger asChild>
        <button ref={ref} id={id} type="button" role="combobox" aria-expanded={open} disabled={disabled} {...aria} className={cn(controlClass, "flex h-9 items-center gap-2 text-left", className)}>
          <span className={cn("min-w-0 flex-1 truncate", !selected && "text-subtle-foreground")}>{selected ? selected.label : placeholder}</span>
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      </div>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0">
        <Command className="flex max-h-80 flex-col" loop>
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="size-4 text-muted-foreground" />
            <Command.Input placeholder={searchPlaceholder} className="h-10 flex-1 bg-transparent text-sm outline-none placeholder:text-subtle-foreground" />
          </div>
          <Command.List className="overflow-y-auto p-1">
            <Command.Empty className="px-3 py-6 text-center text-sm text-muted-foreground">{emptyText}</Command.Empty>
            {allowClear && <Item onSelect={() => choose("")} active={!value} label={clearLabel} muted />}
            {groups.map(([group, items]) => (
              <Command.Group key={group} heading={group || undefined} className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-subtle-foreground">
                {items.map((option) => <Item key={option.value} value={`${option.label} ${option.description || ""} ${option.value}`} onSelect={() => choose(String(option.value))} active={String(option.value) === String(value)} label={option.label} description={option.description} />)}
              </Command.Group>
            ))}
          </Command.List>
        </Command>
      </PopoverContent>
    </Popover>
  );
});

function Item({ label, description, active, muted, ...props }) {
  return (
    <Command.Item {...props} className="flex cursor-pointer data-[disabled]:cursor-not-allowed items-center gap-2 rounded-md px-2 py-1.5 text-sm outline-none data-[selected=true]:bg-accent">
      <Check className={cn("size-4 shrink-0 text-primary", !active && "invisible")} />
      <span className={cn("min-w-0 flex-1 truncate", muted && "text-muted-foreground")}>{label}</span>
      {description && <span className="shrink-0 text-xs text-subtle-foreground">{description}</span>}
    </Command.Item>
  );
}

/** Lets the browser's own required-field check cover a button-based control. */
function RequiredProxy({ value, required, onFocus }) {
  if (!required) return null;
  return <input tabIndex={-1} aria-hidden="true" required value={value || ""} onChange={() => {}} onFocus={onFocus} className="pointer-events-none absolute bottom-0 left-1/2 h-px w-px opacity-0" />;
}
