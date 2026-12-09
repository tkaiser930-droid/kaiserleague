"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");

for (const page of ["index.html", "teams.html", "athletes.html", "teams-manufacturers.html", "trades.html", "draft.html", "schedule.html"]) {
  assert.ok(fs.existsSync(path.join(root, page)), `Public-facing page is missing: ${page}`);
  const html = fs.readFileSync(path.join(root, page), "utf8");
  assert.match(html, /href="\/commissioner\/">Commissioner Portal/, `Public nav must link to the separate Commissioner site: ${page}`);
  assert.match(html, /bootstrap\.js/, `Shared live data/API bootstrap must remain loaded: ${page}`);
}

assert.ok(!fs.existsSync(path.join(root, "commissioner.html")), "The Commissioner dashboard must not be part of the main site's served pages");
assert.match(fs.readFileSync(path.join(root, "data.html"), "utf8"), /\/commissioner\/\?tab=data/, "Legacy Data & Backup shortcut must open the separate portal");
const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
assert.match(server, /KF_COMMISSIONER_SITE_URL/, "Main site must route users to the external Commissioner website");
assert.match(server, /proxyApi\(req, res, url, commissionerUrl\)/, "The main public site must proxy all API operations to the Commissioner backend");
assert.match(server, /req\.pipe\(upstreamRequest\)/, "API request bodies must be streamed through the gateway");
assert.doesNotMatch(server, /createGithubBackup|GITHUB_TOKEN|GITHUB_REPOSITORY/, "The public service must not own GitHub persistence credentials or a second season database");

console.log("Main-site public checks passed: public pages remain, Commissioner is linked externally, and data API requests use the separate Commissioner backend.");
