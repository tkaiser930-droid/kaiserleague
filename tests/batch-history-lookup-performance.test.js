"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const zlib = require("node:zlib");
const path = require("node:path");

const repoPath = "/repos/test-owner/test-league";
const seasonPath = "league-data/seasons/2026.json.gz";
const stateOverlayPath = "league-data/seasons/2026-state-overrides.json.gz";
const originalEnv = Object.fromEntries([
  "GITHUB_API_BASE_URL", "GITHUB_TOKEN", "GITHUB_REPOSITORY", "GITHUB_BRANCH",
  "GITHUB_DATA_PATH", "KF_ACTIVE_SEASON", "GITHUB_API_MAX_ATTEMPTS", "GITHUB_API_TIMEOUT_MS"
].map(key => [key, process.env[key]]));

const response = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

(async () => {
  const season = {
    version: 1,
    seasonYear: 2026,
    savedAt: 1_800_000_000_000,
    keyUpdatedAt: { kaiserFantasyAthletes: 1_800_000_000_000, kaiserFantasyScores: 1_800_000_000_000 },
    state: {
      kaiserFantasyAthletes: [
        { id: "rider-1", name: "Historical Rider", number: "77", primarySeries: "250", secondarySeries: ["450"] }
      ],
      kaiserFantasyTeams: [],
      kaiserFantasyScores: Array.from({ length: 18000 }, (_, index) => ({ id: `score-${index}`, riderName: "Historical Rider", points: index % 25 })),
      kaiserFantasyTrades: [], kaiserFantasyDraftState: { picks: [] }, kaiserFantasyDraftSettings: {}, kaiserFantasySchedule: []
    }
  };
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(season)), { level: 6, mtime: 0 });
  const stateOverlay = {
    version: 1, seasonYear: 2026, baseSavedAt: season.savedAt, savedAt: season.savedAt + 1,
    state: {}, keyUpdatedAt: { kaiserFantasyAthletes: season.savedAt + 1 },
    entityUpserts: { "kaiserFantasyAthletes:rider-1": { key: "kaiserFantasyAthletes", id: "rider-1", value: { ...season.state.kaiserFantasyAthletes[0], manufacturer: "Yamaha" } } },
    entityDeletes: [], scoreUpserts: {}, scoreDeletes: []
  };
  const compressedOverlay = zlib.gzipSync(Buffer.from(JSON.stringify(stateOverlay)), { level: 6, mtime: 0 });
  let branchMetadataReads = 0, branchRefReads = 0, seasonFileReads = 0, stateOverlayReads = 0, scoreOverlayReads = 0;
  const fakeGithub = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === repoPath && req.method === "GET") {
      branchMetadataReads++;
      return response(res, 200, { default_branch: "main" });
    }
    if (url.pathname === `${repoPath}/git/ref/heads/main` && req.method === "GET") {
      branchRefReads++;
      return response(res, 200, { ref: "refs/heads/main", object: { sha: "branch-sha" } });
    }
    if (url.pathname === `${repoPath}/contents/${seasonPath}` && req.method === "GET") {
      seasonFileReads++;
      return response(res, 200, {
        type: "file", encoding: "base64", content: compressed.toString("base64"),
        size: compressed.length, sha: "season-sha",
        commit: { sha: "commit-sha", committer: { date: new Date(season.savedAt).toISOString() } }
      });
    }
    if (url.pathname === `${repoPath}/contents/${stateOverlayPath}` && req.method === "GET") {
      stateOverlayReads++;
      return response(res, 200, {
        type: "file", encoding: "base64", content: compressedOverlay.toString("base64"),
        size: compressedOverlay.length, sha: "state-overlay-sha",
        commit: { sha: "overlay-commit", committer: { date: new Date(season.savedAt + 1).toISOString() } }
      });
    }
    if (url.pathname.includes("-scores-overrides.")) scoreOverlayReads++;
    return response(res, 404, { message: `Unexpected ${req.method} ${url.pathname}` });
  });

  await new Promise(resolve => fakeGithub.listen(0, "127.0.0.1", resolve));
  const port = fakeGithub.address().port;
  process.env.GITHUB_API_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.GITHUB_TOKEN = "test-token";
  process.env.GITHUB_REPOSITORY = "test-owner/test-league";
  process.env.GITHUB_BRANCH = "main";
  process.env.GITHUB_DATA_PATH = "league-data/league-data.json";
  process.env.KF_ACTIVE_SEASON = "2027";
  process.env.GITHUB_API_MAX_ATTEMPTS = "1";
  process.env.GITHUB_API_TIMEOUT_MS = "5000";

  try {
    const { loadSeasonAthleteProfiles } = require("../server");
    const availableFiles = new Set([seasonPath, stateOverlayPath]);
    const first = await loadSeasonAthleteProfiles(2026, availableFiles);
    assert.equal(first.length, 1);
    assert.equal(first[0].name, "Historical Rider");
    assert.equal(first[0].manufacturer, "Yamaha", "small athlete entity patches are applied without loading score overlays");
    assert.equal(seasonFileReads, 1, "the profile lookup reads the season file once");
    assert.equal(stateOverlayReads, 1, "the athlete-only edit overlay is read once when present");
    assert.equal(scoreOverlayReads, 0, "cross-season name matching never downloads the scoring-ledger overlay");
    assert.equal(branchMetadataReads, 1, "the GitHub repository metadata request is shared across season file reads");
    assert.equal(branchRefReads, 1, "the GitHub branch ref request is shared across season file reads");

    const second = await loadSeasonAthleteProfiles(2026, availableFiles);
    assert.equal(second[0].id, "rider-1");
    assert.equal(seasonFileReads, 1, "subsequent name checks reuse the compact in-memory athlete profile cache");
    assert.equal(stateOverlayReads, 1, "subsequent name checks also reuse the already-applied athlete overlay");

    const serverSource = require("node:fs").readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
    const routeStart = serverSource.indexOf('if (url.pathname === "/api/commissioner/batch-athlete-history"');
    const routeEnd = serverSource.indexOf('if (url.pathname === "/api/commissioner/team-research"', routeStart);
    const route = serverSource.slice(routeStart, routeEnd);
    assert.match(route, /loadSeasonAthleteProfiles\(sourceYear/);
    assert.doesNotMatch(route, /loadSeasonDatabase\(sourceYear/);
    assert.match(serverSource, /BATCH_ATHLETE_PROFILE_CACHE_MS/);
    assert.match(serverSource, /timeoutMs: 15000, maxAttempts: 2/);
    console.log("Batch history lookup performance tests passed: profile-only loading skips score overlays, reuses GitHub branch resolution and caches cross-season athlete profiles.");
  } finally {
    await new Promise(resolve => fakeGithub.close(resolve));
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
