import { AlertDialog as A, Dialog as D } from "radix-ui";
import { CircleExclamationPoint, X } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button, IconButton } from "./Button";

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** Extra classes for the dialog, for one that needs its own size. */
  className?: string;
  /** Wraps body and footer in a form, so Enter submits. */
  onSubmit?: (event: FormEvent) => void;
  /** Keeps the dialog open on a click or pointer stroke outside it. */
  keepOpenOnOutsideClick?: boolean;
}

/** A modal dialog: focus is trapped inside and Escape closes it. */
export function Dialog({ open, onOpenChange, title, description, children, footer, wide, className, onSubmit, keepOpenOnOutsideClick }: DialogProps) {
  const inner = (
    <>
      {children && <div className="dialog-body">{children}</div>}
      {footer && <div className="dialog-footer">{footer}</div>}
    </>
  );
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="dialog-overlay" />
        <D.Content className={["dialog", wide && "dialog-wide", className].filter(Boolean).join(" ")} {...(description ? {} : { "aria-describedby": undefined })}
          {...(keepOpenOnOutsideClick ? { onInteractOutside: (e: Event) => e.preventDefault() } : {})}>
          <div className="dialog-header">
            <div>
              <D.Title className="dialog-title">{title}</D.Title>
              {description && <D.Description className="dialog-description">{description}</D.Description>}
            </div>
            <D.Close asChild>
              <IconButton icon={X} label="Close" size="sm" noTooltip />
            </D.Close>
          </div>
          {onSubmit ? <form onSubmit={onSubmit} noValidate>{inner}</form> : inner}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  /** Runs the action; the dialog stays open, showing progress, until it settles. */
  onConfirm: () => Promise<void>;
}

/** Asks before a destructive action. The safe choice has focus. */
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel, onConfirm }: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const confirm = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    setBusy(true);
    try {
      await onConfirm();
      onOpenChange(false);
    } finally {
      setBusy(false);
    }
  };
  return (
    <A.Root open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <A.Portal>
        <A.Overlay className="dialog-overlay" />
        <A.Content className="dialog">
          <div className="dialog-header" style={{ paddingBottom: "var(--space-5)" }}>
            <span className="dialog-icon danger"><CircleExclamationPoint size={18} aria-hidden /></span>
            <div>
              <A.Title className="dialog-title">{title}</A.Title>
              <A.Description className="dialog-description">{description}</A.Description>
            </div>
          </div>
          <div className="dialog-footer">
            <A.Cancel asChild><Button disabled={busy}>Cancel</Button></A.Cancel>
            <A.Action asChild><Button variant="danger" busy={busy} onClick={confirm}>{confirmLabel}</Button></A.Action>
          </div>
        </A.Content>
      </A.Portal>
    </A.Root>
  );
}
