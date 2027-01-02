"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const zlib = require("node:zlib");
const { spawn } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const APP_SOURCE = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const SERVER_SOURCE = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
const BOOTSTRAP_SOURCE = fs.readFileSync(path.join(ROOT, "bootstrap.js"), "utf8");
const COMMISSIONER_HTML = fs.readFileSync(path.join(ROOT, "commissioner.html"), "utf8");
const DRAFT_HTML = fs.readFileSync(path.join(ROOT, "draft.html"), "utf8");
const REPO_PREFIX = "/repos/test-owner/test-league";
const ATHLETE_MODAL_SOURCE = APP_SOURCE.slice(APP_SOURCE.indexOf("function openAthleteDetail("), APP_SOURCE.indexOf("function athleteResultDateValue("));
assert.match(ATHLETE_MODAL_SOURCE, /athleteSeasonPoints\(a\)/, "the lightweight athlete popup displays current-season points");
assert.match(ATHLETE_MODAL_SOURCE, /View full athlete profile on Kaiser Motorsports Results Archive/, "the athlete popup links to the full Results Archive profile");
assert.doesNotMatch(ATHLETE_MODAL_SOURCE, /loadPublicAthleteHistory|Most Recent Scored Results|Career average|Career rounds scored|Career scored segments/, "the main-site athlete popup does not load cross-season career history");
assert.doesNotMatch(APP_SOURCE, /Previously Scored Results|Archived Season Results|No archived results have been published/, "old split result placeholders are removed from athlete profiles");
assert.doesNotMatch(APP_SOURCE, /Historical Workspace|Historical workspace/, "commissioner season selector and summary do not present a separate workspace lifecycle");
assert.match(APP_SOURCE, /· Archived/, "every non-current year is labeled as an archived season in the commissioner selector");
assert.match(COMMISSIONER_HTML, /Every year before the current season is an archived season/, "commissioner page explains that every prior year is an archived season");
assert.doesNotMatch(COMMISSIONER_HTML, /previous-year workspaces|full previous-season workspaces/i, "commissioner page does not describe a separate historical workspace state");
assert.match(DRAFT_HTML, />Draft<\/button>/, "the existing draft interface is available under the Draft tab");
assert.match(DRAFT_HTML, /Projected Draft Pick/, "draft page includes a separate Projected Draft Pick tab");
assert.match(DRAFT_HTML, /id="draftProjectionTable"/, "projected picks have a dedicated table container");
assert.match(DRAFT_HTML, /id="draftProjectionTimeline"/, "projected picks provide selectable scoring timelines");
assert.match(DRAFT_HTML, /Last 1 Year[\s\S]*Last 2 Years[\s\S]*Last 5 Years[\s\S]*All Time/, "projection timeline offers one-year, two-year, five-year, and all-time options");
assert.match(APP_SOURCE, /draftProjectionTimeline\(\)/, "projected picks refresh using the selected scoring timeline");
assert.match(APP_SOURCE, /timeline=\$\{encodeURIComponent\(timeline\)\}/, "projection requests send the selected timeline to the server");
assert.match(SERVER_SOURCE, /const projectionYear = activeYear > MIN_SEASON_YEAR \? activeYear - 1 : null/, "projection reference year is always the latest archived season, excluding the active year");
assert.match(SERVER_SOURCE, /timelineYears = timeline === "all"[\s\S]*projectionYear - Number\(timeline\) \+ 1/, "projection windows use the last N seasons ending in the latest archived year");
assert.doesNotMatch(SERVER_SOURCE, /KF_PROJECTION_REFERENCE_YEAR|currentVancouverYear/, "projection reference year never depends on the current calendar year or an override");
assert.match(DRAFT_HTML, /<option value="2" selected>Last 2 Years<\/option>/, "two-year projection is the default timeline");
assert.match(APP_SOURCE, /draftProjectionTimeline\(\)\{return \$(?:\("draftProjectionTimeline"\)|\("draftProjectionTimeline"\))\?\.value\|\|"2"\}/, "two-year projection is the client-side fallback");
assert.match(DRAFT_HTML, /rounds entered divided by rounds run/i, "projection view explains the attendance adjustment");
assert.match(DRAFT_HTML, /Overall SMX \(Supercross ×2 \+ SMX ×2 \+ Motocross ×1\)/, "projected draft offers the weighted Overall SMX option");
assert.match(APP_SOURCE, /api\/public\/draft-projections\?room=/, "the projection table loads room-specific averages from the public API");
assert.match(APP_SOURCE, /Number\(b\.projectedScore\|\|0\)-Number\(a\.projectedScore\|\|0\)/, "projected pick ranks athletes by attendance-adjusted projection score");
assert.match(APP_SOURCE, /\["Projected Pick Number","Athlete","Average Points \/ Round","Rounds Entered \/ Run","Adjusted Projection"\]/, "projected pick table shows average, participation and adjusted score");
assert.match(SERVER_SOURCE, /projectedScore: average \* participationRate/, "server weights per-round average by rounds-entered divided by rounds-run");
assert.match(SERVER_SOURCE, /calculateOverallSmxWeightedProjection/, "server exposes a weighted Overall SMX projection calculation");
assert.match(SERVER_SOURCE, /eligibleRunRounds = runRounds\.filter\(round => !round\.region[\s\S]*round\.region === "East\/West"/, "250SX Supercross denominators include East/West events for either coast");
assert.match(COMMISSIONER_HTML, /id="copyRiderSeries"/, "commissioner can select the athlete series to transfer");
assert.match(COMMISSIONER_HTML, /id="copyScheduleSeries"/, "commissioner can select the schedule series to transfer independently");
assert.match(COMMISSIONER_HTML, /id="copySingleAthlete"/, "commissioner can select one specific athlete from the source season");
assert.match(COMMISSIONER_HTML, /id="copySingleSeasonAthlete"/, "commissioner has a dedicated action to copy one athlete to the selected season");
assert.match(COMMISSIONER_HTML, /id="refreshSingleCopyAthletes"/, "commissioner can reload source-season athlete choices after changes");
assert.match(APP_SOURCE, /async function copyOneAthleteFromSeason/, "commissioner has an explicit single-athlete copy workflow");
assert.match(BOOTSTRAP_SOURCE, /async function getSeasonAthletes\(year\)/, "the storage bridge can load a season's athlete directory without switching the working season");
assert.match(BOOTSTRAP_SOURCE, /async function copySingleAthlete\(sourceYear, destinationYear, athlete\)/, "the storage bridge exposes a single-athlete copy action");
assert.match(SERVER_SOURCE, /url\.pathname === "\/api\/seasons\/copy-athlete"/, "the API provides an individual athlete copy endpoint");
assert.match(BOOTSTRAP_SOURCE, /riderSeries: filters\.riderSeries \|\| "all", scheduleSeries: filters\.scheduleSeries \|\| "all"/, "season copy sends independent athlete and schedule series filters");
assert.match(SERVER_SOURCE, /function athleteMatchesCopySeries/, "server filters athlete transfers using primary and secondary series affiliations");
assert.match(SERVER_SOURCE, /function eventMatchesCopySeries/, "server filters schedule transfers by event series");


function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve(server.address().port);
    });
  });
}
function close(server) {
  return new Promise(resolve => server.close(() => resolve()));
}
async function freePort() {
  const server = net.createServer();
  const port = await listen(server);
  await close(server);
  return port;
}
function jsonResponse(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(value));
}
function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); }
      catch (error) { reject(error); }
    });
    req.on("error", reject);
  });
}

function decodeStoredFile(raw) {
  const bytes = Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw || ""), "utf8");
  const decoded = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b ? zlib.gunzipSync(bytes) : bytes;
  return decoded.toString("utf8");
}
function parseStoredFile(raw) { return JSON.parse(decodeStoredFile(raw)); }

