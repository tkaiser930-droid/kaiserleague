"use strict";

const http = require("node:http");
const https = require("node:https");
const fs = require("node:fs");
const path = require("node:path");
const { URL } = require("node:url");

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 10000);
const HOST = process.env.HOST || "0.0.0.0";
const BUILD_ID = "kf-main-site-separate-code-shared-LeagueSave-20261209a";

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".webp": "image/webp", ".txt": "text/plain; charset=utf-8", ".ico": "image/x-icon"
};

function normalizedHttpUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (parsed.username || parsed.password) return "";
    parsed.hash = "";
    return parsed.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

function send(res, status, body, contentType = "application/json; charset=utf-8", headers = {}) {
  res.writeHead(status, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers
  });
  res.end(contentType.startsWith("application/json") ? JSON.stringify(body) : body);
}

function commissionerSiteUrl() {
  return normalizedHttpUrl(process.env.KF_COMMISSIONER_SITE_URL);
}

function proxyApi(req, res, requestUrl, apiBase) {
  if (!apiBase) {
    return send(res, 503, {
      error: "The shared league API is not connected. Set KF_COMMISSIONER_SITE_URL to the separately deployed Commissioner service."
    });
  }

  let target;
  try {
    target = new URL(`${requestUrl.pathname}${requestUrl.search}`, `${apiBase}/`);
  } catch {
    return send(res, 500, { error: "The configured Commissioner service URL is invalid." });
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return send(res, 500, { error: "The configured Commissioner service URL must use HTTP or HTTPS." });
  }

  const transport = target.protocol === "https:" ? https : http;
  const headers = { ...req.headers };
  for (const name of ["host", "connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade"]) delete headers[name];
  headers.host = target.host;
  const forwardedProto = String(req.headers["x-forwarded-proto"] || (req.socket.encrypted ? "https" : "http"))
    .split(",")[0].trim().toLowerCase();
  headers["x-forwarded-proto"] = forwardedProto === "https" ? "https" : "http";
  headers["x-forwarded-host"] = req.headers.host || "";

  const upstreamRequest = transport.request({
    protocol: target.protocol,
    hostname: target.hostname,
    port: target.port || (target.protocol === "https:" ? 443 : 80),
    method: req.method,
    path: `${target.pathname}${target.search}`,
    headers,
    timeout: 120000
  }, upstreamResponse => {
    const responseHeaders = { ...upstreamResponse.headers };
    delete responseHeaders.connection;
    delete responseHeaders["keep-alive"];
    res.writeHead(upstreamResponse.statusCode || 502, responseHeaders);
    upstreamResponse.pipe(res);
  });

  upstreamRequest.on("timeout", () => upstreamRequest.destroy(new Error("The Commissioner league API request timed out.")));
  upstreamRequest.on("error", error => {
    if (res.headersSent) return res.destroy(error);
    send(res, 502, { error: `Could not reach the Commissioner league API: ${error.message || "upstream connection failed"}` });
  });
  req.pipe(upstreamRequest);
}

function createMainSiteServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, `http://${req.headers.host || "127.0.0.1"}`);
    const commissionerUrl = commissionerSiteUrl();

    if (["/commissioner", "/commissioner/", "/commissioner.html"].includes(url.pathname) && req.method === "GET") {
      if (!commissionerUrl) {
        return send(res, 503,
          "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>Commissioner Portal Setup</title><body style=\"font:16px system-ui;max-width:680px;margin:10vh auto;padding:24px\"><h1>Commissioner Portal is not connected yet</h1><p>Set <code>KF_COMMISSIONER_SITE_URL</code> in the main website service environment to the URL of the separately deployed Commissioner website, then redeploy.</p><p><a href=\"/\">Return to the main website</a></p></body></html>",
          "text/html; charset=utf-8");
      }
      res.writeHead(302, { Location: `${commissionerUrl}/${url.search}`, "Cache-Control": "no-store" });
      res.end();
      return;
    }

    if (url.pathname === "/healthz" && req.method === "GET") {
      return send(res, 200, {
        ok: true,
        service: "kaiser-family-fantasy-smx-main-site",
        build: BUILD_ID,
        commissionerApiConfigured: !!commissionerUrl,
        timestamp: new Date().toISOString()
      });
    }

    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return proxyApi(req, res, url, commissionerUrl);
    }

    let pathname;
    try { pathname = decodeURIComponent(url.pathname); }
    catch { return send(res, 400, "Bad URL", "text/plain; charset=utf-8"); }
    if (pathname === "/") pathname = "/index.html";

    const pathParts = pathname.split("/").filter(Boolean);
    if (pathParts.some(part => part === "data" || part === "tests" || part === ".git" || part === "node_modules" || part === ".env" || part.startsWith(".env."))) {
      return send(res, 404, "Not found", "text/plain; charset=utf-8");
    }

    const file = path.resolve(ROOT, `.${pathname}`);
    if (!file.startsWith(ROOT + path.sep)) return send(res, 403, "Forbidden", "text/plain; charset=utf-8");
    fs.promises.stat(file).then(stat => {
      if (!stat.isFile()) return send(res, 404, "Not found", "text/plain; charset=utf-8");
      return fs.promises.readFile(file).then(buffer => {
        const extension = path.extname(file).toLowerCase();
        res.writeHead(200, {
          "Content-Type": MIME[extension] || "application/octet-stream",
          "Cache-Control": extension === ".html" ? "no-cache" : "public, max-age=300",
          "X-Content-Type-Options": "nosniff"
        });
        res.end(buffer);
      });
    }).catch(() => send(res, 404, "Not found", "text/plain; charset=utf-8"));
  });
}

if (require.main === module) {
  const server = createMainSiteServer();
  server.on("error", error => {
    console.error("Main website service error:", error);
    process.exitCode = 1;
  });
  server.listen(PORT, HOST, () => {
    console.log(`Kaiser Family Fantasy SMX main website listening on ${HOST}:${PORT}/`);
    console.log(`Commissioner API: ${commissionerSiteUrl() || "NOT CONFIGURED"}`);
  });
}

module.exports = { createMainSiteServer, normalizedHttpUrl };
