import type { components } from "./schema";

// A typed client for api/openapi.yaml. Types come from the generated
// schema.d.ts (pnpm api:types); this file only adds transport and errors.

export type Schemas = components["schemas"];
export type Project = Schemas["Project"];
export type DocumentMeta = Schemas["Document"];
export type DocumentKind = Schemas["DocumentKind"];
export type SyncState = Schemas["SyncState"];
export type Projection = Schemas["Projection"];
export type Screenplay = Schemas["Screenplay"];
export type Pagination = Schemas["Pagination"];
export type Statistics = Schemas["Statistics"];
export type Role = Schemas["Role"];
export type Member = Schemas["Member"];
export type Me = Schemas["Me"];
export type LiveMessage = Schemas["LiveMessage"];
export type ImageInfo = Schemas["Image"];

/** Sends a request to the backend; platforms add the base URL and auth. */
export interface Transport {
  fetch(path: string, init?: RequestInit): Promise<Response>;
}

/** A failed request, carrying the API's error code (never branch on message). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: Schemas["ErrorCode"] | "network_error" | "unexpected_response",
    message: string,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export class ApiClient {
  constructor(private readonly transport: Transport) {}

  // --- Accounts and sharing -------------------------------------------------

  /** Who is signed in, and what this server offers. Needs no sign-in. */
  me(): Promise<Me> {
    return this.json("GET", "/api/v1/me");
  }

  async listMembers(projectId: string): Promise<Member[]> {
    const path = `/api/v1/projects/${encodeURIComponent(projectId)}/members`;
    return (await this.json<{ members: Member[] }>("GET", path)).members;
  }

  /** Adds a member by email, or changes their role. */
  setMember(projectId: string, email: string, role: Role): Promise<Member> {
    return this.json("POST", `/api/v1/projects/${encodeURIComponent(projectId)}/members`, { email, role });
  }

  async removeMember(projectId: string, userId: string): Promise<void> {
    await this.send("DELETE", `/api/v1/projects/${encodeURIComponent(projectId)}/members/${encodeURIComponent(userId)}`);
  }

  // --- Projects and documents ---------------------------------------------

  async listProjects(): Promise<Project[]> {
    return (await this.json<{ projects: Project[] }>("GET", "/api/v1/projects")).projects;
  }

  createProject(title: string): Promise<Project> {
    return this.json("POST", "/api/v1/projects", { title });
  }

  getProject(id: string): Promise<Project> {
    return this.json("GET", `/api/v1/projects/${encodeURIComponent(id)}`);
  }

  renameProject(id: string, title: string): Promise<Project> {
    return this.json("PATCH", `/api/v1/projects/${encodeURIComponent(id)}`, { title });
  }

  async deleteProject(id: string): Promise<void> {
    await this.send("DELETE", `/api/v1/projects/${encodeURIComponent(id)}`);
  }

  async listDocuments(projectId: string): Promise<DocumentMeta[]> {
    const path = `/api/v1/projects/${encodeURIComponent(projectId)}/documents`;
    return (await this.json<{ documents: DocumentMeta[] }>("GET", path)).documents;
  }

  createDocument(projectId: string, title: string, kind: DocumentKind = "screenplay"): Promise<DocumentMeta> {
    return this.json("POST", `/api/v1/projects/${encodeURIComponent(projectId)}/documents`, { title, kind });
  }

  getDocument(id: string): Promise<DocumentMeta> {
    return this.json("GET", `/api/v1/documents/${encodeURIComponent(id)}`);
  }

  renameDocument(id: string, title: string): Promise<DocumentMeta> {
    return this.json("PATCH", `/api/v1/documents/${encodeURIComponent(id)}`, { title });
  }

  async deleteDocument(id: string): Promise<void> {
    await this.send("DELETE", `/api/v1/documents/${encodeURIComponent(id)}`);
  }

  // --- Images -----------------------------------------------------------------

  async listImages(projectId: string): Promise<ImageInfo[]> {
    return (await this.json<{ images: ImageInfo[] }>("GET", `/api/v1/projects/${encodeURIComponent(projectId)}/images`)).images;
  }

  /** Stores a PNG or JPEG in a project; storing one it already has is harmless. */
  async putImage(projectId: string, image: Blob): Promise<ImageInfo> {
    const response = await this.send("POST", `/api/v1/projects/${encodeURIComponent(projectId)}/images`, {
      body: image,
      contentType: image.type,
    });
    return (await response.json()) as ImageInfo;
  }

  async getImage(projectId: string, hash: string): Promise<Blob> {
    const response = await this.send("GET", `/api/v1/projects/${encodeURIComponent(projectId)}/images/${encodeURIComponent(hash)}`);
    return response.blob();
  }

  // --- Sync -----------------------------------------------------------------

  getSyncState(documentId: string, after = 0): Promise<SyncState> {
    return this.json("GET", `/api/v1/documents/${encodeURIComponent(documentId)}/updates?after=${after}`);
  }

  async appendUpdate(documentId: string, update: Uint8Array): Promise<number> {
    const response = await this.send("POST", `/api/v1/documents/${encodeURIComponent(documentId)}/updates`, {
      body: update as BodyInit,
      contentType: "application/octet-stream",
    });
    return ((await response.json()) as { seq: number }).seq;
  }

  async compact(documentId: string, seqThrough: number, state: Uint8Array): Promise<void> {
    await this.send("PUT", `/api/v1/documents/${encodeURIComponent(documentId)}/snapshot`, {
      body: JSON.stringify({ seqThrough, state: toBase64(state) }),
      contentType: "application/json",
    });
  }

  async putProjection(
    documentId: string,
    projection: { seqThrough: number; stateVector: Uint8Array; formatVersion: number; screenplay: Screenplay },
  ): Promise<void> {
    await this.send("PUT", `/api/v1/documents/${encodeURIComponent(documentId)}/projection`, {
      body: JSON.stringify({ ...projection, stateVector: toBase64(projection.stateVector) }),
      contentType: "application/json",
    });
  }

  // --- Interchange and analysis ---------------------------------------------

  async importFountain(text: string): Promise<Screenplay> {
    return (await this.json<{ screenplay: Screenplay }>("POST", "/api/v1/interchange/fountain/import", { text })).screenplay;
  }

  async exportFountain(screenplay: Screenplay): Promise<string> {
    return (await this.json<{ text: string }>("POST", "/api/v1/interchange/fountain/export", { screenplay })).text;
  }

  async importFdx(text: string): Promise<Screenplay> {
    return (await this.json<{ screenplay: Screenplay }>("POST", "/api/v1/interchange/fdx/import", { text })).screenplay;
  }

  async exportFdx(screenplay: Screenplay): Promise<string> {
    return (await this.json<{ text: string }>("POST", "/api/v1/interchange/fdx/export", { screenplay })).text;
  }

  statistics(screenplay: Screenplay): Promise<Statistics> {
    return this.json("POST", "/api/v1/screenplay/statistics", { screenplay });
  }

  // --- Plumbing ---------------------------------------------------------------

  private async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const init = body === undefined ? {} : { body: JSON.stringify(body), contentType: "application/json" };
    const response = await this.send(method, path, init);
    try {
      return (await response.json()) as T;
    } catch {
      throw new ApiError(response.status, "unexpected_response", "the server sent a response that is not JSON");
    }
  }

  private async send(method: string, path: string, init: { body?: BodyInit; contentType?: string } = {}): Promise<Response> {
    const headers = new Headers();
    if (init.contentType) headers.set("Content-Type", init.contentType);
    let response: Response;
    try {
      response = await this.transport.fetch(path, { method, headers, ...(init.body === undefined ? {} : { body: init.body }) });
    } catch (e) {
      throw new ApiError(0, "network_error", e instanceof Error ? e.message : "the backend cannot be reached");
    }
    if (response.ok) return response;
    throw await errorFrom(response);
  }
}

async function errorFrom(response: Response): Promise<ApiError> {
  try {
    const body = (await response.json()) as Schemas["Error"];
    return new ApiError(response.status, body.error.code, body.error.message, body.error.requestId);
  } catch {
    return new ApiError(response.status, "unexpected_response", `request failed with status ${response.status}`);
  }
}

/** The base64 the Go API expects for []byte fields (standard, padded). */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
