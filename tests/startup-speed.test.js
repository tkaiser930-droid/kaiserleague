"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createGithubBackup } = require("../github-backup");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

function testStaticStartupSpeedContracts() {
  const bootstrap = read("bootstrap.js");
  const server = read("server.js");
  const backup = read("github-backup.js");

  assert.match(backup, /const JSON_READ_CACHE_MS = /, "GitHub JSON reads keep a short fresh-read cache");
  assert.match(backup, /const jsonReadPromises = new Map\(\)/, "simultaneous startup JSON reads are coalesced");
  assert.match(backup, /function invalidateJsonReadCache\(dataPath\)/, "cached JSON reads can be invalidated");
  assert.match(backup, /const readStatusFile = dataPath => getJsonFile\(dataPath, \{ force: true, metadataOnly: true \}\)/, "live status probes read GitHub metadata directly without downloading large season blobs");
  assert.match(backup, /invalidateJsonReadCache\(dataPath\)/, "saves invalidate cached JSON reads");
  assert.match(backup, /const \{ force: forceOption, refresh: refreshOption, metadataOnly: metadataOnlyOption, \.\.\.apiRequestOptions \} = requestOptions \|\| \{\};/, "getJsonFile supports explicit force/refresh and metadata-only options");

  assert.match(server, /server\.listen\(PORT, HOST, \(\) => \{[\s\S]*?ensureGithubReady\(\)\.then\(/, "the server binds its port before warming the large season files in the background");
  assert.match(backup, /metadataOnly: true/, "status probes use metadata-only reads for oversized season files");
  assert.match(bootstrap, /const finalStatus = recoveredWriteCount > 0 \? await verifyGithubStatus\(seasonYear\) : liveStatus;/,
    "startup only re-verifies GitHub status after recovered offline writes");
  assert.match(bootstrap, /finalStatus\.autoSaveLastError/, "reconnect still preserves the final status write error");
  assert.match(bootstrap, /CONNECTION_LEASE_TTL_MS = 5 \* 60 \* 1000/, "same-tab page navigation can reuse a recent live GitHub verification for up to five minutes");
  assert.match(bootstrap, /reconnect\(\{ reuseRecentVerification: true \}\)/, "normal page startup reuses the tab-scoped verification lease");
  assert.match(bootstrap, /window\.addEventListener\("focus", \(\) => \{ if \(mode !== "server"\) reconnect\(\); \}\)/, "switching back to a connected browser tab does not launch another GitHub connection probe");

  assert.match(server, /async function getSeasonRemote\(year, requestOptions = \{\}\)/, "season reads accept cache/refresh request options");
  assert.match(server, /async function applySeasonOverlays\(year, database, requestOptions = \{\}\)/, "overlay reads accept cache/refresh request options");
  assert.match(server, /const overlayWarmup = Promise\.allSettled\(\[/, "startup reads split overlays alongside the base season file");
  assert.match(server, /const requestOptions = \{ force: true \};/, "manual reloads bypass cached JSON reads");
  assert.match(bootstrap, /Promise\.allSettled\(\[\s*lease \? Promise\.resolve\(cachedStatus\) : verifyGithubStatus\(\),\s*apiState\(requestedYear, \{ excludeScores: true \}\)\s*\]\)/,
    "a fresh GitHub verification and the compact active-season read run concurrently; a recent tab lease avoids repeat verification");
  assert.match(server, /const staticAssetCache = new Map\(\)/, "static files are retained in memory after their first read");
  assert.match(server, /brotliCompressSync/, "compressible static files have cached Brotli variants");
  assert.match(server, /gzipSync\(contents, \{ level: 6 \}\)/, "compressible static files have cached gzip variants");
  assert.match(server, /max-age=31536000, immutable/, "versioned JavaScript and CSS are cached by browsers for repeat visits");
  assert.match(server, /if-none-match/, "static files support conditional requests without retransmitting unchanged content");
}

function fakeResponse(value, status = 200) {
  const text = value === null || value === undefined ? "" : JSON.stringify(value);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => "application/json" },
    text: async () => text,
    json: async () => JSON.parse(text || "{}")
  };
}

async function testGithubJsonReadCacheCoalescingAndInvalidation() {
  const originalFetch = global.fetch;
  const envNames = ["GITHUB_TOKEN", "GITHUB_REPOSITORY", "GITHUB_BRANCH", "GITHUB_DATA_PATH", "GITHUB_BACKUP_PASSWORD", "GITHUB_API_MAX_ATTEMPTS", "GITHUB_JSON_READ_CACHE_MS"];
  const originalEnv = Object.fromEntries(envNames.map(name => [name, process.env[name]]));
  process.env.GITHUB_TOKEN = "test-token";
  process.env.GITHUB_REPOSITORY = "test-owner/test-league";
  process.env.GITHUB_BRANCH = "";
  process.env.GITHUB_DATA_PATH = "league-data/seasons/2027.json.gz";
  process.env.GITHUB_BACKUP_PASSWORD = "test-password";
  process.env.GITHUB_API_MAX_ATTEMPTS = "1";
  process.env.GITHUB_JSON_READ_CACHE_MS = "5000";

  const seasonPath = "league-data/seasons/2027.json.gz";
  const files = new Map();
  const contentsReads = new Map();
  let revision = 1;
  const fileSha = () => `sha-${revision}`;
  const setFile = value => files.set(seasonPath, JSON.stringify(value));

  setFile({ version: 1, savedAt: 1000, state: { kaiserFantasyAthletes: [{ id: "rider-1", name: "Cached Rider" }] } });

  global.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    const method = String(options.method || "GET").toUpperCase();
    if (url.pathname === "/repos/test-owner/test-league" && method === "GET") {
      return fakeResponse({ default_branch: "main" });
    }
    if (url.pathname === "/repos/test-owner/test-league/git/ref/heads/main" && method === "GET") {
      return fakeResponse({ ref: "refs/heads/main", object: { sha: "branch-sha" } });
    }
    const marker = "/repos/test-owner/test-league/contents/";
    if (url.pathname.startsWith(marker)) {
      const repositoryPath = decodeURIComponent(url.pathname.slice(marker.length));
      if (method === "GET") {
        contentsReads.set(repositoryPath, (contentsReads.get(repositoryPath) || 0) + 1);
        if (!files.has(repositoryPath)) return fakeResponse({ message: "Not Found" }, 404);
        // Hold the first response briefly so concurrent startup calls have a
        // chance to join the in-flight request instead of issuing duplicate reads.
        await new Promise(resolve => setTimeout(resolve, 15));
        return fakeResponse({
          type: "file", path: repositoryPath, sha: fileSha(),
          encoding: "base64", content: Buffer.from(files.get(repositoryPath), "utf8").toString("base64"),
          commit: { sha: `commit-${revision}`, html_url: "https://github.com/test-owner/test-league/commit/test", committer: { date: new Date(1_800_000_000_000).toISOString() } }
        });
      }
      if (method === "PUT") {
        const body = JSON.parse(options.body || "{}");
        files.set(repositoryPath, Buffer.from(String(body.content || ""), "base64").toString("utf8"));
        revision++;
        return fakeResponse({ content: { sha: fileSha() }, commit: { sha: `commit-${revision}`, html_url: "https://github.com/test-owner/test-league/commit/update", committer: { date: new Date(1_800_000_000_000).toISOString() } } });
      }
    }
    throw new Error(`Unexpected fake GitHub request: ${method} ${url.pathname}`);
  };

  try {
    const github = createGithubBackup(root);

    const [first, second] = await Promise.all([github.getJsonFile(seasonPath), github.getJsonFile(seasonPath)]);
    assert.equal(first.found, true);
    assert.equal(second.found, true);
    assert.equal(contentsReads.get(seasonPath), 1, "simultaneous startup reads coalesce into one GitHub Contents request");

    const cached = await github.getJsonFile(seasonPath);
    assert.equal(contentsReads.get(seasonPath), 1, "a repeated read within the short freshness window uses the cache");
    assert.equal(cached.data.state.kaiserFantasyAthletes[0].name, "Cached Rider");
    cached.data.state.kaiserFantasyAthletes[0].name = "Mutated Copy";
    const isolated = await github.getJsonFile(seasonPath);
    assert.equal(isolated.data.state.kaiserFantasyAthletes[0].name, "Cached Rider", "callers receive isolated copies of cached JSON");

    // Simulate an external GitHub update. A live status probe must bypass the
    // cache, and the immediately following state read reuses the fresh probe.
    setFile({ version: 1, savedAt: 2000, state: { kaiserFantasyAthletes: [{ id: "rider-1", name: "Live GitHub Rider" }] } });
    revision++;
    const liveStatus = await github.getStatus({ dataPath: seasonPath, fallbackDataPath: "league-data/seasons/2027.json" });
    assert.equal(liveStatus.error, "");
    assert.equal(liveStatus.latestGitHubSave.savedAt, 2000, "the status endpoint observes live GitHub content");
    assert.equal(contentsReads.get(seasonPath), 2, "the live status probe reads GitHub directly despite the warm JSON cache");
    const afterStatus = await github.getJsonFile(seasonPath);
    assert.equal(afterStatus.data.state.kaiserFantasyAthletes[0].name, "Live GitHub Rider", "the following state read receives the fresh status probe result");
    assert.equal(contentsReads.get(seasonPath), 2, "the state read does not download the same season file a second time");

    setFile({ version: 1, savedAt: 3000, state: { kaiserFantasyAthletes: [{ id: "rider-1", name: "Second Live Rider" }] } });
    revision++;
    const secondStatus = await github.getStatus({ dataPath: seasonPath, fallbackDataPath: "league-data/seasons/2027.json" });
    assert.equal(secondStatus.latestGitHubSave.savedAt, 3000, "each status check remains a live GitHub probe");
    assert.equal(contentsReads.get(seasonPath), 3);

    const forced = await github.getJsonFile(seasonPath, { force: true });
    assert.equal(forced.data.savedAt, 3000);
    assert.equal(contentsReads.get(seasonPath), 4, "explicit force reads bypass the JSON cache");

    const saved = await github.saveJsonFile({
      version: 1, savedAt: 4000, state: { kaiserFantasyAthletes: [{ id: "rider-1", name: "Saved Rider" }] }
    }, "test save invalidation", seasonPath, {
      remoteVersion: { path: seasonPath, branch: "main", branchExists: true, sha: fileSha() }
    });
    assert.equal(saved.changed, true);
    const afterSave = await github.getJsonFile(seasonPath);
    assert.equal(afterSave.data.savedAt, 4000, "a save invalidates the cached file so the next read observes committed data");
    assert.equal(afterSave.data.state.kaiserFantasyAthletes[0].name, "Saved Rider");
    assert.equal(contentsReads.get(seasonPath), 5, "the post-save read comes from GitHub rather than the stale cache");
  } finally {
    global.fetch = originalFetch;
    for (const name of envNames) {
      if (originalEnv[name] === undefined) delete process.env[name];
      else process.env[name] = originalEnv[name];
    }
  }
}

async function runBootstrap(fetchImpl, storage = { getItem() { return null; }, setItem() {}, removeItem() {} }, session = { getItem() { return null; }, setItem() {}, removeItem() {} }) {
  const bootstrap = read("bootstrap.js");
  const nodes = [];
  const windowListeners = new Map();
  const body = {
    prepend(node) { nodes.push(node); },
    appendChild(node) { nodes.push(node); if (String(node.src || "").startsWith("/runtime-config.js")) queueMicrotask(() => node.onload?.()); }
  };
  const document = {
    readyState: "complete",
    body,
    createElement(tagName) { return { tagName, textContent: "", className: "", setAttribute() {} }; },
    querySelector() { return null; },
    getElementById() { return null; },
    addEventListener() {}
  };
  const window = { addEventListener(name, callback) { if (!windowListeners.has(name)) windowListeners.set(name, []); windowListeners.get(name).push(callback); } };
  vm.runInNewContext(bootstrap, {
    window, document,
    localStorage: storage,
    sessionStorage: session,
    fetch: fetchImpl,
    console: { warn() {}, error() {}, log() {} },
    Date, Promise, Set, JSON, Object, Number, String, URL,
    location: { origin: "https://league.example", protocol: "https:" },
    setTimeout(callback) { queueMicrotask(callback); return 1; },
    setInterval() { return 1; },
    clearInterval() {}
  }, { timeout: 2000 });
  for (let index = 0; index < 6; index++) await new Promise(resolve => setImmediate(resolve));
  return { nodes, window, windowListeners };
}

async function testSameTabNavigationReusesRecentConnection() {
  const build = "kf-rider-profile-image-20261227f";
  const json = value => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => value });
  const values = new Map();
  const session = {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  };
  let statusCalls = 0;
  let stateCalls = 0;
  const fetch = async (url, options = {}) => {
    const parsed = new URL(String(url), "https://league.example");
    const method = String(options.method || "GET").toUpperCase();
    if (parsed.pathname === "/api/github/status" && method === "GET") {
      statusCalls++;
      return json({ configured: true, verified: true, build, activeYear: 2027, statusYear: 2027 });
    }
    if (parsed.pathname === "/api/state" && method === "GET") {
      stateCalls++;
      return json({ state: {}, keyUpdatedAt: {}, savedAt: 0, activeYear: 2027, seasonYear: 2027 });
    }
    throw new Error(`Unexpected same-tab navigation request: ${method} ${parsed.pathname}`);
  };

  const firstPage = await runBootstrap(fetch, undefined, session);
  assert.equal(firstPage.window.KFStorage?.mode, "server");
  assert.equal(statusCalls, 1, "the first page performs a fresh live GitHub verification");
  assert.equal(stateCalls, 1, "the first page loads the current season data");
  assert.ok(values.has("__kf_github_connection_lease__"), "a successful connection is retained for this browser tab");

  const secondPage = await runBootstrap(fetch, undefined, session);
  assert.equal(secondPage.window.KFStorage?.mode, "server");
  assert.equal(statusCalls, 1, "navigating to another site page does not re-run the GitHub connection probe");
  assert.equal(stateCalls, 2, "each page still refreshes its current season data from the Node API");
  assert.equal(secondPage.nodes.find(node => node.tagName === "div")?.textContent, "Connected", "a recent verified connection does not flash a Connecting banner");

  for (const callback of secondPage.windowListeners.get("focus") || []) callback();
  assert.equal(statusCalls, 1, "switching back to an already connected browser tab does not trigger another GitHub probe");

  const staleValues = new Map([["__kf_github_connection_lease__", JSON.stringify({ build, verifiedAt: Date.now() - 6 * 60 * 1000, activeYear: 2027 })]]);
  const staleSession = {
    getItem: key => staleValues.has(key) ? staleValues.get(key) : null,
    setItem: (key, value) => staleValues.set(key, String(value)),
    removeItem: key => staleValues.delete(key)
  };
  await runBootstrap(fetch, undefined, staleSession);
  assert.equal(statusCalls, 2, "an expired five-minute verification lease forces a fresh live GitHub check");
  assert.equal(stateCalls, 3, "a page with an expired lease still refreshes the current season data");
}

