import type { CSSProperties } from "react";

/**
 * A bound script seen from the front: a card-stock cover in a colour, two
 * brass brads by the spine and a typed label. Project cards use it, and so
 * does the first-run screen.
 */
export function ScriptCover({ title, color, heading = "h2", className }: { title: string; color: string; heading?: "h2" | "span"; className?: string }) {
  const Label = heading;
  return (
    <div className={["card-cover", className].filter(Boolean).join(" ")} style={{ "--cover": color } as CSSProperties}>
      <span className="card-brad" aria-hidden />
      <span className="card-brad" aria-hidden />
      <Label className="card-title">{title}</Label>
    </div>
  );
}

/** A blank first page with "FADE IN:" typed and the cursor waiting. */
export function FirstPage() {
  return (
    <div className="first-page" aria-hidden>
      <span>FADE IN:</span>
      <span className="first-page-caret" />
    </div>
  );
}
