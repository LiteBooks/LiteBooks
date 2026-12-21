import { cloneElement, isValidElement, useId } from "react";
import { cn } from "@/lib/utils";

export function Label({ className, ...props }) {
  return <label className={cn("text-sm font-medium text-foreground", className)} {...props} />;
}

/**
 * Label, control, and help or error text, wired together for screen readers.
 * Pass the control as the only child; it receives id and aria attributes.
 */
export function Field({ label, hint, error, required, className, children, optional }) {
  const id = useId();
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  const control = isValidElement(children)
    ? cloneElement(children, { id: children.props.id || id, "aria-invalid": error ? true : undefined, "aria-describedby": describedBy, required: children.props.required ?? required })
    : children;
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      {label && (
        <Label htmlFor={children?.props?.id || id}>
          {label}
          {optional && <span className="ml-1 font-normal text-subtle-foreground">(optional)</span>}
        </Label>
      )}
      {control}
      {error ? <p id={`${id}-error`} className="text-[13px] text-danger">{error}</p>
        : hint ? <p id={`${id}-hint`} className="text-[13px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
