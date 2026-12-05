import { describe, expect, it } from "vitest";
import type { Project } from "../../api/client";
import { visibleProjects } from "./ProjectsPage";

const project = (id: string, title: string, updatedAt: string, role?: Project["role"]): Project =>
  ({ id, title, createdAt: updatedAt, updatedAt, ...(role ? { role } : {}) }) as Project;

const all = [
  project("1", "Draft 10", "2026-01-03T00:00:00Z", "owner"),
  project("2", "draft 9", "2026-01-01T00:00:00Z", "editor"),
  project("3", "Alpha", "2026-01-02T00:00:00Z", "viewer"),
];

describe("visibleProjects", () => {
  it("sorts by last edited, or by name with numbers in order", () => {
    expect(visibleProjects(all, "", "all", "recent").map((p) => p.id)).toEqual(["1", "3", "2"]);
    expect(visibleProjects(all, "", "all", "name").map((p) => p.id)).toEqual(["3", "2", "1"]);
  });

  it("filters by title, ignoring case", () => {
    expect(visibleProjects(all, " DRAFT ", "all", "name").map((p) => p.id)).toEqual(["2", "1"]);
  });

  it("separates owned and shared projects, treating no role as owned", () => {
    expect(visibleProjects(all, "", "mine", "name").map((p) => p.id)).toEqual(["1"]);
    expect(visibleProjects(all, "", "shared", "name").map((p) => p.id)).toEqual(["3", "2"]);
    expect(visibleProjects([project("4", "Local", "2026-01-01T00:00:00Z")], "", "mine", "name")).toHaveLength(1);
  });
});
