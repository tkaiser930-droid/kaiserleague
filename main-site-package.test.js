const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const publicPages = ["index.html", "teams.html", "athletes.html", "teams-manufacturers.html", "trades.html", "draft.html", "schedule.html"];
const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
const env = fs.readFileSync(path.join(root, ".env.example"), "utf8");

for (const pageName of publicPages) {
  const html = fs.readFileSync(path.join(root, pageName), "utf8");
  assert.match(html, /data-commissioner-portal-link hidden/, `${pageName} has a configurable external Commissioner link`);
  assert.match(html, /src="\/commissioner-config\.js"><\/script>/, `${pageName} loads the Commissioner link configuration`);
  assert.doesNotMatch(html, /href="\/commissioner\//, `${pageName} does not link to an in-package Commissioner page`);
}

assert.equal(fs.existsSync(path.join(root, "commissioner")), false, "public package does not contain the Commissioner portal directory");
assert.equal(fs.existsSync(path.join(root, "commissioner.html")), false, "public package does not contain the legacy Commissioner page");
assert.equal(fs.existsSync(path.join(root, "data.html")), false, "public package does not contain the legacy Data & Backup shortcut");
assert.match(server, /url\.pathname === "\/commissioner-config\.js"/, "main backend provides dynamic portal URL configuration");
assert.match(server, /KF_COMMISSIONER_SITE_URL/, "external portal URL is configured through the main service environment");
assert.match(server, /parsed\.protocol === "https:" \|\| parsed\.protocol === "http:"/, "external portal link only accepts HTTP(S) URLs");
assert.match(server, /part === "tests"/, "test fixtures are not served publicly");
assert.match(server, /url\.pathname\.startsWith\("\/api\/"\)/, "main site retains the backend API used by the separate portal proxy");
assert.match(env, /KF_COMMISSIONER_SITE_URL=/, "deployment instructions include the external portal URL setting");

console.log("Main-site-only package separation tests passed.");
