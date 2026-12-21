import { Children, forwardRef, Fragment, isValidElement } from "react";
import { Select as S } from "radix-ui";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

export const controlClass = "w-full rounded-md border border-input bg-surface px-3 text-sm text-foreground shadow-xs transition-[border-color,box-shadow] duration-150 placeholder:text-subtle-foreground hover:border-border-strong focus-visible:border-primary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-primary/20 disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-danger aria-invalid:focus-visible:ring-danger/20";

export const Input = forwardRef(function Input({ className, type = "text", ...props }, ref) {
  return <input ref={ref} type={type} className={cn(controlClass, "h-9 file:mr-3 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground", className)} {...props} />;
});

export const Textarea = forwardRef(function Textarea({ className, rows = 3, ...props }, ref) {
  return <textarea ref={ref} rows={rows} className={cn(controlClass, "min-h-20 py-2 leading-relaxed", className)} {...props} />;
});

// Radix Select won't take "" as an item's value, so "" travels as this instead.
const EMPTY = "__empty__";

/** Reads <option> and <optgroup> children into [{ group, options: [{ value, label, disabled }] }]. */
function readOptions(children) {
  const groups = [];
  const add = (group, option) => {
    let last = groups[groups.length - 1];
    if (!last || last.group !== group) { last = { group, options: [] }; groups.push(last); }
    last.options.push(option);
  };
  const walk = (nodes, group) => Children.forEach(nodes, (node) => {
    if (!isValidElement(node)) return;
    if (node.type === Fragment) walk(node.props.children, group);
    else if (node.type === "optgroup") walk(node.props.children, node.props.label);
    else if (node.type === "option") add(group, { value: String(node.props.value ?? ""), label: node.props.children, disabled: node.props.disabled });
  });
  walk(children, null);
  return groups;
}

/**
 * A menu-style select. Takes <option> (and <optgroup>) children and calls
 * onChange with an event-like { target: { value } }, like a native select.
 * With required, an option whose value is "" is the placeholder, not a choice.
 */
export const Select = forwardRef(function Select({ className, children, value, defaultValue, onChange, required, disabled, name, placeholder, id, ...aria }, ref) {
  const groups = readOptions(children);
  const all = groups.flatMap((group) => group.options);
  const blank = required ? all.find((option) => option.value === "") : null;
  const encode = (raw) => { const text = String(raw ?? ""); return text === "" ? (blank ? undefined : EMPTY) : text; };
  return (
    <S.Root
      value={value === undefined ? undefined : encode(value) ?? ""}
      defaultValue={defaultValue === undefined ? undefined : encode(defaultValue)}
      onValueChange={(next) => onChange?.({ target: { value: next === EMPTY ? "" : next, name } })}
      required={required}
      disabled={disabled}
      name={name}
    >
      <S.Trigger ref={ref} id={id} {...aria} className={cn(controlClass, "group flex h-9 cursor-pointer items-center gap-2 text-left data-[placeholder]:text-subtle-foreground data-[state=open]:border-primary data-[state=open]:ring-3 data-[state=open]:ring-primary/20", className)}>
        <span className="min-w-0 flex-1 truncate"><S.Value placeholder={placeholder ?? blank?.label} /></span>
        <S.Icon asChild><ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-data-[state=open]:rotate-180" /></S.Icon>
      </S.Trigger>
      <S.Portal>
        <S.Content
          position="popper"
          sideOffset={6}
          className="z-50 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) overflow-hidden rounded-lg border border-border bg-surface text-sm shadow-lg origin-(--radix-select-content-transform-origin) data-[state=open]:animate-[menu-in_.16s_var(--ease-out-soft)]"
        >
          <S.Viewport className="max-h-80 p-1">
            {groups.map((group, index) => (
              <S.Group key={group.group ?? `group-${index}`}>
                {index > 0 && <S.Separator className="-mx-1 my-1 h-px bg-border" />}
                {group.group && <S.Label className="px-2 pt-1.5 pb-1 text-xs font-medium text-subtle-foreground">{group.group}</S.Label>}
                {group.options.filter((option) => option !== blank).map((option) => (
                  <S.Item
                    key={option.value}
                    value={option.value === "" ? EMPTY : option.value}
                    disabled={option.disabled}
                    className="flex cursor-pointer select-none items-center gap-2 rounded-md py-1.5 pr-2 pl-2 text-foreground outline-none data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[highlighted]:bg-accent"
                  >
                    <span className="grid size-4 shrink-0 place-items-center"><S.ItemIndicator><Check className="size-4 text-primary" /></S.ItemIndicator></span>
                    <S.ItemText>{option.label}</S.ItemText>
                  </S.Item>
                ))}
              </S.Group>
            ))}
          </S.Viewport>
        </S.Content>
      </S.Portal>
    </S.Root>
  );
});
