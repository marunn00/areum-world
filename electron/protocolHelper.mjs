import path from "node:path";

export const APP_SCHEME = "app";
export const APP_HOST = "areum";
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

const MIME_MAP = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".webmanifest": "application/manifest+json; charset=utf-8",
};

export function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_MAP[ext] ?? "application/octet-stream";
}

export function resolveSafeDistPath(distDir, requestUrl) {
  if (typeof requestUrl !== "string") return null;
  const prefix = `${APP_ORIGIN}/`;
  if (requestUrl !== APP_ORIGIN && !requestUrl.startsWith(prefix)) {
    return null;
  }
  const rawTail = requestUrl === APP_ORIGIN ? "" : requestUrl.slice(prefix.length).split(/[?#]/)[0];
  if (/(^|\/)(\.\.|%2e%2e|\.%2e|%2e\.)(\/|$)/i.test(rawTail)) {
    return null;
  }

  let parsed;
  try {
    parsed = new URL(requestUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${APP_SCHEME}:` || parsed.host !== APP_HOST) {
    return null;
  }

  let decodedPath;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }

  if (decodedPath.includes("\0") || decodedPath.includes("\\")) {
    return null;
  }

  const segments = decodedPath.split("/").filter(Boolean);
  if (segments.some((seg) => seg === "." || seg === "..")) {
    return null;
  }

  const relPath = segments.length === 0 ? "index.html" : segments.join("/");
  const baseDir = path.resolve(distDir);
  const target = path.resolve(baseDir, relPath);
  const relative = path.relative(baseDir, target);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    return null;
  }
  return target;
}

export function isAllowedExternalUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