async function createFakeGithub(initialFiles) {
  const files = new Map(Object.entries(initialFiles).map(([file, value]) => [file, Buffer.from(JSON.stringify(value, null, 2), "utf8")]));
  let commitNumber = 0;
  const contentReadCounts = new Map();
  const contentWriteCounts = new Map();
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      const method = req.method.toUpperCase();
      if (url.pathname === REPO_PREFIX && method === "GET") return jsonResponse(res, 200, { default_branch: "main", private: true });
      if (url.pathname === `${REPO_PREFIX}/git/ref/heads/main` && method === "GET") return jsonResponse(res, 200, { ref: "refs/heads/main", object: { sha: "main-sha" } });
      if (url.pathname.startsWith(`${REPO_PREFIX}/contents/`)) {
        const filePath = decodeURIComponent(url.pathname.slice(`${REPO_PREFIX}/contents/`.length));
        if (method === "GET" && filePath === "league-data/seasons") {
          const prefix = `${filePath}/`;
          const entries = [...files.keys()].filter(candidate => candidate.startsWith(prefix) && !candidate.slice(prefix.length).includes("/"))
            .map(candidate => ({ name: candidate.slice(prefix.length), path: candidate, type: "file", size: Buffer.from(files.get(candidate) || "").length }));
          return jsonResponse(res, 200, entries);
        }
        if (method === "GET") {
          if (!files.has(filePath)) return jsonResponse(res, 404, { message: "Not Found" });
          contentReadCounts.set(filePath, (contentReadCounts.get(filePath) || 0) + 1);
          const raw = files.get(filePath);
          const body = parseStoredFile(raw);
          return jsonResponse(res, 200, {
            type: "file", encoding: "base64", content: Buffer.from(raw).toString("base64"),
            size: Buffer.byteLength(raw), sha: `file-sha-${filePath}`, commit: { sha: `commit-${commitNumber}`, html_url: `https://github.com/test-owner/test-league/commit/${commitNumber}`, committer: { date: new Date(body.savedAt || Date.now()).toISOString() } }
          });
        }
        if (method === "PUT") {
          const payload = await readRequestBody(req);
          const content = Buffer.from(payload.content || "", "base64");
          JSON.parse(decodeStoredFile(content)); // Reject anything that isn't valid JSON.
          files.set(filePath, content);
          contentWriteCounts.set(filePath, (contentWriteCounts.get(filePath) || 0) + 1);
          commitNumber += 1;
          return jsonResponse(res, 200, {
            content: { sha: `file-sha-${commitNumber}` },
            commit: { sha: `commit-sha-${commitNumber}`, html_url: `https://github.com/test-owner/test-league/commit/${commitNumber}`, committer: { date: new Date().toISOString() } }
          });
        }
      }
      return jsonResponse(res, 404, { message: `Unexpected fake GitHub request ${method} ${url.pathname}` });
    } catch (error) {
      return jsonResponse(res, 500, { message: error.message });
    }
  });
  const port = await listen(server);
  return { server, files, contentReadCounts, contentWriteCounts, url: `http://127.0.0.1:${port}` };
}