async function testBootstrapSkipsRedundantStatusProbeWithoutRecoveredWrites() {
  const build = "kf-rider-profile-image-20261227f";
  const json = value => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => value });
  let statusCalls = 0;
  const startup = await runBootstrap(async (url, options = {}) => {
    const parsed = new URL(String(url), "https://league.example");
    const method = String(options.method || "GET").toUpperCase();
    if (parsed.pathname === "/api/github/status" && method === "GET") {
      statusCalls++;
      return json({ configured: true, verified: true, build, activeYear: 2027, statusYear: 2027 });
    }
    if (parsed.pathname === "/api/state" && method === "GET") {
      return json({ state: {}, keyUpdatedAt: {}, savedAt: 0, activeYear: 2027, seasonYear: 2027 });
    }
    throw new Error(`Unexpected normal-startup request: ${method} ${parsed.pathname}`);
  });
  assert.equal(startup.window.KFStorage?.mode, "server");
  assert.equal(statusCalls, 1, "a normal startup with no recovered writes performs exactly one live GitHub status probe");

  // An outstanding initial status error must still be surfaced because the
  // skipped final recheck reuses liveStatus.
  let statusErrorCalls = 0;
  const statusError = await runBootstrap(async (url, options = {}) => {
    const parsed = new URL(String(url), "https://league.example");
    const method = String(options.method || "GET").toUpperCase();
    if (parsed.pathname === "/api/github/status" && method === "GET") {
      statusErrorCalls++;
      return json({ configured: true, verified: true, build, activeYear: 2027, statusYear: 2027, autoSaveLastError: "GitHub save for season 2027 failed: simulated outage" });
    }
    if (parsed.pathname === "/api/state" && method === "GET") {
      return json({ state: {}, keyUpdatedAt: {}, savedAt: 0, activeYear: 2027, seasonYear: 2027 });
    }
    throw new Error(`Unexpected status-error request: ${method} ${parsed.pathname}`);
  });
  assert.equal(statusErrorCalls, 1);
  const errorBanner = statusError.nodes.find(node => node.tagName === "div");
  assert.match(errorBanner.textContent, /GitHub save unavailable: GitHub save for season 2027 failed: simulated outage/,
    "the single live status error is still displayed when no final recheck runs");

  // If an offline browser edit is recovered into GitHub, the initial status
  // predates that write, so startup must recheck once after the commit.
  const values = new Map([
    ["__kf_season_local__2027__value__kaiserFantasyAthletes", JSON.stringify([{ id: "local-rider", name: "Recovered Rider" }])],
    ["__kf_season_local__2027__saved_at__kaiserFantasyAthletes", "500"],
    ["__kf_season_local__2027__unsynced__kaiserFantasyAthletes", "1"]
  ]);
  const storage = {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  };
  let recoveredStatusCalls = 0;
  let putCalls = 0;
  const recovered = await runBootstrap(async (url, options = {}) => {
    const parsed = new URL(String(url), "https://league.example");
    const method = String(options.method || "GET").toUpperCase();
    if (parsed.pathname === "/api/github/status" && method === "GET") {
      recoveredStatusCalls++;
      const finalRecheck = recoveredStatusCalls > 1;
      return json({
        configured: true, verified: true, build, activeYear: 2027, statusYear: 2027,
        ...(finalRecheck ? { autoSaveLastError: "GitHub save for season 2027 failed: final check failure" } : {})
      });
    }
    if (parsed.pathname === "/api/state" && method === "GET") {
      return json({
        state: { kaiserFantasyAthletes: [{ id: "remote-rider", name: "Remote Rider" }] },
        keyUpdatedAt: { kaiserFantasyAthletes: 100 }, savedAt: 100, activeYear: 2027, seasonYear: 2027
      });
    }
    if (parsed.pathname === "/api/state/kaiserFantasyAthletes" && method === "PUT") {
      putCalls++;
      return json({ ok: true, applied: true });
    }
    throw new Error(`Unexpected recovered-write request: ${method} ${parsed.pathname}`);
  }, storage);
  assert.equal(putCalls, 1, "the unsynced offline edit is recovered into GitHub");
  assert.equal(recoveredStatusCalls, 2, "startup rechecks live status after recovering an offline write");
  assert.equal(recovered.window.KFStorage?.mode, "server");
  const recoveredBanner = recovered.nodes.find(node => node.tagName === "div");
  assert.match(recoveredBanner.textContent, /GitHub save unavailable: GitHub save for season 2027 failed: final check failure/,
    "the post-recovery status error is preserved and displayed");
}

