"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const bootstrap = fs.readFileSync(path.join(root, "bootstrap.js"), "utf8");

async function runBootstrap(fetchImpl, storage = { getItem() { return null; }, setItem() {}, removeItem() {} }) {
  const nodes = [];
  const body = {
    prepend(node) { nodes.push(node); },
    appendChild(node) { nodes.push(node); }
  };
  const document = {
    readyState: "complete",
    body,
    createElement(tagName) { return { tagName, textContent: "", className: "", setAttribute() {} }; },
    querySelector() { return null; },
    getElementById() { return null; },
    addEventListener() {}
  };
  const window = { addEventListener() {} };
  vm.runInNewContext(bootstrap, {
    window, document,
    localStorage: storage,
    fetch: fetchImpl,
    console: { warn() {}, error() {}, log() {} },
    Date, Promise, Set, JSON, Object, Number, String, URL,
    location: { origin: "https://league.example", protocol: "https:" },
    setTimeout(callback) { queueMicrotask(callback); return 1; },
    setInterval() { return 1; },
    clearInterval() {}
  }, { timeout: 2000 });
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  return { nodes, window };
}

(async () => {
  let calls = 0;
  const browserFailure = await runBootstrap(async () => {
    calls++;
    throw new TypeError("Failed to fetch");
  });
  const banner = browserFailure.nodes.find(node => node.tagName === "div");
  assert.ok(banner, "storage banner should be created");
  assert.match(banner.textContent, /Node\.js API at https:\/\/league\.example\/api\/github\/status/,
    "a browser-to-server failure must identify the live GitHub status endpoint");
  assert.match(banner.textContent, /fails before GitHub is contacted/,
    "a browser-to-server failure must not be mislabeled as a GitHub API failure");
  assert.equal(calls, 4, "temporary browser network failures should be retried four times");

  const htmlFiles = fs.readdirSync(root).filter(file => file.endsWith(".html"));
  for (const file of htmlFiles) {
    const html = fs.readFileSync(path.join(root, file), "utf8");
    if (/bootstrap\.js/.test(html)) {
      assert.match(html, /bootstrap\.js\?v=kf-athlete-archive-profile-link-20261224b-smx24/,
        `${file} must request the cache-busted storage bootstrap`);
    }
  }
  assert.match(bootstrap, /app\.js\?v=kf-athlete-archive-profile-link-20261224c-runtime-config-smx24/,
    "the dynamically loaded app must also be cache-busted");
  assert.match(bootstrap, /One authoritative status is reflected everywhere/, "header and Data & Backup storage status should not contradict each other");
  assert.match(bootstrap, /statusRevision/, "newer status operations must prevent stale async probes from overwriting the latest result");
  assert.match(bootstrap, /fetchJson\(yearUrl\("\/api\/state\/"/, "GitHub writes should use the bounded retry wrapper");
  assert.match(bootstrap, /status.build !== "kf-athlete-archive-profile-link-20261224c-runtime-config"/, "an older cached server deployment must not be accepted as connected");
  const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
  const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
  const expectedBuild = "kf-athlete-archive-profile-link-20261224c-runtime-config";
  assert.match(server, new RegExp(`const BUILD_ID = "${expectedBuild}"`), "the Node server must report the current storage-status build");
  assert.match(bootstrap, new RegExp(`status\\.build !== "${expectedBuild}"`), "the startup storage check must accept exactly the current Node server build");
  assert.match(app, new RegExp(`info\\.build!=="${expectedBuild}"`), "the Data & Backup storage check must accept exactly the same Node server build");
  assert.match(bootstrap, new RegExp(`app\\.js\\?v=${expectedBuild}`), "the dynamically loaded app must use the current cache-busting version");
  assert.match(app, /reportStatus\(text,state,statusTicket\)/, "a failed live status probe must update the header through the authoritative status helper");
  assert.match(app, /!info\.writeReady\|\|!storageVerified/, "manual actions must be disabled when the active GitHub file cannot be verified");
  assert.match(app, /info\.autoSaveLastError/, "the status UI must surface a previous GitHub write failure instead of saying Connected");
  assert.match(app, /storageMode!=="server"/, "a direct GitHub probe must not display Connected if this browser is not connected to the season-state API");
  assert.match(app, /pendingWrites>0/, "the status UI must show saving rather than Connected while edits are pending");
  assert.match(bootstrap, /finalStatus\.autoSaveLastError/, "reconnect must preserve an outstanding server-side write failure");
  // A warm server cache must not make the browser report Connected when the
  // direct GitHub probe reports an outage.
  const unavailable = await runBootstrap(async url => {
    if (String(url).startsWith("/api/github/status")) {
      return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ configured: true, verified: false, build: "kf-athlete-archive-profile-link-20261224c-runtime-config", error: "Could not reach api.github.com" }) };
    }
    throw new Error(`Unexpected request after failed live GitHub probe: ${url}`);
  });
  const unavailableBanner = unavailable.nodes.find(node => node.tagName === "div");
  assert.match(unavailableBanner.textContent, /Unavailable: Could not reach api\.github\.com/,
    "the browser must not display Connected when GitHub itself cannot be verified");
  assert.equal(unavailable.window.KFStorage?.mode, "browser", "failed live GitHub verification must use the retained browser copy");

  // A successful GitHub status probe is not enough if the browser cannot load
  // the selected season state through the same Node service.
  const stateApiUnavailable = await runBootstrap(async url => {
    if (String(url).startsWith("/api/github/status")) {
      return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ configured: true, verified: true, build: "kf-athlete-archive-profile-link-20261224c-runtime-config", activeYear: 2027, statusYear: 2027 }) };
    }
    if (String(url).startsWith("/api/state")) throw new TypeError("Failed to fetch season state");
    throw new Error(`Unexpected request after state API failure: ${url}`);
  });
  const stateFailureBanner = stateApiUnavailable.nodes.find(node => node.tagName === "div");
  assert.match(stateFailureBanner.textContent, /Unavailable:/, "a GitHub status success must not hide a failed browser-to-season-state request");
  assert.notEqual(stateFailureBanner.textContent, "Connected", "the overall site must not show Connected until both GitHub verification and season state loading succeed");
  assert.equal(stateApiUnavailable.window.KFStorage?.mode, "browser", "failed season-state loading must retain the browser copy and disable shared mode");

  // Ordinary pages connect with a compact score summary and fetch the full
  // multi-megabyte ledger only when an administrative/detail view requests it.
  let lazyScoreFetches = 0;
  const lazyScores = await runBootstrap(async (url, options = {}) => {
    const parsed = new URL(String(url), "https://league.example");
    const method = String(options.method || "GET").toUpperCase();
    const json = value => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => value });
    if (parsed.pathname === "/api/github/status") return json({ configured: true, verified: true, build: "kf-athlete-archive-profile-link-20261224c-runtime-config", activeYear: 2027, statusYear: 2027 });
    if (parsed.pathname === "/api/state" && method === "GET") {
      assert.equal(parsed.searchParams.get("excludeScores"), "1", "initial page startup explicitly defers the large scoring ledger");
      return json({ state: { kaiserFantasyAthletes: [], kaiserFantasyTeams: [], kaiserFantasyTrades: [], kaiserFantasyDraftState: { picks: [] }, kaiserFantasyDraftSettings: {}, kaiserFantasySchedule: [] }, keyUpdatedAt: {}, savedAt: 0, activeYear: 2027, seasonYear: 2027, deferredKeys: ["kaiserFantasyScores"], scoreSummary: { updatedAt: 10, scoreCount: 1, teams: { "team-1": { total: 12, bySeries: { SMX: 12 } } }, athletesByName: { testathlete: { points: 12, count: 1 } }, athletesById: {} } });
    }
    if (parsed.pathname === "/api/state/kaiserFantasyScores" && method === "GET") {
      lazyScoreFetches++;
      return json({ ok: true, key: "kaiserFantasyScores", value: [{ id: "score-1", points: 12 }], exists: true, updatedAt: 10, savedAt: 10, seasonYear: 2027 });
    }
    throw new Error(`Unexpected lazy-score test request: ${method} ${parsed.pathname}`);
  });
  assert.equal(lazyScores.window.KFStorage?.mode, "server");
  assert.equal(lazyScores.window.KFStorage?.isKeyLoaded("kaiserFantasyScores"), false, "normal site startup leaves the full score array unloaded");
  assert.equal(lazyScores.window.KFStorage?.read("kaiserFantasyScores").length, 0, "the app sees a safe empty placeholder until it explicitly asks for the score ledger");
  assert.equal(lazyScoreFetches, 0, "the full scoring endpoint is not called during ordinary page startup");
  assert.equal(lazyScores.window.KFStorage?.getScoreSummary()?.teams?.["team-1"]?.total, 12, "compact team score summaries are available immediately");
  await lazyScores.window.KFStorage.loadKey("kaiserFantasyScores");
  assert.equal(lazyScoreFetches, 1, "the full score array is fetched only after an explicit loadKey request");
  assert.equal(lazyScores.window.KFStorage?.isKeyLoaded("kaiserFantasyScores"), true);
  assert.equal(lazyScores.window.KFStorage?.read("kaiserFantasyScores").length, 1);

  // Once a Commissioner/team detail view has loaded the full ledger, polling
  // should fetch it again only when the compact summary reports newer scores.
  let liveScoreStamp = 10;
  let liveScores = [{ id: "score-live-1", points: 12 }];
  let liveLedgerFetches = 0;
  const liveScoreSync = await runBootstrap(async (url, options = {}) => {
    const parsed = new URL(String(url), "https://league.example");
    const method = String(options.method || "GET").toUpperCase();
    const json = value => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => value });
    if (parsed.pathname === "/api/github/status") return json({ configured: true, verified: true, build: "kf-athlete-archive-profile-link-20261224c-runtime-config", activeYear: 2027, statusYear: 2027 });
    if (parsed.pathname === "/api/state" && method === "GET") return json({
      state: {}, keyUpdatedAt: {}, savedAt: liveScoreStamp, activeYear: 2027, seasonYear: 2027,
      deferredKeys: ["kaiserFantasyScores"],
      scoreSummary: { updatedAt: liveScoreStamp, scoreCount: liveScores.length, teams: {}, athletesByName: {}, athletesById: {} }
    });
    if (parsed.pathname === "/api/state/kaiserFantasyScores" && method === "GET") {
      liveLedgerFetches++;
      return json({ ok: true, key: "kaiserFantasyScores", value: liveScores, exists: true, updatedAt: liveScoreStamp, savedAt: liveScoreStamp, seasonYear: 2027 });
    }
    throw new Error(`Unexpected live-score sync request: ${method} ${parsed.pathname}`);
  });
  await liveScoreSync.window.KFStorage.loadKey("kaiserFantasyScores");
  assert.equal(liveLedgerFetches, 1, "the detail view initially loads its full scoring history once");
  assert.equal(await liveScoreSync.window.KFStorage.refreshFromServer(), false, "an unchanged compact summary does not trigger a full-ledger transfer");
  assert.equal(liveLedgerFetches, 1, "background polling avoids re-fetching unchanged 9+ MB scoring history");
  liveScoreStamp = 20;
  liveScores = [{ id: "score-live-1", points: 12 }, { id: "score-live-2", points: 5 }];
  assert.equal(await liveScoreSync.window.KFStorage.refreshFromServer(), true, "a newer compact score summary is detected");
  assert.equal(liveLedgerFetches, 2, "a changed score summary triggers exactly one current-ledger refresh");
  assert.equal(liveScoreSync.window.KFStorage.read("kaiserFantasyScores").length, 2, "loaded score detail views receive newly recorded results");

  // Deleting one scored event must use the small result-group API and must not
  // remove the event from the browser working copy until GitHub confirms it.
  const deleteFixtures = [
    { id: "delete-a", resultGroupId: "delete-group", series: "SMX", division: "450", event: "Anaheim", round: 1, points: 25 },
    { id: "delete-b", resultGroupId: "delete-group", series: "SMX", division: "450", event: "Anaheim", round: 1, points: 22 },
    { id: "keep-c", resultGroupId: "keep-group", series: "SMX", division: "250", event: "Anaheim", round: 1, points: 25 }
  ];
  let deleteRequest = null;
  let rejectGroupDelete = false;
  const groupDeleteStorage = await runBootstrap(async (url, options = {}) => {
    const parsed = new URL(String(url), "https://league.example");
    const method = String(options.method || "GET").toUpperCase();
    const json = (value, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => "application/json" }, json: async () => value });
    if (parsed.pathname === "/api/github/status" && method === "GET") return json({ configured: true, verified: true, build: "kf-athlete-archive-profile-link-20261224c-runtime-config", activeYear: 2027, statusYear: 2027 });
    if (parsed.pathname === "/api/state" && method === "GET") return json({ state: {}, keyUpdatedAt: { kaiserFantasyScores: 10 }, savedAt: 10, activeYear: 2027, seasonYear: 2027, deferredKeys: ["kaiserFantasyScores"], scoreSummary: { updatedAt: 10, scoreCount: deleteFixtures.length, teams: {}, athletesByName: {}, athletesById: {} } });
    if (parsed.pathname === "/api/state/kaiserFantasyScores" && method === "GET") return json({ ok: true, key: "kaiserFantasyScores", value: deleteFixtures, exists: true, updatedAt: 10, savedAt: 10, seasonYear: 2027 });
    if (parsed.pathname === "/api/scoring/result-group" && method === "PUT") {
      deleteRequest = { body: JSON.parse(options.body), url: parsed.pathname + parsed.search };
      if (rejectGroupDelete) return json({ error: "Simulated GitHub conflict" }, 409);
      return json({ ok: true, applied: true, savedAt: 11, storage: "GitHub", seasonYear: 2027 });
    }
    throw new Error(`Unexpected result-group delete test request: ${method} ${parsed.pathname}`);
  });
  await groupDeleteStorage.window.KFStorage.loadKey("kaiserFantasyScores");
  const remainingAfterDelete = deleteFixtures.filter(record => record.resultGroupId !== "delete-group");
  assert.equal(await groupDeleteStorage.window.KFStorage.deleteScoreGroup("id:delete-group", remainingAfterDelete), "server", "a successful group delete resolves only after API confirmation");
  assert.equal(deleteRequest.url, "/api/scoring/result-group?year=2027", "group deletion targets the selected season's result-group endpoint");
  assert.equal(deleteRequest.body.replaceGroupKey, "id:delete-group");
  assert.deepEqual(deleteRequest.body.records, [], "the API receives an empty record set for the selected result group only");
  assert.deepEqual(Array.from(groupDeleteStorage.window.KFStorage.read("kaiserFantasyScores"), record => record.id), ["keep-c"], "the confirmed delete updates the local scoring ledger and preserves other groups");

  let failedDeleteRequestCount = 0;
  const failedDeleteStorage = await runBootstrap(async (url, options = {}) => {
    const parsed = new URL(String(url), "https://league.example");
    const method = String(options.method || "GET").toUpperCase();
    const json = (value, status = 200) => ({ ok: status >= 200 && status < 300, status, headers: { get: () => "application/json" }, json: async () => value });
    if (parsed.pathname === "/api/github/status" && method === "GET") return json({ configured: true, verified: true, build: "kf-athlete-archive-profile-link-20261224c-runtime-config", activeYear: 2027, statusYear: 2027 });
    if (parsed.pathname === "/api/state" && method === "GET") return json({ state: {}, keyUpdatedAt: { kaiserFantasyScores: 10 }, savedAt: 10, activeYear: 2027, seasonYear: 2027, deferredKeys: ["kaiserFantasyScores"], scoreSummary: { updatedAt: 10, scoreCount: deleteFixtures.length, teams: {}, athletesByName: {}, athletesById: {} } });
    if (parsed.pathname === "/api/state/kaiserFantasyScores" && method === "GET") return json({ ok: true, key: "kaiserFantasyScores", value: deleteFixtures, exists: true, updatedAt: 10, savedAt: 10, seasonYear: 2027 });
    if (parsed.pathname === "/api/scoring/result-group" && method === "PUT") { failedDeleteRequestCount++; return json({ error: "Simulated GitHub conflict" }, 409); }
    throw new Error(`Unexpected failed-delete test request: ${method} ${parsed.pathname}`);
  });
  await failedDeleteStorage.window.KFStorage.loadKey("kaiserFantasyScores");
  await assert.rejects(failedDeleteStorage.window.KFStorage.deleteScoreGroup("id:delete-group", remainingAfterDelete), /Simulated GitHub conflict/, "a rejected remote delete is surfaced to the commissioner");
  assert.equal(failedDeleteRequestCount, 1, "non-retryable GitHub conflicts do not issue duplicate deletion requests");
  assert.deepEqual(Array.from(failedDeleteStorage.window.KFStorage.read("kaiserFantasyScores"), record => record.id), ["delete-a", "delete-b", "keep-c"], "failed deletion leaves every original result visible and retryable");

  // Large scoring histories must not use fetch keepalive: browsers impose a
  // small aggregate body limit on keepalive requests (typically 64 KiB), which
  // makes larger score payloads fail in the browser before reaching Node.
  let capturedScoreSave = null;
  const largeSave = await runBootstrap(async (url, options = {}) => {
    const parsed = new URL(String(url), "https://league.example");
    const method = String(options.method || "GET").toUpperCase();
    const jsonResponse = value => ({
      ok: true, status: 200,
      headers: { get: () => "application/json" },
      json: async () => value
    });
    if (parsed.pathname === "/api/github/status" && method === "GET") {
      return jsonResponse({ configured: true, verified: true, build: "kf-athlete-archive-profile-link-20261224c-runtime-config", activeYear: 2027, statusYear: 2027 });
    }
    if (parsed.pathname === "/api/state" && method === "GET") {
      return jsonResponse({ state: {}, keyUpdatedAt: {}, savedAt: 0, activeYear: 2027, seasonYear: 2027, deferredKeys: ["kaiserFantasyScores"], scoreSummary: { updatedAt: 0, scoreCount: 0, teams: {}, athletesByName: {}, athletesById: {} } });
    }
    if (parsed.pathname === "/api/state/kaiserFantasyScores" && method === "PUT") {
      capturedScoreSave = options;
      return jsonResponse({ ok: true, applied: true, savedAt: Date.now(), storage: "GitHub", seasonYear: 2027 });
    }
    throw new Error(`Unexpected large-save test request: ${method} ${parsed.pathname}`);
  });
  assert.equal(largeSave.window.KFStorage?.mode, "server", "the large-save fixture should connect to the Node API first");
  const largeScores = Array.from({ length: 2500 }, (_, index) => ({
    id: `score-${index}`, athleteId: `athlete-${index % 80}`,
    event: `Grand Prix Round ${index % 24 + 1}`, details: "race-classification-and-scoring-record-".repeat(5)
  }));
  largeSave.window.KFStorage.write("kaiserFantasyScores", largeScores);
  await largeSave.window.KFStorage.flush();
  assert.ok(capturedScoreSave, "a large scoring array must be sent to the season-state PUT endpoint");
  assert.ok(Buffer.byteLength(capturedScoreSave.body, "utf8") > 64 * 1024, "the regression payload must exceed the browser keepalive body limit");
  assert.notEqual(capturedScoreSave.keepalive, true, "large league saves must not use fetch keepalive, which browsers reject above their small body quota");

  // Existing score history can exceed the browser's quota for a single
  // localStorage item. Scoring edits must still reach the server without
  // attempting to create the oversized scoped or compatibility mirror.
  const quotaValues = new Map();
  const quotaAttempts = [];
  const quotaStorage = {
    getItem(key) { return quotaValues.has(key) ? quotaValues.get(key) : null; },
    setItem(key, value) {
      if (String(key).includes("kaiserFantasyScores")) {
        quotaAttempts.push(String(key));
        throw new Error("QuotaExceededError: scoring history exceeded localStorage quota");
      }
      quotaValues.set(String(key), String(value));
    },
    removeItem(key) { quotaValues.delete(String(key)); }
  };
  let quotaSavePayload = null;
  let rejectFirstQuotaSave = true;
  const quotaSafe = await runBootstrap(async (url, options = {}) => {
    const parsed = new URL(String(url), "https://league.example");
    const method = String(options.method || "GET").toUpperCase();
    const json = value => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => value });
    if (parsed.pathname === "/api/github/status" && method === "GET") return json({ configured: true, verified: true, build: "kf-athlete-archive-profile-link-20261224c-runtime-config", activeYear: 2027, statusYear: 2027 });
    if (parsed.pathname === "/api/state" && method === "GET") return json({ state: {}, keyUpdatedAt: {}, savedAt: 0, activeYear: 2027, seasonYear: 2027 });
    if (parsed.pathname === "/api/state/kaiserFantasyScores" && method === "PUT") {
      if (rejectFirstQuotaSave) {
        rejectFirstQuotaSave = false;
        return { ok: false, status: 409, headers: { get: () => "application/json" }, json: async () => ({ error: "Simulated commit conflict; retry the edit." }) };
      }
      quotaSavePayload = JSON.parse(options.body);
      return json({ ok: true, applied: true, savedAt: Date.now(), storage: "GitHub", seasonYear: 2027 });
    }
    throw new Error(`Unexpected quota-safe storage request: ${method} ${parsed.pathname}`);
  }, quotaStorage);
  const beyondQuotaScores = Array.from({ length: 4200 }, (_, index) => ({
    id: `large-score-${index}`, riderName: `Athlete ${index % 200}`,
    event: `Season event ${index % 35}`, details: "historical-scoring-record-".repeat(12)
  }));
  await assert.rejects(quotaSafe.window.KFStorage.writeLarge("kaiserFantasyScores", beyondQuotaScores), /Simulated commit conflict/, "a failed direct save is surfaced to the scoring editor");
  assert.equal(quotaSafe.window.KFStorage.pendingWrites, 1, "the unsaved large scoring collection remains marked for retry after a server failure");
  assert.equal(quotaSafe.window.KFStorage.read("kaiserFantasyScores").length, beyondQuotaScores.length, "the complete failed edit remains available in the current page's working copy");
  await quotaSafe.window.KFStorage.writeLarge("kaiserFantasyScores", beyondQuotaScores);
  assert.ok(quotaSavePayload, "a scoring payload larger than the localStorage quota is still sent to the GitHub-backed API on retry");
  assert.equal(quotaSavePayload.value.length, beyondQuotaScores.length, "the full scoring collection is committed without truncation after retry");
  assert.deepEqual(Array.from(quotaSafe.window.KFStorage.read("kaiserFantasyScores"), row => row.id), Array.from(beyondQuotaScores, row => row.id), "the in-page scoring view reads the complete memory-backed saved collection");
  assert.deepEqual(quotaAttempts, [], "the scoring collection never attempts a localStorage setItem, avoiding the quota failure entirely");
  assert.equal(quotaSafe.window.KFStorage.pendingWrites, 0, "a confirmed large scoring retry clears its pending marker");

  console.log("Storage diagnostics tests passed: live GitHub and season-state verification, cached-state false-positive prevention, retries, cache-busting, large score-save payloads, localStorage-quota-safe scoring commits, on-demand history loading, and summary-triggered live score refreshes.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
