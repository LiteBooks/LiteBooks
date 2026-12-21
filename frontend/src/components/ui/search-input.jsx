import { forwardRef } from "react";
import { Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { controlClass } from "./input";

export const SearchInput = forwardRef(function SearchInput({ value, onChange, placeholder = "Search", className, ...props }, ref) {
  return (
    <div className={cn("relative w-full sm:w-72", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle-foreground" />
      <input ref={ref} type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} className={cn(controlClass, "h-9 pl-9 pr-8 [&::-webkit-search-cancel-button]:hidden")} {...props} />
      {value && <button type="button" aria-label="Clear search" onClick={() => onChange("")} className="absolute top-1/2 right-2 grid size-5 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"><X className="size-3.5" /></button>}
    </div>
  );
});
