import { describe, expect, it } from "vitest";
import { domainList, returnTo, signInNotice } from "./signIn";

const google = { provider: "Google", domains: ["studio.example"] };

describe("signInNotice", () => {
  it("says nothing on a plain visit", () => {
    expect(signInNotice(new URLSearchParams(""), google)).toBeNull();
  });

  it("explains each reason a sign-in did not complete", () => {
    for (const code of ["cancelled", "expired", "domain", "unverified", "no_email", "email_taken", "provider", "unavailable", "session"]) {
      const notice = signInNotice(new URLSearchParams({ error: code }), google);
      expect(notice?.title, code).toBeTruthy();
      expect(notice?.body, code).toBeTruthy();
    }
  });

  it("names the allowed Workspace domains when an account is refused", () => {
    const notice = signInNotice(new URLSearchParams({ error: "domain" }), google);
    expect(notice?.body).toContain("@studio.example");
    expect(notice?.body).toContain("Google Workspace");
  });

  it("treats an unknown code as a fault on our side", () => {
    expect(signInNotice(new URLSearchParams({ error: "<script>" }), google)?.title).toMatch(/isn’t working/);
  });

  it("confirms signing out", () => {
    expect(signInNotice(new URLSearchParams({ signedOut: "1" }), google)?.tone).toBe("info");
  });
});

describe("domainList", () => {
  it("joins domains as written", () => {
    expect(domainList([])).toBe("");
    expect(domainList(["a.com"])).toBe("@a.com");
    expect(domainList(["a.com", "b.com", "c.com"])).toBe("@a.com, @b.com or @c.com");
  });
});

describe("returnTo", () => {
  it("keeps a deep link", () => {
    expect(returnTo({ pathname: "/projects/7", search: "?tab=a" })).toBe("/projects/7?tab=a");
  });

  it("uses the sign-in page's returnTo, but only on this site", () => {
    expect(returnTo({ pathname: "/signin", search: "?returnTo=%2Fprojects%2F7" })).toBe("/projects/7");
    expect(returnTo({ pathname: "/signin", search: "?returnTo=https%3A%2F%2Fevil.example" })).toBe("/");
    expect(returnTo({ pathname: "/signin", search: "?returnTo=%2F%2Fevil.example" })).toBe("/");
    expect(returnTo({ pathname: "/signin", search: "" })).toBe("/");
  });
});
