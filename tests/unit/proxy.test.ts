import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";
import { proxy } from "@/proxy";

// The site password for a public server, and the language redirect.

const request = (path: string, headers: Record<string, string> = {}) => new NextRequest(new URL(path, "http://fawazeer.test"), { headers });
const withPassword = (password: string) => ({ authorization: `Basic ${Buffer.from(`anyone:${password}`).toString("base64")}` });

afterEach(() => {
  delete process.env.MOLOK_PASSWORD;
});

describe("the site password", () => {
  it("is not asked for when none is set", () => {
    expect(proxy(request("/api/crews"))).toBeUndefined();
    expect(proxy(request("/en/party"))).toBeUndefined();
  });

  it("keeps pages and the API behind it, but not the health check", () => {
    process.env.MOLOK_PASSWORD = "kofta";
    for (const path of ["/", "/en", "/ar/room/ABCD", "/api/crews", "/api/rooms/ABCD/events", "/_next/static/x.js"]) {
      const res = proxy(request(path));
      expect(res?.status, path).toBe(401);
      expect(res?.headers.get("www-authenticate"), path).toMatch(/^Basic /);
    }
    expect(proxy(request("/api/health"))).toBeUndefined();
  });

  it("lets in any user name with the right password, and nothing else", () => {
    process.env.MOLOK_PASSWORD = "kofta";
    expect(proxy(request("/api/crews", withPassword("nope")))?.status).toBe(401);
    expect(proxy(request("/api/crews", withPassword("koft")))?.status).toBe(401);
    expect(proxy(request("/api/crews", { authorization: "Bearer kofta" }))?.status).toBe(401);
    expect(proxy(request("/api/crews", { authorization: "Basic !!!" }))?.status).toBe(401);
    expect(proxy(request("/api/crews", withPassword("kofta")))).toBeUndefined();
    // Past the password, a link without a language still goes to one.
    expect(proxy(request("/room/ABCD", { ...withPassword("kofta"), "accept-language": "en-US" }))?.headers.get("location")).toBe("http://fawazeer.test/en/room/ABCD");
  });

  it("works with an Arabic password", () => {
    process.env.MOLOK_PASSWORD = "كفتة";
    expect(proxy(request("/api/crews", withPassword("كفتة")))).toBeUndefined();
    expect(proxy(request("/api/crews", withPassword("كفته")))?.status).toBe(401);
  });
});
