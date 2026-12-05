import { colorFor, initials } from "../app/format";

/** Initials on a colour picked from the person's ID, so it stays the same everywhere. */
export function Avatar({ id, name, size = "md" }: { id: string; name: string; size?: "md" | "lg" }) {
  return (
    <span className={size === "lg" ? "avatar avatar-lg" : "avatar"} style={{ background: colorFor(id) }} aria-hidden>
      {initials(name)}
    </span>
  );
}