async function waitForHealth(baseUrl, child) {
  const deadline = Date.now() + 12000;
  let lastError;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Server exited before health check (code ${child.exitCode}).`);
    try {
      const response = await fetch(`${baseUrl}/healthz`, { cache: "no-store" });
      if (response.ok) return;
      lastError = new Error(`Health check returned HTTP ${response.status}`);
    } catch (error) { lastError = error; }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw lastError || new Error("Timed out waiting for the season server.");
}
async function api(baseUrl, route, options = {}, cookie = "") {
  const headers = { ...(options.headers || {}) };
  if (cookie) headers.cookie = cookie;
  if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  const response = await fetch(`${baseUrl}${route}`, { ...options, headers, cache: "no-store" });
  const body = await response.json().catch(() => ({}));
  return { response, body };
}

(async () => {
  const initialLegacy = {
    version: 1,
    state: {
      kaiserFantasyAthletes: [{ id: "rider-1", name: "Historic Racer", number: "21", class: "450", primarySeries: "450", secondarySeries: ["250"], secondaryNumbers: { "250": "109", "MotoGP": "12" }, raceTeam: "2027 Factory Team", manufacturer: "KTM" }],
      kaiserFantasyTeams: [{ key: "team-1", name: "Team One", owner: "League Owner", passwordHash: "team-password-hash", roster: [{ id: "rider-1", name: "Historic Racer", number: "21", class: "450", primarySeries: "450", raceTeam: "2027 Factory Team" }] }],
      kaiserFantasyScores: [
        { id: "score-1", riderId: "rider-1", riderName: "Historic Racer", riderClass: "450", series: "SMX", division: "450", event: "Anaheim 1", eventType: "Supercross", round: 1, scheduledEventId: "event-2027-1", seasonYear: 2027, place: 1, points: 20, teamName: "Team One", teamKey: "team-1", riderNumber: "21", riderRaceTeam: "2027 Factory Team", raceSize: 22, riderPointsLeaderAtScoring: true, riderSMXChampionAtScoring: false, riderTripleCrownChampionAtScoring: false, riderWorldChampionAtScoring: false, recordedAt: "2027-01-08T20:00:00.000Z" },
        { id: "score-2", riderId: "rider-1", riderName: "Historic Racer", riderClass: "450", series: "SMX", division: "450", event: "Anaheim 1", eventType: "Supercross", round: 1, scheduledEventId: "event-2027-1", seasonYear: 2027, place: 2, points: 15, teamName: "Team One", teamKey: "team-1", riderNumber: "21", riderRaceTeam: "2027 Factory Team", recordedAt: "2027-01-08T21:00:00.000Z" }
      ],
      kaiserFantasyTrades: [{ id: "trade-1", status: "pending" }],
      kaiserFantasyDraftState: { picks: [{ id: "pick-1" }] },
      kaiserFantasyDraftSettings: { SMX: { status: "Complete" } },
      kaiserFantasySchedule: [{ id: "event-2027-1", name: "Anaheim 1", date: "2027-01-08", endDate: "2027-01-08", series: "SMX", round: 1 }]
    },
    keyUpdatedAt: {}, savedAt: 1_800_000_000_000
  };
  const historical2025 = {
    version: 1, seasonYear: 2025, archived: true, archivedAt: "2025-12-01T00:00:00.000Z", savedAt: 1_765_000_000_000,
    state: {
      kaiserFantasyAthletes: [{ id: "rider-1", name: "Historic Racer", number: "12", class: "250", primarySeries: "250", raceTeam: "2025 Factory Team", manufacturer: "KTM" }],
      kaiserFantasyTeams: [],
      kaiserFantasyScores: [
        { id: "score-2025-1", riderId: "rider-1", riderName: "Historic Racer", riderClass: "250", series: "SMX", division: "250", event: "Anaheim 1", eventType: "Motocross", round: 1, scheduledEventId: "event-2025-1", seasonYear: 2025, scoringPhase: "Moto 1", place: 1, points: 12, teamName: "Team One", riderNumber: "12", riderRaceTeam: "2025 Factory Team", recordedAt: "2025-01-11T20:00:00.000Z" },
        { id: "score-2025-2", riderId: "rider-1", riderName: "Historic Racer", riderClass: "250", series: "SMX", division: "250", event: "Anaheim 1", eventType: "Motocross", round: 1, scheduledEventId: "event-2025-1", seasonYear: 2025, scoringPhase: "Moto 2", place: 2, points: 13, teamName: "Team One", riderNumber: "12", riderRaceTeam: "2025 Factory Team", recordedAt: "2025-01-11T21:00:00.000Z" }
      ],
      kaiserFantasyTrades: [], kaiserFantasyDraftState: { picks: [] }, kaiserFantasyDraftSettings: {},
      kaiserFantasySchedule: [{ id: "event-2025-1", name: "Anaheim 1", date: "2025-01-11", series: "SMX", round: 1 }]
    },
    keyUpdatedAt: {}
  };
  const historical2021 = {
    version: 1, seasonYear: 2021, archived: true, archivedAt: "2021-12-01T00:00:00.000Z", savedAt: 1_640_000_000_000,
    state: {
      kaiserFantasyAthletes: [{ id: "old-long-career-id", name: "Long Career Racer", number: "3", class: "450", primarySeries: "450" }],
      kaiserFantasyTeams: [],
      kaiserFantasyScores: [
        { id: "score-2021-long-career", riderId: "old-long-career-id", riderName: "Long Career Racer", riderClass: "450", series: "SMX", division: "450", event: "Anaheim 1", eventType: "Supercross", round: 1, scheduledEventId: "event-2021-1", seasonYear: 2021, place: 1, points: 1, recordedAt: "2021-01-08T20:00:00.000Z" }
      ],
      kaiserFantasyTrades: [], kaiserFantasyDraftState: { picks: [] }, kaiserFantasyDraftSettings: {},
      kaiserFantasySchedule: [{ id: "event-2021-1", name: "Anaheim 1", date: "2021-01-08", series: "SMX", round: 1 }]
    },
    keyUpdatedAt: {}
  };
  const future2029 = {
    version: 1, seasonYear: 2029, archived: false, savedAt: 1_830_000_000_000,
    state: {
      kaiserFantasyAthletes: [{ id: "future-rider-2029", name: "Future Season Rider", number: "77", class: "450", primarySeries: "450", secondarySeries: ["250"], secondaryNumbers: { "250": "177" }, raceTeam: "Future Factory Team", manufacturer: "Yamaha", nationality: "NZ" }],
      kaiserFantasyTeams: [], kaiserFantasyScores: [], kaiserFantasyTrades: [],
      kaiserFantasyDraftState: { picks: [] }, kaiserFantasyDraftSettings: {}, kaiserFantasySchedule: []
    }, keyUpdatedAt: {}
  };
  const initialSeasonIndex = { version: 1, activeYear: 2027, seasons: {
    "2021": { year: 2021, status: "archived", archived: true, archivedAt: "2021-12-01T00:00:00.000Z" },
    "2025": { year: 2025, status: "archived", archived: true, archivedAt: "2025-12-01T00:00:00.000Z" },
    // Simulate a pre-existing historical workspace from the older application.
    // The new app must normalize it into the same archived-season state.
    "2026": { year: 2026, status: "workspace", archived: false },
    "2027": { year: 2027, status: "current", archived: false }
  } };
  const fakeGithub = await createFakeGithub({
    "league-data/league-data.json": initialLegacy,
    "league-data/season-index.json": initialSeasonIndex,
    "league-data/seasons/2025.json": historical2025,
    "league-data/seasons/2021.json": historical2021,
    // This future season file is intentionally absent from the season index;
    // all-season lookup must discover it by listing the season directory.
    "league-data/seasons/2029.json": future2029
  });
  const appPort = await freePort();
  const baseUrl = `http://127.0.0.1:${appPort}`;
  const child = spawn(process.execPath, [path.join(ROOT, "server.js")], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(appPort), HOST: "127.0.0.1", NODE_ENV: "test",
      GITHUB_API_BASE_URL: fakeGithub.url,
      GITHUB_TOKEN: "test-github-token", GITHUB_REPOSITORY: "test-owner/test-league", GITHUB_BRANCH: "main",
      GITHUB_DATA_PATH: "league-data/league-data.json", GITHUB_SEASON_DIRECTORY: "league-data/seasons",
      GITHUB_SEASON_INDEX_PATH: "league-data/season-index.json", GITHUB_BACKUP_PASSWORD: "manual-backup-password",
      COMMISSIONER_PASSWORD: "commissioner-test-password", COMMISSIONER_SESSION_SECRET: "integration-test-session-secret",
      KF_ACTIVE_SEASON: "2027"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let childOutput = "";
  child.stdout.on("data", chunk => { childOutput += chunk.toString(); });
  child.stderr.on("data", chunk => { childOutput += chunk.toString(); });

  try {
    await waitForHealth(baseUrl, child);
    const expectedStorageBuild = "kf-rider-profile-image-20261227f";
    const healthResponse = await fetch(`${baseUrl}/healthz`, { cache: "no-store" });
    const healthBody = await healthResponse.json();
    assert.equal(healthBody.build, expectedStorageBuild, "healthz must report the same build that the browser expects");
    let liveStatus = await api(baseUrl, "/api/github/status?year=2027");
    assert.equal(liveStatus.response.status, 200, liveStatus.body.error || "the live GitHub status endpoint should respond");
    assert.equal(liveStatus.body.build, healthBody.build, "GitHub live-status and healthz build identifiers must match exactly");
    let result = await api(baseUrl, "/api/seasons/meta");
    assert.equal(result.response.status, 200);
    assert.equal(result.body.minYear, 2010, "the commissioner season range begins at 2010");
    assert.equal(result.body.activeYear, 2027);
    assert.equal(result.body.seasons["2026"].status, "archived", "legacy historical workspaces are normalized to archived seasons in the season selector");
    assert.equal(result.body.seasons["2026"].archived, true);
    const normalizedIndex = parseStoredFile(fakeGithub.files.get("league-data/season-index.json"));
    assert.equal(normalizedIndex.seasons["2026"].status, "archived", "legacy workspace metadata is normalized in GitHub");
    assert.equal(normalizedIndex.seasons["2026"].archived, true);

    result = await api(baseUrl, "/api/state");
    assert.equal(result.response.status, 200);
    assert.equal(result.body.activeYear, 2027);
    assert.equal(result.body.state.kaiserFantasyAthletes[0].number, "21");
    // Public pages load compact team/athlete scoring totals, not the full race ledger.
    result = await api(baseUrl, "/api/state?excludeScores=1");
    assert.equal(result.response.status, 200);
    assert.ok(!Object.prototype.hasOwnProperty.call(result.body.state, "kaiserFantasyScores"), "the lightweight season response omits the large scoring collection");
    assert.deepEqual(result.body.deferredKeys, ["kaiserFantasyScores"], "the client is told which data category can be fetched on demand");
    assert.equal(result.body.scoreSummary.teams["team-1"].total, 35, "the compact summary retains the full team point total");
    assert.equal(result.body.scoreSummary.teams["team-1"].bySeries.SMX, 35, "the compact summary preserves per-series standings");
    assert.deepEqual(result.body.scoreSummary.athletesByName.historicracer, { points: 35, count: 2 }, "the compact summary preserves athlete points and scored-record presence");
    result = await api(baseUrl, "/api/state/kaiserFantasyScores");
    assert.equal(result.response.status, 200);
    assert.equal(result.body.value.length, 2, "the full scoring ledger remains available through its dedicated on-demand endpoint");
    assert.equal(result.body.exists, true);
    assert.ok(fakeGithub.files.has("league-data/seasons/2027.json.gz"), "legacy single-file data is migrated to the active year's compressed dedicated file");
    assert.ok(fakeGithub.files.has("league-data/season-index.json"), "the season index is persisted separately");

    result = await api(baseUrl, "/api/state?year=2026");
    assert.equal(result.response.status, 401, "public users cannot read a previous season workspace");

    result = await api(baseUrl, "/api/commissioner/login", { method: "POST", body: JSON.stringify({ password: "commissioner-test-password" }) });
    assert.equal(result.response.status, 200, result.body.error || "commissioner login should succeed");
    const cookie = String(result.response.headers.get("set-cookie") || "").split(";")[0];
    assert.match(cookie, /^kf_commissioner_session=/);

    result = await api(baseUrl, "/api/commissioner/batch-athlete-history", {
      method: "POST", body: JSON.stringify({ year: 2027, riders: [
        { name: "Future Season Rider", number: "5", division: "450" },
        { name: "Historic Racer", number: "12", division: "250" }
      ] })
    }, cookie);
    assert.equal(result.response.status, 200, result.body.error || "batch lookup should scan all available season files");
    assert.ok(result.body.sourceYears.includes(2029), "batch lookup searches a later season file, even when it is not listed in the season index");
    assert.ok(result.body.sourceYears.includes(2025), "batch lookup continues to search earlier season files");
    assert.ok(!result.body.sourceYears.includes(2027), "the selected destination season is excluded from cross-season profile lookup");
    const futureMatch = result.body.results.find(item => item.name === "Future Season Rider");
    assert.equal(futureMatch.found, true, "a rider found only in a later season is available for current-season profile restoration");
    assert.equal(futureMatch.sourceYear, 2029, "later-season matches report their source season");
    assert.equal(futureMatch.athlete.raceTeam, "Future Factory Team", "later-season profile details are supplied to the batch editor");

    result = await api(baseUrl, "/api/state?year=2026", {}, cookie);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.archived, true, "a previously-created workspace behaves exactly like an archived season");
    assert.equal(result.body.status, "archived");
    assert.deepEqual(result.body.state.kaiserFantasyScores, [], "a new historical season does not inherit current-year points");

    result = await api(baseUrl, "/api/seasons/copy", {
      method: "POST", body: JSON.stringify({ sourceYear: 2027, destinationYear: 2026, parts: ["riders", "schedule"] })
    }, cookie);
    assert.equal(result.response.status, 200, result.body.error || "copying riders and schedule should succeed");
    assert.equal(result.body.riderCount, 1);
    assert.equal(result.body.scheduleCount, 1);

    const edited2026Athlete = { ...initialLegacy.state.kaiserFantasyAthletes[0], number: "99", raceTeam: "2026 Independent Team" };
    const edited2026Team = { ...initialLegacy.state.kaiserFantasyTeams[0], roster: initialLegacy.state.kaiserFantasyTeams[0].roster.map(rider => ({ ...rider, number: "99", raceTeam: "2026 Independent Team" })) };
    const stateOverlayPath = "league-data/seasons/2026-state-overrides.json.gz";
    const stateOverlayWritesBeforeEntityEdit = fakeGithub.contentWriteCounts.get(stateOverlayPath) || 0;
    result = await api(baseUrl, "/api/state/entities?year=2026", {
      method: "PUT", body: JSON.stringify({ patches: [
        { key: "kaiserFantasyAthletes", id: "rider-1", value: edited2026Athlete },
        { key: "kaiserFantasyAthletes", id: "rider-2", value: { id: "rider-2", name: "Second Historic Racer", number: "12", class: "250", primarySeries: "250" } },
        { key: "kaiserFantasyTeams", id: "team-1", value: edited2026Team }
      ], updatedAt: Date.now() })
    }, cookie);
    assert.equal(result.response.status, 200, result.body.error || "single-athlete and affected team-roster edits save through the targeted endpoint");
    assert.equal(result.body.updatedRecords, 3, "the targeted update records multiple athletes and the affected fantasy team in one request");
    assert.equal(fakeGithub.contentWriteCounts.get(stateOverlayPath) || 0, stateOverlayWritesBeforeEntityEdit + 1, "the athlete profile and roster copy are committed together in one GitHub write");
    const season2026Path = "league-data/seasons/2026.json.gz";
    const season2026 = parseStoredFile(fakeGithub.files.get(season2026Path));
    const season2026StateOverlay = parseStoredFile(fakeGithub.files.get(stateOverlayPath));
    assert.equal(season2026.state.kaiserFantasyAthletes[0].number, "21", "a small profile edit does not rewrite the full archived season file");
    assert.equal(season2026StateOverlay.state.kaiserFantasyAthletes, undefined, "an individual athlete edit does not duplicate the complete athlete directory in the overlay");
    assert.equal(season2026StateOverlay.entityUpserts["kaiserFantasyAthletes::rider-1"].value.number, "99", "the athlete is stored as one compact record patch");
    assert.equal(season2026StateOverlay.entityUpserts["kaiserFantasyAthletes::rider-2"].value.name, "Second Historic Racer", "multiple entity patches for the same collection are retained in one commit");
    assert.equal(season2026StateOverlay.entityUpserts["kaiserFantasyTeams::team-1"].value.roster[0].number, "99", "the updated fantasy-team roster copy is stored in the same compact patch commit");
    assert.equal(season2026.archived, true, "the saved historical base season carries the archived flag");
    assert.equal(season2026.state.kaiserFantasySchedule[0].date, "2026-01-08", "schedule dates are shifted to the destination season");
    const readsBeforeResultSave = fakeGithub.contentReadCounts.get(season2026Path) || 0;
    const writesBeforeResultSave = fakeGithub.contentWriteCounts.get(season2026Path) || 0;
    const scoreOverlayPath = "league-data/seasons/2026-scores-overrides.json.gz";
    const scoreOverlayWritesBefore = fakeGithub.contentWriteCounts.get(scoreOverlayPath) || 0;

    result = await api(baseUrl, "/api/scoring/result-group?year=2026", {
      method: "PUT", body: JSON.stringify({ replaceGroupKey: "", records: [{ id: "score-2026-1", resultGroupId: "result-2026-anaheim-1", riderId: "rider-1", riderName: "Historic Racer", riderClass: "450", series: "SMX", division: "450", event: "Anaheim 1", eventType: "Supercross", round: 1, eventDate: "2026-01-08", seasonYear: 2026, place: 1, points: 18, teamName: "Team One", riderNumber: "99", riderRaceTeam: "2026 Independent Team", recordedAt: "2026-01-08T20:00:00.000Z" }], updatedAt: Date.now() })
    }, cookie);
    assert.equal(result.response.status, 200, result.body.error || "commissioner can save a single scoring group in any archived season");
    assert.equal(result.body.updatedRecords, 1, "only the submitted event-group row is sent to the server");
    assert.equal(fakeGithub.contentReadCounts.get(season2026Path) || 0, readsBeforeResultSave, "saving an already-loaded result does not redownload the full season file");
    assert.equal(fakeGithub.contentWriteCounts.get(season2026Path) || 0, writesBeforeResultSave, "a single result save does not rewrite the full season file");
    assert.equal(fakeGithub.contentWriteCounts.get(scoreOverlayPath) || 0, scoreOverlayWritesBefore + 1, "a single result save commits one compact score-delta file");
    const scoreOverlay = parseStoredFile(fakeGithub.files.get(scoreOverlayPath));
    assert.equal(scoreOverlay.state.kaiserFantasyScores, undefined, "the score overlay does not duplicate the complete scoring ledger");
    assert.equal(scoreOverlay.scoreUpserts["id:score-2026-1"].points, 18, "the compact score overlay contains the new result record");
    result = await api(baseUrl, "/api/state/kaiserFantasyAthletes?year=2026", {}, cookie);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.value[0].number, "99", "the state API merges the compact athlete-record patch transparently");
    result = await api(baseUrl, "/api/state/kaiserFantasyTeams?year=2026", {}, cookie);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.value[0].roster[0].number, "99", "the teams API merges the corresponding roster-copy patch transparently");
    result = await api(baseUrl, "/api/state/kaiserFantasyScores?year=2026", {}, cookie);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.value.length, 1, "the scores API merges compact score deltas transparently");
    assert.equal(result.body.value[0].points, 18);
    const updatedScoringRecord = { ...result.body.value[0], points: 23, riderRaceTeam: "Updated Historic Team" };
    result = await api(baseUrl, "/api/scoring/result-group?year=2026", {
      method: "PUT", body: JSON.stringify({ replaceGroupKey: "id:result-2026-anaheim-1", records: [updatedScoringRecord], updatedAt: Date.now() })
    }, cookie);
    assert.equal(result.response.status, 200, result.body.error || "editing a scored group updates it without resubmitting the full ledger");
    result = await api(baseUrl, "/api/state/kaiserFantasyScores?year=2026", {}, cookie);
    assert.equal(result.body.value.length, 1, "editing a group replaces its old records rather than duplicating them");
    assert.equal(result.body.value[0].points, 23, "the targeted group edit applies the updated points");
    assert.equal(result.body.value[0].riderRaceTeam, "Updated Historic Team", "the targeted group edit applies the changed record fields");
    const historicalCorrection = { ...result.body.value[0], riderRaceTeam: "Corrected Archive Team", riderNumber: "77" };
    result = await api(baseUrl, "/api/scoring/records?year=2026", {
      method: "PUT", body: JSON.stringify({ records: [historicalCorrection], updatedAt: Date.now() })
    }, cookie);
    assert.equal(result.response.status, 200, result.body.error || "historical corrections can save only the changed scoring rows");
    assert.equal(result.body.updatedRecords, 1, "the historical correction endpoint stores only the selected record");
    result = await api(baseUrl, "/api/state/kaiserFantasyScores?year=2026", {}, cookie);
    assert.equal(result.body.value[0].riderRaceTeam, "Corrected Archive Team", "the targeted historical correction persists its changed team attribution");
    assert.equal(result.body.value[0].riderNumber, "77", "the targeted historical correction persists its changed rider number");
    assert.equal(result.body.value[0].points, 23, "historical attribution corrections leave saved scoring points unchanged");

    result = await api(baseUrl, "/api/state?year=2026");
    assert.equal(result.response.status, 401, "previous-year workspace reads remain commissioner-only after a separate year is created");
    result = await api(baseUrl, "/api/state?year=2027", {}, cookie);
    assert.equal(result.response.status, 200);
    assert.equal(result.body.state.kaiserFantasyAthletes[0].number, "21", "editing a previous year does not change the current season rider number");
    assert.equal(result.body.state.kaiserFantasyAthletes[0].raceTeam, "2027 Factory Team");

    // Create a separate archived source year covering all series and a secondary-series athlete.
    const transferSourceState = {
      kaiserFantasyAthletes: [
        { id: "transfer-smx", name: "Transfer SMX Rider", number: "7", class: "250", primarySeries: "250", secondarySeries: [], raceTeam: "SMX Team", manufacturer: "KTM" },
        { id: "transfer-f1", name: "Transfer F1 Driver", number: "44", class: "F1", primarySeries: "F1", secondarySeries: [], raceTeam: "F1 Team", manufacturer: "Mercedes" },
        { id: "transfer-motogp", name: "Transfer MotoGP Rider", number: "93", class: "MotoGP", primarySeries: "MotoGP", secondarySeries: [], raceTeam: "MotoGP Team", manufacturer: "Ducati" },
        { id: "transfer-secondary-f1", name: "Multi Series Driver", number: "8", class: "450", primarySeries: "450", secondarySeries: ["F1"], raceTeam: "Dual Series Team", manufacturer: "Honda" },
        { id: "transfer-mxon", name: "MXON Entry", number: "9", class: "MX2", primarySeries: "MX2", secondarySeries: ["MXON MXGP"], raceTeam: "MXGP Team", manufacturer: "KTM" }
      ],
      kaiserFantasyTeams: [], kaiserFantasyScores: [], kaiserFantasyTrades: [],
      kaiserFantasyDraftState: { picks: [] }, kaiserFantasyDraftSettings: {},
      kaiserFantasySchedule: [
        { id: "transfer-event-smx", name: "Transfer Supercross", date: "2024-01-06", series: "SMX", round: 1 },
        { id: "transfer-event-f1", name: "Transfer Grand Prix", date: "2024-03-10", series: "F1", round: 1 },
        { id: "transfer-event-motogp", name: "Transfer MotoGP GP", date: "2024-04-14", series: "MotoGP", round: 1 },
        { id: "transfer-event-mxon", name: "Transfer MXON", date: "2024-09-29", series: "MXON", round: 1 }
      ]
    };
    result = await api(baseUrl, "/api/state?year=2024", { method: "PUT", body: JSON.stringify({ state: transferSourceState, updatedAt: Date.now() }) }, cookie);
    assert.equal(result.response.status, 200, result.body.error || "the source season for series-specific transfers should save");

    result = await api(baseUrl, "/api/seasons/athletes?year=2024");
    assert.equal(result.response.status, 401, "source-season athlete directories are commissioner-only");
    result = await api(baseUrl, "/api/seasons/athletes?year=2024", {}, cookie);
    assert.equal(result.response.status, 200, result.body.error || "commissioner can load only the athlete directory from a source season");
    assert.equal(result.body.athletes.length, 5, "the source selector receives the complete athlete list without the scoring ledger");
    const singleSourceAthlete = result.body.athletes.find(athlete => athlete.id === "transfer-secondary-f1");
    assert.ok(singleSourceAthlete, "the source list includes the selected multi-series athlete");
    assert.deepEqual(singleSourceAthlete.secondarySeries, ["F1"], "the source selector includes secondary affiliations for display and selection");

    result = await api(baseUrl, "/api/state/kaiserFantasyTeams?year=2026", {
      method: "PUT", body: JSON.stringify({ value: [{ key: "copy-target-team", name: "Copy Target Team", roster: [
        { id: "destination-old-id", name: "Multi Series Driver", number: "88", class: "450", primarySeries: "450", raceTeam: "Old Destination Team", manufacturer: "Old Brand" }
      ] }], updatedAt: Date.now() })
    }, cookie);
    assert.equal(result.response.status, 200, result.body.error || "destination roster fixture should save before a single athlete copy");

    result = await api(baseUrl, "/api/seasons/copy-athlete", {
      method: "POST", body: JSON.stringify({
        sourceYear: 2024, destinationYear: 2026, sourceAthleteIndex: singleSourceAthlete.index,
        expectedId: singleSourceAthlete.id, expectedName: singleSourceAthlete.name,
        expectedPrimarySeries: singleSourceAthlete.primarySeries
      })
    }, cookie);
    assert.equal(result.response.status, 200, result.body.error || "commissioner can copy one selected athlete between seasons");
    assert.equal(result.body.copiedCount, 1, "the individual copy reports exactly one copied athlete");
    assert.equal(result.body.replacedExisting, false, "a previously absent destination athlete is added instead of replacing the directory");
    assert.equal(result.body.updatedRosterCopies, 1, "matching destination roster copies are updated without assigning new fantasy teams");
    result = await api(baseUrl, "/api/state?year=2026", {}, cookie);
    const afterSingleAthleteCopy = result.body.state;
    const copiedSingleAthlete = afterSingleAthleteCopy.kaiserFantasyAthletes.find(athlete => athlete.id === "transfer-secondary-f1");
    assert.ok(copiedSingleAthlete, "the selected athlete profile exists in the destination directory");
    assert.deepEqual(copiedSingleAthlete.secondarySeries, ["F1"], "the copied profile retains its secondary-series affiliations");
    assert.equal(afterSingleAthleteCopy.kaiserFantasyAthletes.filter(athlete => athlete.id === "transfer-secondary-f1").length, 1, "copying one athlete never creates duplicate profiles");
    assert.ok(!afterSingleAthleteCopy.kaiserFantasyAthletes.some(athlete => athlete.id === "transfer-smx" || athlete.id === "transfer-f1" || athlete.id === "transfer-motogp" || athlete.id === "transfer-mxon"), "other source-season athletes are not copied");
    const copiedRosterEntry = afterSingleAthleteCopy.kaiserFantasyTeams.find(team => team.key === "copy-target-team").roster[0];
    assert.equal(copiedRosterEntry.id, "transfer-secondary-f1", "a matching destination roster copy receives the source profile identity");
    assert.equal(copiedRosterEntry.raceTeam, "Dual Series Team", "matching roster copies receive the copied profile fields");
    assert.equal(result.body.keyUpdatedAt.kaiserFantasyAthletes > 0, true, "the destination athlete key receives an update stamp for an open browser cache");
    assert.equal(result.body.keyUpdatedAt.kaiserFantasyTeams > 0, true, "updated destination roster copies receive a team-key update stamp");
    assert.equal(afterSingleAthleteCopy.kaiserFantasyScores.length, 1, "copying an athlete does not copy or rewrite destination scoring history");
    result = await api(baseUrl, "/api/state?year=2024", {}, cookie);
    assert.equal(result.body.state.kaiserFantasyAthletes.length, 5, "the source season remains unchanged after an individual copy");

    result = await api(baseUrl, "/api/seasons/copy-athlete", {
      method: "POST", body: JSON.stringify({
        sourceYear: 2024, destinationYear: 2026, sourceAthleteIndex: singleSourceAthlete.index,
        expectedId: singleSourceAthlete.id, expectedName: singleSourceAthlete.name,
        expectedPrimarySeries: singleSourceAthlete.primarySeries
      })
    }, cookie);
    assert.equal(result.response.status, 200, "repeating a single-athlete copy updates the existing profile safely");
    assert.equal(result.body.replacedExisting, true, "a repeated transfer updates the existing athlete rather than appending another profile");
    result = await api(baseUrl, "/api/state?year=2026", {}, cookie);
    assert.equal(result.body.state.kaiserFantasyAthletes.filter(athlete => athlete.id === "transfer-secondary-f1").length, 1, "repeating an individual copy does not duplicate the destination athlete");

    result = await api(baseUrl, "/api/seasons/copy-athlete", {
      method: "POST", body: JSON.stringify({
        sourceYear: 2024, destinationYear: 2026, sourceAthleteIndex: singleSourceAthlete.index,
        expectedId: singleSourceAthlete.id, expectedName: "Stale Edited Name",
        expectedPrimarySeries: singleSourceAthlete.primarySeries
      })
    }, cookie);
    assert.equal(result.response.status, 409, "a stale athlete selection cannot copy a different row after the source directory changes");
    result = await api(baseUrl, "/api/state/kaiserFantasySchedule?year=2026", {
      method: "PUT", body: JSON.stringify({ value: [
        { id: "event-2026-1", name: "Anaheim 1", date: "2026-01-08", endDate: "2026-01-08", series: "SMX", round: 1 },
        { id: "old-destination-f1", name: "Old Destination GP", date: "2026-03-01", series: "F1", round: 1 }
      ], updatedAt: Date.now() })
    }, cookie);
    assert.equal(result.response.status, 200, result.body.error || "destination schedule setup for series transfer should save");

    result = await api(baseUrl, "/api/seasons/copy", {
      method: "POST", body: JSON.stringify({ sourceYear: 2024, destinationYear: 2026, parts: ["riders"], riderSeries: "F1" })
    }, cookie);
    assert.equal(result.response.status, 200, result.body.error || "F1-only athlete copy should succeed");
    assert.equal(result.body.copiedRiderCount, 2, "F1 copy includes primary F1 riders and riders with F1 as a secondary affiliation");
    result = await api(baseUrl, "/api/state?year=2026", {}, cookie);
    const afterF1Copy = result.body.state.kaiserFantasyAthletes;
    assert.ok(afterF1Copy.some(rider => rider.id === "transfer-f1"));
    assert.ok(afterF1Copy.some(rider => rider.id === "transfer-secondary-f1"));
    assert.ok(afterF1Copy.some(rider => rider.id === "rider-1"), "F1-only athlete copy preserves destination SMX athletes");
    assert.ok(!afterF1Copy.some(rider => rider.id === "transfer-motogp" || rider.id === "transfer-smx"), "F1-only athlete copy excludes unrelated series");

    result = await api(baseUrl, "/api/seasons/copy", {
      method: "POST", body: JSON.stringify({ sourceYear: 2024, destinationYear: 2026, parts: ["riders"], riderSeries: "MotoGP" })
    }, cookie);
    assert.equal(result.response.status, 200, result.body.error || "MotoGP-only athlete copy should succeed");
    assert.equal(result.body.copiedRiderCount, 1);
    result = await api(baseUrl, "/api/state?year=2026", {}, cookie);
    const afterMotoGPCopy = result.body.state.kaiserFantasyAthletes;
    assert.ok(afterMotoGPCopy.some(rider => rider.id === "transfer-f1"), "copying MotoGP after F1 does not remove F1 athletes");
    assert.ok(afterMotoGPCopy.some(rider => rider.id === "transfer-motogp"));
    assert.ok(afterMotoGPCopy.some(rider => rider.id === "rider-1"), "series-specific transfers preserve the pre-existing destination roster directory");
    assert.ok(!afterMotoGPCopy.some(rider => rider.id === "transfer-smx"));

    result = await api(baseUrl, "/api/seasons/copy", {
      method: "POST", body: JSON.stringify({ sourceYear: 2024, destinationYear: 2026, parts: ["schedule"], scheduleSeries: "F1" })
    }, cookie);
    assert.equal(result.response.status, 200, result.body.error || "F1-only schedule copy should succeed");
    assert.equal(result.body.copiedScheduleCount, 1);
    result = await api(baseUrl, "/api/state?year=2026", {}, cookie);
    const afterF1ScheduleCopy = result.body.state.kaiserFantasySchedule;
    assert.ok(afterF1ScheduleCopy.some(event => event.series === "SMX" && event.name === "Anaheim 1"), "F1 schedule copy preserves destination SMX events");
    assert.ok(afterF1ScheduleCopy.some(event => event.series === "F1" && event.name === "Transfer Grand Prix" && event.date === "2026-03-10"));
    assert.ok(!afterF1ScheduleCopy.some(event => event.id === "old-destination-f1"), "F1 schedule transfer replaces old destination F1 events");
    assert.ok(!afterF1ScheduleCopy.some(event => event.series === "MotoGP"));

    result = await api(baseUrl, "/api/seasons/copy", {
      method: "POST", body: JSON.stringify({ sourceYear: 2024, destinationYear: 2026, parts: ["schedule"], scheduleSeries: "MotoGP" })
    }, cookie);
    assert.equal(result.response.status, 200, result.body.error || "MotoGP-only schedule copy should succeed");
    assert.equal(result.body.copiedScheduleCount, 1);
    result = await api(baseUrl, "/api/state?year=2026", {}, cookie);
    const afterMotoGPScheduleCopy = result.body.state.kaiserFantasySchedule;
    assert.ok(afterMotoGPScheduleCopy.some(event => event.series === "F1" && event.name === "Transfer Grand Prix"), "copying MotoGP schedule preserves already-copied F1 events");
    assert.ok(afterMotoGPScheduleCopy.some(event => event.series === "MotoGP" && event.name === "Transfer MotoGP GP" && event.date === "2026-04-14"));
    assert.ok(afterMotoGPScheduleCopy.some(event => event.series === "SMX" && event.name === "Anaheim 1"));

    result = await api(baseUrl, "/api/public/athlete-history?riderId=rider-1&name=Historic%20Racer&class=450");
    assert.equal(result.response.status, 200);
    assert.deepEqual(result.body.seasons.map(season => season.year), [2027, 2026, 2025], "public profile history includes active and all archived seasons, including years previously labeled historical workspaces");
    assert.equal(result.body.career.totalPoints, 83, "career history reflects the revised archived scoring group across active and archived season files");
    assert.equal(result.body.career.rounds, 3, "career rounds accumulate across every season while multiple motos within each event count once");
    assert.equal(result.body.career.average, 83 / 3, "career average is total points across active and archived seasons divided by unique event rounds across those seasons");
    assert.equal(result.body.career.currentSeasonPoints, 35, "current-season points remain separately identifiable and do not include archived points");
    assert.equal(result.body.career.averages.length, 2, "career averages retain separate series/class buckets when a rider changes class between seasons");
    const average250 = result.body.career.averages.find(item => item.division === "250");
    const average450 = result.body.career.averages.find(item => item.division === "450");
    assert.deepEqual([average250.total, average250.rounds, average250.average], [25, 1, 25]);
    assert.deepEqual([average450.total, average450.rounds, average450.average], [58, 2, 29]);
    assert.equal(result.body.records[0].seasonYear, 2027, "combined results are ordered newest event first");
    assert.equal(result.body.records[0].eventDate, "2027-01-08", "older scoring records can derive race dates from that season's schedule");
    assert.equal(result.body.records[0].raceSize, 22, "public historical results expose the saved race field size");
    assert.equal(result.body.records[0].riderPointsLeaderAtScoring, true, "public historical results retain the points-leader plate snapshot");
    assert.equal(result.body.records[0].riderSMXChampionAtScoring, false);
    assert.equal(result.body.records[0].riderTripleCrownChampionAtScoring, false);
    assert.equal(result.body.records[0].riderWorldChampionAtScoring, false);
    assert.equal(result.body.records.find(record => record.seasonYear === 2025).eventDate, "2025-01-11");
    assert.equal(result.body.records.find(record => record.seasonYear === 2025).division, "250", "career history follows the same rider across a class change");
    assert.equal(result.body.records.find(record => record.seasonYear === 2025).riderNumber, "12", "historical number is retained on old score records");
    assert.equal(result.body.records.find(record => record.seasonYear === 2025).riderRaceTeam, "2025 Factory Team", "historical race team is retained on old score records");

    const projectionSchedule = [
      ...Array.from({ length: 7 }, (_, index) => ({ id: `sx-west-${index + 1}`, name: `West Round ${index + 1}`, series: "SMX", eventType: "Supercross", eventTypeDetail: "West", round: index + 1, date: new Date(Date.UTC(2026, 0, 10 + index)).toISOString().slice(0, 10) })),
      ...Array.from({ length: 8 }, (_, index) => ({ id: `sx-east-${index + 1}`, name: `East Round ${index + 1}`, series: "SMX", eventType: "Supercross", eventTypeDetail: "East", round: index + 8, date: new Date(Date.UTC(2026, 0, 17 + index)).toISOString().slice(0, 10) })),
      ...Array.from({ length: 2 }, (_, index) => ({ id: `sx-east-west-${index + 1}`, name: `East West Round ${index + 1}`, series: "SMX", eventType: "Supercross", eventTypeDetail: "East/West", round: index + 16, date: new Date(Date.UTC(2026, 0, 25 + index)).toISOString().slice(0, 10) })),
      { id: "smx-playoff-1", name: "SMX Playoff 1", series: "SMX", eventType: "SMX", eventTypeDetail: "Playoffs", round: 1, date: "2026-09-12" },
      { id: "mx-hangtown-1", name: "Hangtown", series: "SMX", eventType: "Motocross", eventTypeDetail: "Motocross", round: 1, date: "2026-05-16" }
    ];
    const projectionScores = [
      { id: "score-2026-1", riderId: "rider-1", riderName: "Historic Racer", riderClass: "450", series: "SMX", division: "450", event: "West Round 1", eventType: "Supercross", round: 1, scheduledEventId: "sx-west-1", eventDate: "2026-01-10", seasonYear: 2026, place: 1, points: 18, teamName: "Team One", riderNumber: "99", riderRaceTeam: "2026 Independent Team", recordedAt: "2026-01-10T20:00:00.000Z" },
      { id: "score-2026-motocross-1", riderId: "rider-1", riderName: "Historic Racer", riderClass: "450", series: "SMX", division: "450", event: "Hangtown", eventType: "Motocross", round: 2, scheduledEventId: "mx-hangtown-1", eventDate: "2026-05-16", seasonYear: 2026, place: 1, points: 25, teamName: "Team One", riderNumber: "99", riderRaceTeam: "2026 Independent Team", recordedAt: "2026-05-16T20:00:00.000Z" },
      { id: "score-2026-smx-playoff-1", riderId: "rider-1", riderName: "Historic Racer", riderClass: "450", series: "SMX", division: "450", event: "SMX Playoff 1", eventType: "SMX", eventTypeDetail: "Playoffs", round: 1, scheduledEventId: "smx-playoff-1", eventDate: "2026-09-12", seasonYear: 2026, place: 1, points: 30, teamName: "Team One", riderNumber: "99", riderRaceTeam: "2026 Independent Team", recordedAt: "2026-09-12T20:00:00.000Z" },
      ...Array.from({ length: 10 }, (_, index) => ({ id: `score-450-attendance-${index + 1}`, riderId: "rider-4", riderName: "450 Attendance Racer", riderClass: "450", series: "SMX", division: "450", event: projectionSchedule[index].name, eventType: "Supercross", round: projectionSchedule[index].round, scheduledEventId: projectionSchedule[index].id, seasonYear: 2026, place: 5, points: 20, teamName: "Unrostered / Free Agent", riderNumber: "4" })),
      ...[0, 1, 2, 3, 4, 15].map((scheduleIndex, index) => ({ id: `score-250-west-${index + 1}`, riderId: "rider-5", riderName: "250 West Attendance Racer", riderClass: "250", series: "SMX", division: "250", event: projectionSchedule[scheduleIndex].name, eventType: "Supercross", round: projectionSchedule[scheduleIndex].round, scheduledEventId: projectionSchedule[scheduleIndex].id, seasonYear: 2026, place: 5, points: 20, teamName: "Unrostered / Free Agent", riderNumber: "5" })),
      { id: "score-250-west-extra-session", riderId: "rider-5", riderName: "250 West Attendance Racer", riderClass: "250", series: "SMX", division: "250", event: projectionSchedule[0].name, eventType: "Supercross", round: projectionSchedule[0].round, scheduledEventId: projectionSchedule[0].id, seasonYear: 2026, scoringPhase: "Moto 2", place: 20, points: 0, teamName: "Unrostered / Free Agent", riderNumber: "5" },
      ...[7, 8, 9, 10, 11, 12, 15].map((scheduleIndex, index) => ({ id: `score-250-east-${index + 1}`, riderId: "rider-6", riderName: "250 East Attendance Racer", riderClass: "250", series: "SMX", division: "250", event: projectionSchedule[scheduleIndex].name, eventType: "Supercross", round: projectionSchedule[scheduleIndex].round, scheduledEventId: projectionSchedule[scheduleIndex].id, seasonYear: 2026, place: 5, points: 20, teamName: "Unrostered / Free Agent", riderNumber: "6" }))
    ];
    const largeScoreSaveBody = zlib.gzipSync(Buffer.from(JSON.stringify({ value: projectionScores, updatedAt: Date.now() })), { level: 6, mtime: 0 });
    result = await api(baseUrl, "/api/state/kaiserFantasyScores?year=2026", {
      method: "PUT", headers: { "Content-Type": "application/json", "Content-Encoding": "gzip" }, body: largeScoreSaveBody
    }, cookie);
    assert.equal(result.response.status, 200, "the SMX projection test can add a separately classified Motocross round");
    result = await api(baseUrl, "/api/state/kaiserFantasySchedule?year=2026", {
      method: "PUT", body: JSON.stringify({ value: projectionSchedule, updatedAt: Date.now() })
    }, cookie);
    assert.equal(result.response.status, 200, "the projection test can store the full East/West/Showdown schedule");

    result = await api(baseUrl, "/api/state/kaiserFantasyAthletes?year=2027", {
      method: "PUT", body: JSON.stringify({ value: [...initialLegacy.state.kaiserFantasyAthletes,
        { id: "rider-2", name: "Projection Leader", number: "44", class: "450", primarySeries: "450", secondarySeries: [] },
        { id: "rider-3", name: "Long Career Racer", number: "3", class: "450", primarySeries: "450", secondarySeries: [], raceTeam: "Legacy Racing", manufacturer: "Honda" },
        { id: "rider-4", name: "450 Attendance Racer", number: "4", class: "450", primarySeries: "450", secondarySeries: [] },
        { id: "rider-5", name: "250 West Attendance Racer", number: "5", class: "250", primarySeries: "250", secondarySeries: [] },
        { id: "rider-6", name: "250 East Attendance Racer", number: "6", class: "250", primarySeries: "250", secondarySeries: [] }
      ], updatedAt: Date.now() })
    }, cookie);
    assert.equal(result.response.status, 200);
    result = await api(baseUrl, "/api/state/kaiserFantasyScores?year=2027", {
      method: "PUT", body: JSON.stringify({ value: [...initialLegacy.state.kaiserFantasyScores, { id: "score-rider-2", riderId: "rider-2", riderName: "Projection Leader", riderClass: "450", series: "SMX", division: "450", event: "Anaheim 1", round: 1, scheduledEventId: "event-2027-1", seasonYear: 2027, place: 1, points: 50, teamName: "Unrostered / Free Agent", riderNumber: "44", recordedAt: "2027-01-08T22:00:00.000Z" }], updatedAt: Date.now() })
    }, cookie);
    assert.equal(result.response.status, 200);
    result = await api(baseUrl, "/api/public/draft-projections?room=SMX");
    assert.equal(result.response.status, 200, result.body.error || "public draft projections should load without exposing archived workspaces");
    assert.equal(result.body.room, "SMX");
    assert.equal(result.body.projectionYear, 2026, "projection history starts with the most recent archived 2026 season and excludes active 2027");
    assert.equal(result.body.athletes[0].id, "rider-6", "the East 250 rider ranks first because their points are weighted against 10 eligible regional rounds");
    const projectedRider = result.body.athletes.find(athlete => athlete.id === "rider-1");
    assert.ok(projectedRider, "current SMX riders appear in the projection table");
    assert.equal(projectedRider.averageClass, "450", "draft projection uses the rider's primary class within the selected draft room");
    assert.deepEqual(projectedRider.secondaryNumbers, { "250": "109" }, "SMX draft projection exposes its secondary 250 number and excludes numbers for other series");
    assert.equal(projectedRider.totalPoints, 18, "projection points exclude active-season 2027 results until that season is archived");
    assert.equal(projectedRider.rounds, 1, "projection counts one round per event and includes only the 2026 scored round");
    assert.equal(projectedRider.average, 18, "projected average is based on archived 2026, not active 2027");
    assert.equal(projectedRider.totalRoundsRun, 17, "a full 450 Supercross calendar has 17 rounds available");
    assert.ok(Math.abs(projectedRider.projectedScore - (18 * 1 / 17)) < 1e-9, "adjusted 450 score is average points multiplied by 1/17 rounds entered");
    const attendance450Rider = result.body.athletes.find(athlete => athlete.id === "rider-4");
    assert.deepEqual([attendance450Rider.average, attendance450Rider.rounds, attendance450Rider.totalRoundsRun], [20, 10, 17], "a 450 rider who entered 10 of 17 rounds receives the correct attendance denominator");
    assert.ok(Math.abs(attendance450Rider.projectedScore - (20 * 10 / 17)) < 1e-9, "450 projected score uses average points multiplied by 10/17");
    const west250AttendanceRider = result.body.athletes.find(athlete => athlete.id === "rider-5");
    assert.deepEqual([west250AttendanceRider.average, west250AttendanceRider.rounds, west250AttendanceRider.totalRoundsRun], [20, 6, 9], "250 West riders are measured against West plus East/West rounds only; multiple sessions count once");
    assert.ok(Math.abs(west250AttendanceRider.projectedScore - (20 * 6 / 9)) < 1e-9, "250 West projected score uses the West-specific 6/9 participation ratio");
    const east250AttendanceRider = result.body.athletes.find(athlete => athlete.id === "rider-6");
    assert.deepEqual([east250AttendanceRider.average, east250AttendanceRider.rounds, east250AttendanceRider.totalRoundsRun], [20, 7, 10], "250 East riders are measured against East plus East/West rounds only");
    assert.ok(Math.abs(east250AttendanceRider.projectedScore - (20 * 7 / 10)) < 1e-9, "250 East projected score uses the East-specific 7/10 participation ratio");
    assert.ok(result.body.includedYears.includes(2021), "the all-time projection includes every available archived year");

    result = await api(baseUrl, "/api/public/draft-projections?room=SMX&timeline=1");
    assert.equal(result.response.status, 200, result.body.error || "one-year projections should load");
    let timelineRider = result.body.athletes.find(athlete => athlete.id === "rider-1");
    assert.deepEqual(result.body.includedYears, [2026], "one-year projection includes only the most recent archived year, 2026");
    assert.deepEqual([timelineRider.totalPoints, timelineRider.rounds, timelineRider.average], [18, 1, 18], "one-year projection uses only archived 2026 scoring rounds");

    result = await api(baseUrl, "/api/public/draft-projections?room=SMX&timeline=2");
    assert.equal(result.response.status, 200, result.body.error || "two-year projections should load");
    timelineRider = result.body.athletes.find(athlete => athlete.id === "rider-1");
    assert.deepEqual(result.body.includedYears, [2026, 2025], "two-year projection starts with the latest archived year and includes the prior archive");
    assert.deepEqual([timelineRider.totalPoints, timelineRider.rounds, timelineRider.average], [18, 1, 18], "active 2027 scoring is excluded and a season with no 450 points is not counted as zero");

    result = await api(baseUrl, "/api/public/draft-projections?room=SMX&timeline=5");
    assert.equal(result.response.status, 200, result.body.error || "five-year projections should load");
    timelineRider = result.body.athletes.find(athlete => athlete.id === "rider-1");
    assert.deepEqual(result.body.includedYears, [2026, 2025, 2024], "five-year projection includes available archived seasons in the window ending at 2026");
    assert.deepEqual([timelineRider.totalPoints, timelineRider.rounds, timelineRider.average], [18, 1, 18], "five-year projection excludes active 2027 results and missing 450 seasons do not count as zero");
    const longCareerRider = result.body.athletes.find(athlete => athlete.id === "rider-3");
    assert.deepEqual([longCareerRider.totalPoints, longCareerRider.rounds, longCareerRider.average], [0, 0, 0], "five-year projection excludes a rider's only results from 2021 because it falls outside the 2022-2026 window");

    result = await api(baseUrl, "/api/public/draft-projections?room=SMX&timeline=all");
    assert.equal(result.response.status, 200);
    const allTimeLongCareerRider = result.body.athletes.find(athlete => athlete.id === "rider-3");
    assert.deepEqual([allTimeLongCareerRider.totalPoints, allTimeLongCareerRider.rounds, allTimeLongCareerRider.average], [1, 1, 1], "all-time Supercross projection includes a driver's older archived season outside the five-year window");

    result = await api(baseUrl, "/api/public/draft-projections?room=SMX&timeline=all&smxEventType=Motocross");
    assert.equal(result.response.status, 200, result.body.error || "Motocross-only projections should load");
    const motocrossRider = result.body.athletes.find(athlete => athlete.id === "rider-1");
    assert.deepEqual([motocrossRider.totalPoints, motocrossRider.rounds, motocrossRider.average], [25, 1, 25], "Motocross projection sums both motos but counts the event as one round, without including Supercross points");

    result = await api(baseUrl, "/api/public/draft-projections?room=SMX&timeline=1&smxEventType=Overall%20SMX");
    assert.equal(result.response.status, 200, result.body.error || "Overall SMX projections should load");
    assert.deepEqual(result.body.projectionWeights, { Supercross: 2, SMX: 2, Motocross: 1 }, "the Overall SMX weights are returned explicitly");
    const overallRider = result.body.athletes.find(athlete => athlete.id === "rider-1");
    assert.ok(overallRider, "riders with results in SMX draft classes appear in Overall SMX projections");
    assert.deepEqual(
      [overallRider.projectionBreakdown.Supercross.average, overallRider.projectionBreakdown.Supercross.rounds, overallRider.projectionBreakdown.Supercross.totalRoundsRun],
      [18, 1, 17],
      "Overall SMX retains the normal 450 Supercross rounds-entered / rounds-run adjustment"
    );
    assert.deepEqual(
      [overallRider.projectionBreakdown.SMX.average, overallRider.projectionBreakdown.SMX.rounds, overallRider.projectionBreakdown.SMX.totalRoundsRun],
      [30, 1, 1],
      "Overall SMX calculates its SMX component independently"
    );
    assert.deepEqual(
      [overallRider.projectionBreakdown.Motocross.average, overallRider.projectionBreakdown.Motocross.rounds, overallRider.projectionBreakdown.Motocross.totalRoundsRun],
      [25, 1, 1],
      "Overall SMX calculates its Motocross component independently"
    );
    const expectedOverall = ((18 * 1 / 17) * 2 + (30 * 1 / 1) * 2 + (25 * 1 / 1)) / 5;
    assert.ok(Math.abs(overallRider.projectedScore - expectedOverall) < 1e-9, "Overall SMX weights attendance-adjusted Supercross and SMX projections twice, and Motocross once");
    const overallWest250 = result.body.athletes.find(athlete => athlete.id === "rider-5");
    assert.deepEqual(
      [overallWest250.projectionBreakdown.Supercross.rounds, overallWest250.projectionBreakdown.Supercross.totalRoundsRun],
      [6, 9],
      "Overall SMX preserves the existing 250 West + East/West denominator"
    );
    const overallEast250 = result.body.athletes.find(athlete => athlete.id === "rider-6");
    assert.deepEqual(
      [overallEast250.projectionBreakdown.Supercross.rounds, overallEast250.projectionBreakdown.Supercross.totalRoundsRun],
      [7, 10],
      "Overall SMX preserves the existing 250 East + East/West denominator"
    );

    result = await api(baseUrl, "/api/public/draft-projections?room=SMX&smxEventType=NotARealSeries");
    assert.equal(result.response.status, 400, "SMX projection rejects event-type values outside the supported projection types");

    result = await api(baseUrl, "/api/public/draft-projections?room=SMX&timeline=10");
    assert.equal(result.response.status, 400, "unsupported projection timelines are rejected");
    result = await api(baseUrl, "/api/public/draft-projections?room=SMX");
    assert.equal(result.response.status, 200);
    assert.equal(result.body.timeline, "all", "omitting timeline preserves the API's all-time default");
    assert.equal(Object.prototype.hasOwnProperty.call(projectedRider, "passwordHash"), false, "public projections do not expose private authentication fields");
    assert.equal(Object.prototype.hasOwnProperty.call(projectedRider, "owner"), false, "public projections do not expose team ownership");
    result = await api(baseUrl, "/api/public/draft-projections?room=not-a-room");
    assert.equal(result.response.status, 400, "unknown draft rooms are rejected");

    result = await api(baseUrl, "/api/seasons/archive", { method: "POST", body: JSON.stringify({ year: 2027 }) }, cookie);
    assert.equal(result.response.status, 200, result.body.error || "archiving the current season should succeed");
    assert.equal(result.body.currentYear, 2028);
    const archived2027 = parseStoredFile(fakeGithub.files.get("league-data/seasons/2027.json.gz"));
    const new2028 = parseStoredFile(fakeGithub.files.get("league-data/seasons/2028.json.gz"));
    const index = parseStoredFile(fakeGithub.files.get("league-data/season-index.json"));
    assert.equal(archived2027.archived, true);
    assert.equal(index.activeYear, 2028);
    assert.equal(new2028.state.kaiserFantasyScores.length, 0, "points never carry into a new season");
    assert.ok(new2028.savedAt > 0, "the initial next-season save has a real GitHub saved timestamp");
    assert.equal(new2028.state.kaiserFantasyTrades.length, 0);
    assert.deepEqual(new2028.state.kaiserFantasyDraftState, { picks: [] });
    assert.deepEqual(new2028.state.kaiserFantasyDraftSettings, {});
    assert.deepEqual(new2028.state.kaiserFantasySchedule, [], "schedule must be fresh after archive; copy is an explicit tool");
    assert.equal(new2028.state.kaiserFantasyAthletes[0].number, "21", "next season starts from the current year's rider details, not edits in other years");
    assert.equal(new2028.state.kaiserFantasyAthletes[0].raceTeam, "2027 Factory Team");
    assert.equal(new2028.state.kaiserFantasyTeams[0].owner, "League Owner", "team identity is carried forward");
    assert.equal(new2028.state.kaiserFantasyTeams[0].passwordHash, "team-password-hash");
    assert.deepEqual(new2028.state.kaiserFantasyTeams[0].roster, [], "team rosters reset for the new year");

    result = await api(baseUrl, "/api/public/athlete-history?riderId=rider-1&name=Historic%20Racer&class=450");
    assert.equal(result.response.status, 200);
    assert.deepEqual(result.body.seasons.map(season => season.year), [2027, 2026, 2025], "all seasons remain in the same archived history lifecycle after the active season rolls forward");
    const historic = result.body.seasons[0];
    assert.equal(historic.year, 2027);
    assert.equal(historic.averages[0].total, 35);
    assert.equal(historic.averages[0].rounds, 1, "two moto/session results at one event count as one round");
    assert.equal(historic.averages[0].average, 35);
    assert.equal(historic.records[0].riderNumber, "21");
    assert.equal(historic.records[0].riderRaceTeam, "2027 Factory Team");
    assert.equal(result.body.career.totalPoints, 133, "career history includes the separately scored SMX playoff round after the archive transition");
    assert.equal(result.body.career.rounds, 5);
    assert.equal(result.body.career.average, 26.6);
    assert.equal(result.body.career.currentSeasonPoints, 0, "archived points do not carry into the new active season total");
    result = await api(baseUrl, "/api/public/draft-projections?room=SMX&timeline=1");
    assert.equal(result.response.status, 200);
    assert.equal(result.body.projectionYear, 2027, "after 2027 is archived and 2028 becomes active, projections start with archived 2027 rather than the wall-clock year");
    assert.deepEqual(result.body.includedYears, [2027], "one-year projections switch to the newly archived 2027 season after the archive transition");
    const projectionAfterArchive = result.body.athletes.find(athlete => athlete.id === "rider-1");
    assert.equal(projectionAfterArchive.totalPoints, 35, "the full saved 2027 archive is included after the active year advances to 2028");
    assert.equal(projectionAfterArchive.average, 35, "the newest archived season supplies the first-year average");
    assert.equal(projectionAfterArchive.rounds, 1, "two sessions from one archived event count as one projection round");
    result = await api(baseUrl, "/api/public/draft-projections?room=SMX&timeline=2");
    assert.deepEqual(result.body.includedYears, [2027, 2026], "two-year projections start with 2027 and then include 2026 after the archive transition");
    const twoYearProjectionAfterArchive = result.body.athletes.find(athlete => athlete.id === "rider-1");
    assert.deepEqual([twoYearProjectionAfterArchive.totalPoints, twoYearProjectionAfterArchive.rounds, twoYearProjectionAfterArchive.average], [53, 2, 26.5], "two-year draft averages include both latest archived seasons and continue excluding the new active year");
    assert.equal(Object.prototype.hasOwnProperty.call(historic.records[0], "teamKey"), false, "public history omits internal team keys");
    assert.equal(Object.prototype.hasOwnProperty.call(historic.athlete, "passwordHash"), false);

    result = await api(baseUrl, "/api/state?year=2027");
    assert.equal(result.response.status, 401, "archived season full state remains private");
    result = await api(baseUrl, "/api/state");
    assert.equal(result.response.status, 200);
    assert.equal(result.body.activeYear, 2028);
    assert.deepEqual(result.body.state.kaiserFantasyScores, [], "public current state starts with no points carried from the archived year");

    // Separate save files are the only league-data JSON persistence destinations.
    const compressedSeasonFiles = [...fakeGithub.files.keys()].filter(file => /^league-data\/seasons\/\d{4}\.json\.gz$/.test(file)).sort();
    assert.deepEqual(compressedSeasonFiles, ["league-data/seasons/2024.json.gz", "league-data/seasons/2026.json.gz", "league-data/seasons/2027.json.gz", "league-data/seasons/2028.json.gz"], "edited and newly created seasons use compact gzip JSON files while untouched legacy files remain available");
    for (const file of compressedSeasonFiles) {
      const bytes = Buffer.from(fakeGithub.files.get(file));
      assert.equal(bytes[0], 0x1f, `${file} is stored as gzip`);
      assert.equal(bytes[1], 0x8b, `${file} has a valid gzip signature`);
    }
    console.log("Historical season integration tests passed: per-year GitHub files, workspace-to-archive normalization, commissioner-only archived season editing/scoring, isolated rider edits, singular athlete copies with roster-copy refresh and no score/source changes, all-series and series-scoped athlete/schedule transfers with preservation of other series, event-round averages, public history for every archived season, and archive/new-season reset behavior.");
  } finally {
    child.kill("SIGTERM");
    await new Promise(resolve => {
      if (child.exitCode !== null) return resolve();
      const timer = setTimeout(resolve, 3000);
      child.once("exit", () => { clearTimeout(timer); resolve(); });
    });
    await close(fakeGithub.server);
    if (childOutput && /Server startup failed|API error:/.test(childOutput)) {
      // Only surface errors that are not expected 401 access-control checks.
      const relevant = childOutput.split(/\r?\n/).filter(line => !/401|Commissioner sign-in|409|source athlete changed after the list was loaded/i.test(line));
      if (relevant.length) process.stderr.write(relevant.join("\n") + "\n");
    }
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
