import { useNavigate } from "react-router-dom";
import { motion } from "motion/react";
import { cn } from "@/lib/utils";
import { EmptyState } from "./page";

/**
 * columns: [{ key, label, align, className, render(row) }]
 * onRowClick(row) or rowHref(row) makes the whole row open the record.
 * Wrap in a Card for the standard look; `bare` drops the frame.
 */
export function DataTable({ columns, rows, getKey = (row) => row.id, rowHref, onRowClick, footer, empty, bare = false, className, dense = false }) {
  const navigate = useNavigate();
  if (!rows?.length) return <div className={cn(!bare && "rounded-xl border border-border bg-surface", className)}>{empty || <EmptyState title="Nothing here yet" />}</div>;
  const clickable = Boolean(rowHref || onRowClick);
  const open = (row, event) => {
    if (event.target.closest("a,button,input,label,[role=menuitem]")) return;
    if (onRowClick) onRowClick(row);
    else if (rowHref) {
      if (event.metaKey || event.ctrlKey) window.open(rowHref(row), "_blank");
      else navigate(rowHref(row));
    }
  };
  return (
    <div className={cn("overflow-x-auto", !bare && "rounded-xl border border-border bg-surface shadow-xs", className)}>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-border">
            {columns.map((column) => (
              <th key={column.key} scope="col" className={cn("h-10 bg-surface-2/50 px-4 text-left text-[13px] font-medium whitespace-nowrap text-muted-foreground first:rounded-tl-xl last:rounded-tr-xl", alignClass(column.align), column.headerClassName)}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <motion.tr
              key={getKey(row)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: 0.25, delay: Math.min(index, 12) * 0.015 } }}
              onClick={clickable ? (event) => open(row, event) : undefined}
              className={cn("border-b border-border last:border-0 transition-colors", clickable && "cursor-pointer hover:bg-accent/60")}
            >
              {columns.map((column) => (
                <td key={column.key} className={cn("px-4 align-middle text-foreground", dense ? "py-2" : "py-2.5", alignClass(column.align), column.className)}>
                  {column.render ? column.render(row) : row[column.key]}
                </td>
              ))}
            </motion.tr>
          ))}
        </tbody>
        {footer && <tfoot className="border-t border-border-strong bg-surface-2/50 font-semibold">{footer}</tfoot>}
      </table>
    </div>
  );
}

function alignClass(align) {
  return align === "right" ? "text-right num" : align === "center" ? "text-center" : "";
}

/** A cell in a table footer, matching body padding. */
export function FooterCell({ align, className, ...props }) {
  return <td className={cn("px-4 py-2.5", alignClass(align), className)} {...props} />;
}
