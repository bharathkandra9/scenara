import { describe, expect, it } from "vitest";
import { colorFor, initials, plural, relativeTime } from "./format";

describe("relativeTime", () => {
  const now = Date.parse("2026-12-06T12:00:00Z");
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it("says recent times the way people do", () => {
    expect(relativeTime(ago(20_000), now, "en")).toBe("just now");
    expect(relativeTime(ago(5 * 60_000), now, "en")).toBe("5 minutes ago");
    expect(relativeTime(ago(3 * 3_600_000), now, "en")).toBe("3 hours ago");
    expect(relativeTime(ago(26 * 3_600_000), now, "en")).toBe("yesterday");
  });

  it("shows a date after a week, with the year only when it differs", () => {
    expect(relativeTime("2026-11-02T12:00:00Z", now, "en")).toBe("Nov 2");
    expect(relativeTime("2025-03-04T12:00:00Z", now, "en")).toBe("Mar 4, 2025");
  });

  it("returns nothing for an unreadable time", () => {
    expect(relativeTime("not a date", now, "en")).toBe("");
  });
});

describe("initials", () => {
  it("takes the first and last words, or an email's name", () => {
    expect(initials("Ana Lucía Ortega")).toBe("AO");
    expect(initials("ben")).toBe("B");
    expect(initials("ben.smith@example.com")).toBe("BS");
    expect(initials("  ")).toBe("?");
  });
});

describe("colorFor", () => {
  it("is stable for an ID", () => {
    expect(colorFor("project-1")).toBe(colorFor("project-1"));
    expect(colorFor("project-1")).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("plural", () => {
  it("picks the word form", () => {
    expect(plural(1, "page")).toBe("1 page");
    expect(plural(2, "page")).toBe("2 pages");
  });
});
