import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "motion/react";
import { ExternalLink, MoreHorizontal, SquareArrowOutUpRight, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "./menu";
import { Checkbox } from "./misc";
import { EmptyState } from "./page";

/**
 * columns: [{ key, label, align, className, render(row) }]
 * onRowClick(row) or rowHref(row) makes the whole row open the record.
 * rowActions(row) returns MenuItems: they appear in a "…" menu at the end of
 *   the row (unless actionsColumn is false) and when the row is right-clicked.
 * batchActions(selectedRows, clearSelection) returns buttons for the bar shown
 *   while rows are selected. A table with row or batch actions gets a checkbox
 *   column; set selectable to false to leave it out.
 * Wrap in a Card for the standard look; `bare` drops the frame.
 */
export function DataTable({
  columns, rows, getKey = (row) => row.id, rowHref, onRowClick, footer, empty, bare = false, className, dense = false,
  rowActions, actionsColumn = true, batchActions, selectable, rowLabel,
}) {
  const navigate = useNavigate();
  const canSelect = selectable ?? Boolean(rowActions || batchActions);
  const [selected, setSelected] = useState(() => new Set());
  const lastToggled = useRef(null);

  // Drop selections for rows that are no longer shown (filtered out, deleted).
  const keys = useMemo(() => (rows || []).map((row) => String(getKey(row))), [rows]);
  useEffect(() => {
    setSelected((current) => {
      const next = new Set([...current].filter((key) => keys.includes(key)));
      return next.size === current.size ? current : next;
    });
  }, [keys]);

  const clear = () => setSelected(new Set());
  useEffect(() => {
    if (!selected.size) return undefined;
    const onKey = (event) => { if (event.key === "Escape" && !document.querySelector("[role=dialog],[role=menu]")) clear(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected.size]);

  if (!rows?.length) return <div className={cn(!bare && "rounded-xl border border-border bg-surface", className)}>{empty || <EmptyState title="Nothing here yet" />}</div>;

  const clickable = Boolean(rowHref || onRowClick);
  const anySelected = selected.size > 0;
  const allSelected = selected.size === rows.length;
  const selectedRows = rows.filter((row) => selected.has(String(getKey(row))));

  const toggle = (index, extend) => {
    const key = keys[index];
    const on = !selected.has(key);
    const next = new Set(selected);
    // Shift-click selects (or clears) the run from the last row toggled.
    const from = extend && lastToggled.current !== null ? Math.min(lastToggled.current, index) : index;
    const to = extend && lastToggled.current !== null ? Math.max(lastToggled.current, index) : index;
    for (let i = from; i <= to; i += 1) { if (on) next.add(keys[i]); else next.delete(keys[i]); }
    lastToggled.current = index;
    setSelected(next);
  };
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(keys));

  const openRow = (row, newTab) => {
    if (onRowClick) onRowClick(row);
    else if (rowHref) {
      if (newTab) window.open(rowHref(row), "_blank");
      else navigate(rowHref(row));
    }
  };
  const open = (row, event) => {
    if (event.target.closest("a,button,input,label,[role=menuitem],[role=checkbox]")) return;
    openRow(row, event.metaKey || event.ctrlKey);
  };

  // Hidden until the row is hovered or focused, or anything is selected.
  // Always visible on touch screens, which can't hover.
  const reveal = cn("transition-opacity", !anySelected && "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100");
  const label = (row) => (rowLabel ? rowLabel(row) : "row");

  return (
    <>
      <div className={cn("overflow-x-auto", !bare && "rounded-xl border border-border bg-surface shadow-xs", className)}>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="group/row border-b border-border">
              {canSelect && (
                <th scope="col" className="h-10 w-10 bg-surface-2/50 pr-0 pl-4 first:rounded-tl-xl">
                  <Checkbox
                    aria-label="Select all rows"
                    className={reveal}
                    checked={allSelected ? true : anySelected ? "indeterminate" : false}
                    onCheckedChange={toggleAll}
                  />
                </th>
              )}
              {columns.map((column) => (
                <th key={column.key} scope="col" className={cn("h-10 bg-surface-2/50 px-4 text-left text-[13px] font-medium whitespace-nowrap text-muted-foreground first:rounded-tl-xl last:rounded-tr-xl", alignClass(column.align), column.headerClassName)}>
                  {column.label}
                </th>
              ))}
              {rowActions && actionsColumn && <th scope="col" className="h-10 w-12 bg-surface-2/50 last:rounded-tr-xl"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const key = keys[index];
              const isSelected = selected.has(key);
              const actions = rowActions ? rowActions(row) : null;
              const hasActions = hasItems(actions);
              const menuItems = (clickable || hasActions) && (
                <>
                  {clickable && <MenuItem icon={SquareArrowOutUpRight} onSelect={() => openRow(row, false)}>Open</MenuItem>}
                  {rowHref && !onRowClick && <MenuItem icon={ExternalLink} onSelect={() => openRow(row, true)}>Open in new tab</MenuItem>}
                  {clickable && hasActions && <MenuSeparator />}
                  {hasActions && actions}
                </>
              );
              const tr = (
                <motion.tr
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: { duration: 0.25, delay: Math.min(index, 12) * 0.015 } }}
                  onClick={clickable ? (event) => open(row, event) : undefined}
                  aria-selected={canSelect ? isSelected : undefined}
                  className={cn(
                    "group/row border-b border-border last:border-0 transition-colors data-[state=open]:bg-accent/60",
                    clickable && "cursor-pointer hover:bg-accent/60",
                    isSelected && "bg-primary-soft/50 hover:bg-primary-soft/70",
                  )}
                >
                  {canSelect && (
                    <td
                      className={cn("w-10 pr-0 pl-4 align-middle", dense ? "py-2" : "py-2.5")}
                      onClick={(event) => { if (event.target === event.currentTarget) toggle(index, event.shiftKey); }}
                    >
                      <Checkbox
                        aria-label={`Select ${label(row)}`}
                        className={cn(reveal, isSelected && "opacity-100")}
                        checked={isSelected}
                        onClick={(event) => { event.preventDefault(); toggle(index, event.shiftKey); }}
                      />
                    </td>
                  )}
                  {columns.map((column) => (
                    <td key={column.key} className={cn("px-4 align-middle text-foreground", dense ? "py-2" : "py-2.5", alignClass(column.align), column.className)}>
                      {column.render ? column.render(row) : row[column.key]}
                    </td>
                  ))}
                  {rowActions && actionsColumn && (
                    <td className={cn("w-12 pr-3 text-right align-middle", dense ? "py-2" : "py-2.5")}>
                      {hasActions && (
                        <Menu>
                          <MenuTrigger asChild><Button variant="ghost" size="icon-sm" aria-label={`Actions for ${label(row)}`}><MoreHorizontal /></Button></MenuTrigger>
                          <MenuContent>{actions}</MenuContent>
                        </Menu>
                      )}
                    </td>
                  )}
                </motion.tr>
              );
              if (!menuItems) return <Fragment key={key}>{tr}</Fragment>;
              return (
                <ContextMenu key={key}>
                  <ContextMenuTrigger asChild>{tr}</ContextMenuTrigger>
                  <ContextMenuContent>{menuItems}</ContextMenuContent>
                </ContextMenu>
              );
            })}
          </tbody>
          {footer && <tfoot className="border-t border-border-strong bg-surface-2/50 font-semibold">{footer}</tfoot>}
        </table>
      </div>
      {canSelect && <SelectionBar count={selected.size} onClear={clear}>{batchActions?.(selectedRows, clear)}</SelectionBar>}
    </>
  );
}

