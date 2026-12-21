import { cn } from "@/lib/utils";

export function initials(name = "") {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0]?.[1] || "")).toUpperCase() || "?";
}

export function Avatar({ name, className }) {
  return <span aria-hidden className={cn("grid size-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-primary to-[oklch(0.62_0.13_190)] text-xs font-semibold text-white ring-2 ring-surface", className)}>{initials(name)}</span>;
}
