import { forwardRef, useState } from "react";
import { DayPicker } from "react-day-picker";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { controlClass } from "./input";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

function parse(value) {
  if (!value) return undefined;
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function format(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const display = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

/** A date field. value and onChange use "YYYY-MM-DD" strings ("" when empty). */
export const DatePicker = forwardRef(function DatePicker({ value, onChange, placeholder = "Pick a date", clearable = false, disabled, className, id, required, disableFuture = false, ...aria }, ref) {
  const [open, setOpen] = useState(false);
  const selected = parse(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <div className="relative">
        <PopoverTrigger asChild>
          <button ref={ref} id={id} type="button" disabled={disabled} {...aria} className={cn(controlClass, "flex h-9 items-center gap-2 text-left", !selected && "text-subtle-foreground", clearable && selected && "pr-8", className)}>
            <CalendarDays className="size-4 shrink-0 text-muted-foreground" />
            <span className="num truncate">{selected ? display.format(selected) : placeholder}</span>
          </button>
        </PopoverTrigger>
        <RequiredProxy value={value} required={required} onFocus={() => setOpen(true)} />
        {clearable && selected && <button type="button" aria-label="Clear date" onClick={() => onChange("")} className="absolute top-1/2 right-2 grid size-5 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"><X className="size-3.5" /></button>}
      </div>
      <PopoverContent className="w-auto p-2">
        <DayPicker
          mode="single"
          selected={selected}
          defaultMonth={selected}
          onSelect={(date) => { if (date) { onChange(format(date)); setOpen(false); } }}
          captionLayout="dropdown"
          startMonth={new Date(2000, 0)}
          endMonth={new Date(new Date().getFullYear() + 5, 11)}
          showOutsideDays
          disabled={disableFuture ? { after: new Date() } : undefined}
          components={{ Chevron: ({ orientation }) => orientation === "left" ? <ChevronLeft className="size-4" /> : orientation === "right" ? <ChevronRight className="size-4" /> : <ChevronDownSmall /> }}
          classNames={{
            root: "text-sm",
            months: "relative",
            month_caption: "flex h-8 items-center px-1 font-medium",
            caption_label: "flex h-7 items-center rounded-md px-1.5 text-sm font-medium",
            dropdowns: "flex items-center gap-1",
            dropdown_root: "relative rounded-md hover:bg-accent focus-within:ring-2 focus-within:ring-ring",
            dropdown: "absolute inset-0 cursor-pointer opacity-0",
            months_dropdown: "",
            years_dropdown: "",
            nav: "absolute top-0 right-0 z-10 flex gap-1",
            button_previous: "grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground",
            button_next: "grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground",
            month_grid: "mt-1 border-collapse",
            weekdays: "",
            weekday: "size-9 text-xs font-normal text-subtle-foreground",
            week: "",
            day: "p-0 text-center",
            day_button: "num size-9 rounded-md text-[13px] transition-colors hover:bg-accent",
            selected: "[&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:hover:bg-primary-hover",
            today: "[&>button]:font-semibold [&>button]:text-primary",
            outside: "text-subtle-foreground/60",
            disabled: "opacity-40",
          }}
        />
      </PopoverContent>
    </Popover>
  );
});

function ChevronDownSmall() {
  return <svg viewBox="0 0 16 16" className="ml-0.5 inline size-3.5 text-muted-foreground" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="m4 6 4 4 4-4" /></svg>;
}

/** Lets the browser's own required-field check cover a button-based control. */
function RequiredProxy({ value, required, onFocus }) {
  if (!required) return null;
  return <input tabIndex={-1} aria-hidden="true" required value={value || ""} onChange={() => {}} onFocus={onFocus} className="pointer-events-none absolute bottom-0 left-1/2 h-px w-px opacity-0" />;
}
