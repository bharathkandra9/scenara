import { useState, type FormEvent } from "react";

/** A one-field form for naming a new project or document. */
export function TitleForm({ label, onSubmit }: { label: string; onSubmit: (title: string) => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (title.trim() === "") return;
    setBusy(true);
    try {
      await onSubmit(title.trim());
      setTitle("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="title-form" onSubmit={submit}>
      <input aria-label={label} placeholder={label} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      <button type="submit" disabled={busy || title.trim() === ""}>Create</button>
    </form>
  );
}
