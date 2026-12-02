import { describe, expect, it } from "vitest";
import path from "node:path";
import {
  APP_ORIGIN,
  getMimeType,
  isAllowedExternalUrl,
  resolveSafeDistPath,
} from "../../../electron/protocolHelper.mjs";

describe("electron protocolHelper", () => {
  const distDir = path.resolve("/tmp/areum-dist-fixture");

  it("maps root and relative asset URLs inside distDir", () => {
    expect(resolveSafeDistPath(distDir, `${APP_ORIGIN}/`)).toBe(path.join(distDir, "index.html"));
    expect(resolveSafeDistPath(distDir, `${APP_ORIGIN}/data/catalog.json`)).toBe(
      path.join(distDir, "data", "catalog.json")
    );
  });

  it("blocks path traversal, null bytes, and foreign origins", () => {
    expect(resolveSafeDistPath(distDir, `${APP_ORIGIN}/../../../etc/passwd`)).toBeNull();
    expect(resolveSafeDistPath(distDir, `${APP_ORIGIN}/%2e%2e/secret`)).toBeNull();
    expect(resolveSafeDistPath(distDir, `${APP_ORIGIN}/index.html%00.png`)).toBeNull();
    expect(resolveSafeDistPath(distDir, "https://example.com/index.html")).toBeNull();
    expect(resolveSafeDistPath(distDir, "app://other-host/index.html")).toBeNull();
  });

  it("resolves MIME types and external URL policy", () => {
    expect(getMimeType("app.js")).toContain("application/javascript");
    expect(getMimeType("catalog.json")).toContain("application/json");
    expect(getMimeType("Galmuri11.woff2")).toBe("font/woff2");
    expect(isAllowedExternalUrl("https://www.keco.or.kr/")).toBe(true);
    expect(isAllowedExternalUrl("file:///etc/passwd")).toBe(false);
    expect(isAllowedExternalUrl("javascript:alert(1)")).toBe(false);
  });
});
