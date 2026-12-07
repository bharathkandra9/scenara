import type { ApiClient } from "./client";

/**
 * What the app needs from a workspace: the hosted service or the desktop
 * sidecar (both through ApiClient), or the browser's own storage when
 * working without an account (local/browserWorkspace.ts).
 */
export type WorkspaceApi = Pick<
  ApiClient,
  | "me"
  | "listMembers" | "setMember" | "removeMember"
  | "listProjects" | "createProject" | "getProject" | "renameProject" | "deleteProject"
  | "listDocuments" | "createDocument" | "getDocument" | "renameDocument" | "deleteDocument"
  | "getSyncState" | "appendUpdate" | "compact" | "putProjection"
  | "listImages" | "putImage" | "getImage"
  | "importFountain" | "exportFountain" | "importFdx" | "exportFdx" | "statistics"
>;

/** The stateless conversions, which the browser workspace borrows from the server. */
export type Conversions = Pick<ApiClient, "importFountain" | "exportFountain" | "importFdx" | "exportFdx" | "statistics">;
