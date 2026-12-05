import { useEffect, useId, useState, type FormEvent } from "react";
import { Button } from "../components/Button";
import { Dialog } from "../components/Dialog";
import { errorMessage } from "../useAsync";

export interface NameDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  label: string;
  placeholder?: string;
  initial?: string;
  submitLabel: string;
  /** Saves the name. A rejection is shown in the dialog, which stays open. */
  onSubmit: (name: string) => Promise<void>;
}

const maxLength = 200;

/** Asks for a project or screenplay name, for creating and renaming. */
export function NameDialog({ open, onOpenChange, title, description, label, placeholder, initial = "", submitLabel, onSubmit }: NameDialogProps) {
  const id = useId();
  const [name, setName] = useState(initial);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setName(initial);
      setError(undefined);
    }
  }, [open, initial]);

  const trimmed = name.trim();
  const unchanged = initial !== "" && trimmed === initial.trim();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (trimmed === "") {
      setError(`Enter a ${label.toLowerCase()}.`);
      return;
    }
    if (unchanged) {
      onOpenChange(false);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await onSubmit(trimmed);
      onOpenChange(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !busy && onOpenChange(next)}
      title={title}
      {...(description ? { description } : {})}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button type="submit" variant="primary" busy={busy}>{submitLabel}</Button>
        </>
      }
    >
      <div className="field">
        <label className="field-label" htmlFor={id}>{label}</label>
        <input
          id={id}
          className="input"
          value={name}
          maxLength={maxLength}
          placeholder={placeholder}
          autoFocus
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => {
            setName(e.target.value);
            setError(undefined);
          }}
          onFocus={(e) => e.currentTarget.select()}
        />
        {error && <span id={`${id}-error`} className="field-error" role="alert">{error}</span>}
      </div>
    </Dialog>
  );
}
