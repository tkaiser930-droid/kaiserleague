"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const net = require("node:net");
const { spawn } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const serverSource = fs.readFileSync(path.join(root, "server.js"), "utf8");
const bootstrapSource = fs.readFileSync(path.join(root, "bootstrap.js"), "utf8");
const appSource = fs.readFileSync(path.join(root, "app.js"), "utf8");
const renderSource = fs.readFileSync(path.join(root, "render.yaml"), "utf8");

assert.match(serverSource, /process\.env\.KF_RESULTS_ARCHIVE_URL/, "the Node server reads the archive URL from Render environment");
assert.ok(serverSource.includes('url.pathname === "/runtime-config.js"'), "the server exposes a runtime config script");
assert.match(serverSource, /JSON\.stringify\(RESULTS_ARCHIVE_URL\)/, "the runtime config safely serializes the configured archive URL");
assert.match(serverSource, /resultsArchiveConfigured: Boolean\(RESULTS_ARCHIVE_URL\)/, "health reports whether the archive URL is configured");
assert.match(bootstrapSource, /runtime-config\.js\?v=kf-rider-profile-speed-20270101b/, "bootstrap requests a cache-busted runtime config script");
assert.match(bootstrapSource, /await Promise\.all\(\[loadRuntimeConfig\(\), reconnect\(\{ reuseRecentVerification: true \}\)\]\)/, "runtime config is loaded before the app script, in parallel with storage reconnect");
assert.match(appSource, /const configured=clean\(window\.KF_RESULTS_ARCHIVE_URL\|\|""\)/, "all athlete archive links read the server-provided runtime setting");
assert.match(renderSource, /- key: KF_RESULTS_ARCHIVE_URL\n\s+sync: false/, "Render documents the archive URL as a manually configurable environment variable");

// Every athlete entry point shares the same data-athlete-detail handler and
// modal; the Draft projection rows use athleteDetailButtonHTML rather than a
// separate, hardcoded Results Archive URL.
assert.match(appSource, /function athleteDetailButtonHTML\(/, "athlete links are centralized through the shared athlete button helper");
assert.match(appSource, /athleteDetailButtonHTML\(athlete,true,true,displaySeries,number\)/, "projected draft pick rider stats use the shared athlete detail entry point");
assert.equal((appSource.match(/https:\/\/kaiser-motorsports-results-archive\.onrender\.com/g) || []).length, 1, "the default archive URL appears only once in the shared helper as a fallback");

async function getFreePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => probe.once("error", reject).listen(0, "127.0.0.1", resolve));
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

(async () => {
  const port = await getFreePort();
  const configuredUrl = "https://archive-from-render.example.test/results/";
  const child = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", GITHUB_TOKEN: "", GITHUB_REPOSITORY: "", KF_RESULTS_ARCHIVE_URL: configuredUrl },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  child.stdout.on("data", chunk => { output += chunk.toString(); });
  child.stderr.on("data", chunk => { output += chunk.toString(); });
  const base = `http://127.0.0.1:${port}`;
  try {
    let health = null;
    for (let attempt = 0; attempt < 100; attempt++) {
      if (child.exitCode !== null) throw new Error(`Test server exited early. ${output}`);
      try {
        const response = await fetch(`${base}/healthz`);
        if (response.ok) { health = await response.json(); break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.ok(health, `test server starts successfully. ${output}`);
    assert.equal(health.resultsArchiveConfigured, true, "health confirms Render archive URL is configured");
    assert.equal(health.build, "kf-rider-profile-image-20261227f", "deployed build identifier is updated");

    const response = await fetch(`${base}/runtime-config.js`);
    assert.equal(response.status, 200, "runtime config endpoint is available");
    assert.match(response.headers.get("content-type") || "", /javascript/i, "runtime config has JavaScript content type");
    assert.match(response.headers.get("cache-control") || "", /no-store/i, "runtime config is not cached between Render environment changes");
    const source = await response.text();
    const sandbox = { window: {} };
    require("node:vm").runInNewContext(source, sandbox);
    assert.equal(sandbox.window.KF_RESULTS_ARCHIVE_URL, configuredUrl, "the exact Render environment URL reaches the browser runtime global");
    assert.equal(sandbox.window.KF_RESULTS_ARCHIVE_CONFIGURED, true, "the runtime config identifies a configured URL");
    console.log("results-archive-render-config.test.js passed");
  } finally {
    child.kill("SIGTERM");
    await new Promise(resolve => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      child.once("exit", resolve);
      setTimeout(resolve, 1500).unref();
    });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
