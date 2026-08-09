import { describe, expect, it } from "vite-plus/test";

import { faviconUrlForOrigin } from "./favicon";

describe("faviconUrlForOrigin", () => {
  it("builds a provider URL for a public origin", () => {
    expect(faviconUrlForOrigin("https://github.com/pingdotgg/t3code")).toBe(
      "https://www.google.com/s2/favicons?domain=github.com&sz=32",
    );
  });

  it("keeps the port in the domain parameter", () => {
    expect(faviconUrlForOrigin("https://example.com:8443/app")).toBe(
      "https://www.google.com/s2/favicons?domain=example.com%3A8443&sz=32",
    );
  });

  it("returns null for a private host, so the host name stays inside the network", () => {
    for (const url of [
      "http://localhost:5173",
      "http://127.0.0.1:3000",
      "http://192.168.1.10:8080",
      "http://10.0.0.5",
      "http://172.16.4.4",
      "http://100.126.17.15:8177",
      "https://box.tailnet.ts.net",
      "http://printer.local",
      "http://air",
    ]) {
      expect(faviconUrlForOrigin(url), url).toBeNull();
    }
  });

  it("returns null for a non-http protocol, an empty input, or invalid text", () => {
    expect(faviconUrlForOrigin("file:///tmp/x.html")).toBeNull();
    expect(faviconUrlForOrigin(null)).toBeNull();
    expect(faviconUrlForOrigin(undefined)).toBeNull();
    expect(faviconUrlForOrigin("")).toBeNull();
    expect(faviconUrlForOrigin("not a url")).toBeNull();
  });

  it("honors a custom size", () => {
    expect(faviconUrlForOrigin("https://t3.chat", 64)).toBe(
      "https://www.google.com/s2/favicons?domain=t3.chat&sz=64",
    );
  });
});
