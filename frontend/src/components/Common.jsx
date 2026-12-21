// Formatting helpers, data loading, and the shared loading/error states.
// Visual building blocks live in components/ui.
import { useEffect, useState } from "react";
import { CircleAlert } from "lucide-react";
import { api } from "../api";
import { cn } from "@/lib/utils";
import { Card, Skeleton } from "@/components/ui";
import brandIcon from "../../../static/brand/litebooks.svg";

export function BrandMark({ size = 32, className }) {
  return <img src={brandIcon} alt="" aria-hidden="true" width={size} height={size} className={cn("block shrink-0", className)} style={{ width: size, height: size }} />;
}

const moneyFormat = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function formatMoney(value) {
  return moneyFormat.format(Number(value || 0));
}

/** Money for a table cell: tabular figures, negatives in red when `signed`. */
export function Money({ value, signed = false, className }) {
  const number = Number(value || 0);
  return <span className={cn("num whitespace-nowrap", signed && number < 0 && "text-danger", className)}>{formatMoney(number)}</span>;
}

export function formatDate(value, options = { month: "short", day: "numeric", year: "numeric" }) {
  if (!value) return "—";
  const normalized = value.length === 10 ? `${value}T12:00:00` : value;
  return new Intl.DateTimeFormat("en-US", options).format(new Date(normalized));
}

export function formatDateTime(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

export function localToday() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

export function plural(count, word, pluralWord = `${word}s`) {
  return `${count} ${count === 1 ? word : pluralWord}`;
}

export function fieldError(errors, key) {
  const value = errors?.[key];
  return Array.isArray(value) ? value.join(" ") : value || "";
}

export function useApiData(url, dependencies = []) {
  const [state, setState] = useState({ loading: true, data: null, error: null });
  const load = async () => {
    if (!url) {
      setState({ loading: false, data: null, error: null });
      return null;
    }
    setState((current) => ({ ...current, loading: true, error: null }));
    try {
      const data = await api(url);
      setState({ loading: false, data, error: null });
      return data;
    } catch (error) {
      setState({ loading: false, data: null, error });
      return null;
    }
  };
  useEffect(() => { load(); }, dependencies);
  return { ...state, reload: load };
}

/** Placeholder rows shaped like a table while data loads. */
export function LoadingState({ rows = 6, className }) {
  return (
    <Card className={cn("overflow-hidden", className)}>
      <div className="h-10 border-b border-border bg-surface-2/50" />
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex items-center gap-4 border-b border-border px-4 py-3 last:border-0">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-4 flex-1" style={{ maxWidth: `${60 - (index % 3) * 12}%` }} />
          <Skeleton className="ml-auto h-4 w-20" />
        </div>
      ))}
    </Card>
  );
}

export function ErrorState({ error, className }) {
  return (
    <div role="alert" className={cn("flex items-start gap-3 rounded-xl border border-danger/30 bg-danger-soft/50 p-4 text-sm", className)}>
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" />
      <div><p className="font-medium text-foreground">Couldn't load this</p><p className="mt-0.5 text-muted-foreground">{error?.message || "Something went wrong. Try again in a moment."}</p></div>
    </div>
  );
}
