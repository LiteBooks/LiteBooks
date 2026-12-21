import { Dialog as D } from "radix-ui";
import { AnimatePresence, motion } from "motion/react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { spring } from "@/lib/motion";
import { Button } from "./button";

/**
 * A modal dialog that springs in. Controlled: pass open and onOpenChange.
 * size: sm | md | lg.
 */
export function Dialog({ open, onOpenChange, title, description, children, footer, size = "md", className }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <AnimatePresence>
        {open && (
          <D.Portal forceMount>
            <D.Overlay asChild forceMount>
              <motion.div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] dark:bg-black/60" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} />
            </D.Overlay>
            <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center overflow-y-auto p-4">
              <D.Content asChild forceMount>
                <motion.div
                  className={cn("pointer-events-auto relative w-full rounded-xl border border-border bg-surface shadow-lg outline-none", { sm: "max-w-sm", md: "max-w-lg", lg: "max-w-2xl" }[size], className)}
                  initial={{ opacity: 0, scale: 0.96, y: 8 }}
                  animate={{ opacity: 1, scale: 1, y: 0, transition: spring }}
                  exit={{ opacity: 0, scale: 0.97, y: 4, transition: { duration: 0.12 } }}
                >
                  <div className="px-5 pt-5 pb-1 pr-12">
                    <D.Title className="text-base font-semibold tracking-tight">{title}</D.Title>
                    {description ? <D.Description className="mt-1 text-sm text-muted-foreground">{description}</D.Description> : <D.Description className="sr-only">{title}</D.Description>}
                  </div>
                  <D.Close asChild><Button variant="ghost" size="icon-sm" className="absolute top-3.5 right-3.5" aria-label="Close"><X /></Button></D.Close>
                  <div className="px-5 py-4">{children}</div>
                  {footer && <div className="flex flex-wrap items-center justify-end gap-2 rounded-b-xl border-t border-border bg-surface-2/60 px-5 py-3">{footer}</div>}
                </motion.div>
              </D.Content>
            </div>
          </D.Portal>
        )}
      </AnimatePresence>
    </D.Root>
  );
}

/** Ask before something that cannot be undone. */
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel = "Confirm", tone = "danger", loading, onConfirm, children }) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      size="sm"
      footer={<>
        <Button onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button variant={tone === "danger" ? "danger" : "primary"} loading={loading} onClick={onConfirm}>{confirmLabel}</Button>
      </>}
    >
      {children}
    </Dialog>
  );
}