async function testLargeSeasonStatusSkipsBlobAndUsesRawDownload() {
  const originalFetch = global.fetch;
  const envNames = ["GITHUB_TOKEN", "GITHUB_REPOSITORY", "GITHUB_BRANCH", "GITHUB_DATA_PATH", "GITHUB_BACKUP_PASSWORD", "GITHUB_API_MAX_ATTEMPTS", "GITHUB_JSON_READ_CACHE_MS"];
  const originalEnv = Object.fromEntries(envNames.map(name => [name, process.env[name]]));
  process.env.GITHUB_TOKEN = "test-token";
  process.env.GITHUB_REPOSITORY = "test-owner/test-league";
  process.env.GITHUB_BRANCH = "";
  process.env.GITHUB_DATA_PATH = "league-data/seasons/2027.json.gz";
  process.env.GITHUB_BACKUP_PASSWORD = "test-password";
  process.env.GITHUB_API_MAX_ATTEMPTS = "1";
  process.env.GITHUB_JSON_READ_CACHE_MS = "5000";

  const seasonPath = "league-data/seasons/2027.json.gz";
  const seasonDocument = { version: 1, savedAt: 5000, state: { kaiserFantasyAthletes: [{ id: "rider-1", name: "Large Season Rider" }] } };
  const gzipBytes = require("node:zlib").gzipSync(Buffer.from(JSON.stringify(seasonDocument)));
  const commitDate = new Date(1_800_000_123_000).toISOString();
  let blobCalls = 0;
  let rawCalls = 0;
  let metadataCalls = 0;
  global.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    const method = String(options.method || "GET").toUpperCase();
    if (url.pathname === "/repos/test-owner/test-league" && method === "GET") {
      return fakeResponse({ default_branch: "main" });
    }
    if (url.pathname === "/repos/test-owner/test-league/git/ref/heads/main" && method === "GET") {
      return fakeResponse({ ref: "refs/heads/main", object: { sha: "branch-sha" } });
    }
    if (url.pathname === `/repos/test-owner/test-league/contents/${seasonPath}` && method === "GET") {
      const accept = String(options.headers?.Accept || "");
      if (accept === "application/vnd.github.raw") {
        rawCalls++;
        return {
          ok: true, status: 200, headers: { get: () => "application/octet-stream" },
          arrayBuffer: async () => gzipBytes.buffer.slice(gzipBytes.byteOffset, gzipBytes.byteOffset + gzipBytes.byteLength),
          text: async () => gzipBytes.toString("utf8")
        };
      }
      metadataCalls++;
      return fakeResponse({
        type: "file", path: seasonPath, sha: "large-sha", size: 12_500_000, encoding: "none", content: "",
        commit: { sha: "large-commit", html_url: "https://github.com/test-owner/test-league/commit/large", committer: { date: commitDate } }
      });
    }
    if (url.pathname === "/repos/test-owner/test-league/git/blobs/large-sha" && method === "GET") {
      blobCalls++;
      return fakeResponse({ encoding: "base64", content: gzipBytes.toString("base64") });
    }
    throw new Error(`Unexpected large-file fake request: ${method} ${url.pathname}`);
  };
  try {
    const github = createGithubBackup(root);
    const status = await github.getStatus({ dataPath: seasonPath });
    assert.equal(status.configured, true);
    assert.equal(status.error, "");
    assert.equal(metadataCalls, 1, "status still performs a live GitHub metadata probe");
    assert.equal(blobCalls, 0, "status verification does not download a large season blob");
    assert.equal(rawCalls, 0, "status verification does not download the large raw season either");
    assert.equal(status.latestGitHubSave.metadataOnly, true);
    assert.equal(status.latestGitHubSave.shortSha, "large-c");
    assert.equal(status.latestGitHubSave.savedAt, Date.parse(commitDate), "metadata-only status reports the live commit timestamp");
    assert.equal(status.latestGitHubSave.commit.sha, "large-commit");

    const loaded = await github.getJsonFile(seasonPath);
    assert.equal(loaded.found, true);
    assert.equal(loaded.data.state.kaiserFantasyAthletes[0].name, "Large Season Rider");
    assert.equal(rawCalls, 1, "large season reads use GitHub's raw media type");
    assert.equal(blobCalls, 0, "raw media type avoids the base64-blob fallback when supported");
  } finally {
    global.fetch = originalFetch;
    for (const name of envNames) {
      if (originalEnv[name] === undefined) delete process.env[name];
      else process.env[name] = originalEnv[name];
    }
  }
}

(async () => {
  testStaticStartupSpeedContracts();
  await testGithubJsonReadCacheCoalescingAndInvalidation();
  await testLargeSeasonStatusSkipsBlobAndUsesRawDownload();
  await testBootstrapSkipsRedundantStatusProbeWithoutRecoveredWrites();
  await testSameTabNavigationReusesRecentConnection();
  console.log("Startup speed tests passed: short-lived JSON read coalescing/cache, live status probes, force bypass, write invalidation, same-tab navigation connection reuse, focus-change suppression, single startup status probe, recovered-write recheck, overlays alongside base reads, and refresh cache clearing.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
