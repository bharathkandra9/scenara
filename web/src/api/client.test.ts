import { describe, expect, it } from "vitest";
import { ApiClient, ApiError, fromBase64, toBase64, type Transport } from "./client";

const respond = (status: number, body: unknown): Transport => ({
  fetch: async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }),
});

describe("ApiClient", () => {
  it("turns the API's error shape into an ApiError with its code", async () => {
    const client = new ApiClient(respond(404, { error: { code: "not_found", message: "not found", requestId: "r1" } }));
    const error = await client.getProject("x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, code: "not_found", requestId: "r1" });
  });

  it("reports an unreachable backend as a network error", async () => {
    const client = new ApiClient({ fetch: async () => { throw new TypeError("Failed to fetch"); } });
    await expect(client.listProjects()).rejects.toMatchObject({ code: "network_error" });
  });

  it("reports a non-JSON error body without crashing", async () => {
    const client = new ApiClient({ fetch: async () => new Response("<html>", { status: 502 }) });
    await expect(client.listProjects()).rejects.toMatchObject({ status: 502, code: "unexpected_response" });
  });

  it("sends updates as raw bytes", async () => {
    let seen: RequestInit | undefined;
    const client = new ApiClient({
      fetch: async (_path, init) => {
        seen = init;
        return new Response(JSON.stringify({ seq: 7 }), { status: 201 });
      },
    });
    expect(await client.appendUpdate("d", new Uint8Array([1, 2, 3]))).toBe(7);
    expect(new Headers(seen?.headers).get("Content-Type")).toBe("application/octet-stream");
  });
});

describe("ApiClient sharing", () => {
  it("adds a member by email and role", async () => {
    let seen: { path: string; init: RequestInit | undefined } | undefined;
    const client = new ApiClient({
      fetch: async (path, init) => {
        seen = { path, init };
        return new Response(JSON.stringify({ userId: "u", email: "ben@example.com", name: "Ben", role: "editor" }), { status: 200 });
      },
    });
    const member = await client.setMember("p/1", "ben@example.com", "editor");
    expect(member.role).toBe("editor");
    expect(seen?.path).toBe("/api/v1/projects/p%2F1/members");
    expect(seen?.init?.method).toBe("POST");
    expect(JSON.parse(String(seen?.init?.body))).toEqual({ email: "ben@example.com", role: "editor" });
  });
});

describe("base64", () => {
  it("round-trips bytes, including large buffers", () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i % 256);
    expect(fromBase64(toBase64(bytes))).toEqual(bytes);
    expect(toBase64(new Uint8Array([1, 2]))).toBe("AQI=");
  });
});