/** Floats at the bottom of the screen while rows are selected. */
function SelectionBar({ count, onClear, children }) {
  return (
    <AnimatePresence>
      {count > 0 && (
        <motion.div
          role="toolbar"
          aria-label="Selected rows"
          initial={{ opacity: 0, y: 16, x: "-50%" }}
          animate={{ opacity: 1, y: 0, x: "-50%" }}
          exit={{ opacity: 0, y: 16, x: "-50%" }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="fixed bottom-5 left-1/2 z-40 flex max-w-[calc(100vw-2rem)] items-center gap-1 rounded-xl border border-border bg-surface p-1.5 pl-3.5 shadow-lg"
        >
          <span className="mr-2 text-sm font-medium whitespace-nowrap">{count} selected</span>
          <div className="flex items-center gap-1 overflow-x-auto">{children}</div>
          <span className="mx-1 h-5 w-px bg-border" />
          <Button variant="ghost" size="icon-sm" aria-label="Clear selection" onClick={onClear}><X /></Button>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** True when a rowActions result renders at least one item. */
function hasItems(node) {
  if (node === null || node === undefined || node === false || node === "") return false;
  if (Array.isArray(node)) return node.some(hasItems);
  if (node.type === Fragment) return hasItems(node.props.children);
  return true;
}

function alignClass(align) {
  return align === "right" ? "text-right num" : align === "center" ? "text-center" : "";
}

/** A cell in a table footer, matching body padding. */
export function FooterCell({ align, className, ...props }) {
  return <td className={cn("px-4 py-2.5", alignClass(align), className)} {...props} />;
}
