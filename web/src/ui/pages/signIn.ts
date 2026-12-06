import type { components } from "../../api/schema";

// What the sign-in page shows, worked out from its URL. The server sends a
// sign-in that did not complete to /signin?error=<code>&returnTo=<path>
// (api/openapi.yaml, Me.accounts); the web app adds two of its own:
// error=session when a session ends while in use, and signedOut=1.

export type SignInInfo = components["schemas"]["SignIn"];

export const signInPath = "/signin";

export interface Notice {
  tone: "info" | "warning" | "danger";
  title: string;
  body: string;
}

/** Lists domains as people write them: "@a.com", "@a.com or @b.com". */
export function domainList(domains: readonly string[]): string {
  const at = domains.map((d) => `@${d}`);
  return at.length <= 1 ? (at[0] ?? "") : `${at.slice(0, -1).join(", ")} or ${at.at(-1)}`;
}

export function providerName(info: SignInInfo | undefined): string {
  return info?.provider || "your organisation";
}

/** The message for the page's URL, or null when there is nothing to report. */
export function signInNotice(params: URLSearchParams, info: SignInInfo | undefined): Notice | null {
  if (params.get("signedOut") === "1") {
    return { tone: "info", title: "You’ve signed out", body: "Sign in again whenever you’re ready." };
  }
  const provider = providerName(info);
  const domains = info?.domains ?? [];
  switch (params.get("error")) {
    case null:
      return null;
    case "session":
      return { tone: "info", title: "Your session has ended", body: "Sign in again to pick up where you left off." };
    case "cancelled":
      return { tone: "warning", title: "Sign-in was cancelled", body: `${capitalise(provider)} did not complete the sign-in. You can try again.` };
    case "expired":
      return {
        tone: "warning",
        title: "That sign-in expired",
        body: "A sign-in has to be finished within a few minutes, in the browser it was started in. Please try again.",
      };
    case "domain":
      return {
        tone: "danger",
        title: "This account can’t be used here",
        body: domains.length > 0
          ? `Only ${domainList(domains)} accounts${info?.provider === "Google" ? " managed by your organisation’s Google Workspace" : ""} can sign in. Choose your work account and try again.`
          : "Choose your work account and try again.",
      };
    case "unverified":
      return { tone: "danger", title: "Email address not verified", body: `${capitalise(provider)} has not verified this account’s email address. Verify it there, then sign in again.` };
    case "no_email":
      return { tone: "danger", title: "No email address on this account", body: `SCENARA identifies people by email, and ${provider} did not share one. Try another account.` };
    case "email_taken":
      return {
        tone: "danger",
        title: "This email belongs to another account",
        body: "Another SCENARA account already uses this email address. Ask your administrator to resolve it.",
      };
    case "provider":
      return { tone: "danger", title: "Couldn’t complete the sign-in", body: `${capitalise(provider)} returned an answer SCENARA could not use. Please try again; if it keeps happening, tell your administrator.` };
    default:
      return { tone: "danger", title: "Signing in isn’t working right now", body: "This is a problem on our side. Please try again in a few minutes." };
  }
}

/**
 * Where to go once signed in. On the sign-in page itself it is the page's
 * returnTo; anywhere else it is that page, so a deep link survives signing in.
 * Only paths on this site are accepted, as the server also checks.
 */
export function returnTo(loc: { pathname: string; search: string }): string {
  if (loc.pathname !== signInPath) return loc.pathname + loc.search;
  const target = new URLSearchParams(loc.search).get("returnTo") ?? "/";
  return target.startsWith("/") && !target.startsWith("//") && !target.includes("\\") ? target : "/";
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
