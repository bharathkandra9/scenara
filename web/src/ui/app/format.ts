// Small presentation helpers shared across screens.

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

/**
 * When something happened, as people say it: "just now", "5 minutes ago",
 * "yesterday", then a date. Older than a week shows the date itself.
 */
export function relativeTime(iso: string, now: number = Date.now(), locale?: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const diff = now - then;
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  if (diff < minute) return "just now";
  if (diff < hour) return rtf.format(-Math.floor(diff / minute), "minute");
  if (diff < day) return rtf.format(-Math.floor(diff / hour), "hour");
  if (diff < 7 * day) return rtf.format(-Math.floor(diff / day), "day");
  const sameYear = new Date(then).getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) }).format(then);
}

/** The full date and time, for tooltips next to a relative time. */
export function fullTime(iso: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

/** Up to two initials from a name, or from an email's local part. */
export function initials(name: string): string {
  const words = name.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0]!, words[words.length - 1]!] : words.slice(0, 1);
  const result = letters.map((w) => [...w][0]!.toUpperCase()).join("");
  return result || "?";
}

const palette = ["#4353c9", "#0f7b6c", "#b4532a", "#8a4fbf", "#2b7bb9", "#a63d6b", "#5b7f2e", "#b08400"];

/** A stable colour for an ID, for avatars and project icons. */
export function colorFor(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return palette[Math.abs(h) % palette.length]!;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}
