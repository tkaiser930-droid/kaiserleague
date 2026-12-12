"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const zlib = require("node:zlib");
const path = require("node:path");

const REPO = "/repos/test-owner/test-league";
const FILE_PATH = "league-data/seasons/2026.json.gz";
const FILE_URL = `${REPO}/contents/${FILE_PATH}`;
const originalEnv = {
  GITHUB_API_BASE_URL: process.env.GITHUB_API_BASE_URL,
  GITHUB_TOKEN: process.env.GITHUB_TOKEN,
  GITHUB_REPOSITORY: process.env.GITHUB_REPOSITORY,
  GITHUB_BRANCH: process.env.GITHUB_BRANCH,
  GITHUB_DATA_PATH: process.env.GITHUB_DATA_PATH
};

function response(res, status, value) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(value));
}
function decodeJson(bytes) {
  const buffer = Buffer.from(bytes);
  const raw = buffer[0] === 0x1f && buffer[1] === 0x8b ? zlib.gunzipSync(buffer) : buffer;
  return JSON.parse(raw.toString("utf8"));
}

(async () => {
  const season = {
    version: 1,
    seasonYear: 2026,
    savedAt: 1_800_000_000_000,
    keyUpdatedAt: { kaiserFantasyScores: 1_800_000_000_000 },
    state: {
      kaiserFantasyAthletes: Array.from({ length: 500 }, (_, index) => ({ id: `rider-${index}`, name: `Rider ${index}`, number: String(index + 1), raceTeam: "Factory Racing Team", manufacturer: "KTM" })),
      kaiserFantasyTeams: [],
      kaiserFantasyScores: Array.from({ length: 18000 }, (_, index) => ({
        id: `score-${index}`, riderId: `rider-${index % 500}`, riderName: `Rider ${index % 500}`,
        series: "SMX", division: "450", event: `Round ${Math.floor(index / 300) + 1}`,
        eventType: "Supercross", round: Math.floor(index / 300) + 1,
        place: index % 22 + 1, points: (index % 22) * 3, riderRaceTeam: "Factory Racing Team",
        recordedAt: "2026-01-10T20:00:00.000Z", notes: "A representative historical scoring record with several repeated fields."
      })),
      kaiserFantasyTrades: [], kaiserFantasyDraftState: { picks: [] }, kaiserFantasyDraftSettings: {}, kaiserFantasySchedule: []
    }
  };
  let storedBytes = zlib.gzipSync(Buffer.from(JSON.stringify(season)), { level: 6, mtime: 0 });
  let storedSha = "sha-initial";
  let commitCount = 0;
  let fileReads = 0;
  let branchMetadataReads = 0;
  let branchRefReads = 0;
  let fileWrites = 0;
  let uploadedBytes = 0;
  const fakeGithub = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const method = req.method.toUpperCase();
    if (url.pathname === REPO && method === "GET") { branchMetadataReads++; return response(res, 200, { default_branch: "main" }); }
    if (url.pathname === `${REPO}/git/ref/heads/main` && method === "GET") { branchRefReads++; return response(res, 200, { ref: "refs/heads/main", object: { sha: `branch-${commitCount}` } }); }
    if (url.pathname === FILE_URL && method === "GET") {
      fileReads++;
      const text = zlib.gunzipSync(storedBytes).toString("utf8");
      const data = JSON.parse(text);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        type: "file", encoding: "base64", content: storedBytes.toString("base64"),
        size: storedBytes.length, sha: storedSha,
        commit: { sha: `commit-${commitCount}`, html_url: "https://github.com/test-owner/test-league/commit/test", committer: { date: new Date(data.savedAt).toISOString() } }
      }));
      return;
    }
    if (url.pathname === FILE_URL && method === "PUT") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (payload.sha !== storedSha) return response(res, 409, { message: "SHA does not match current file." });
      const bytes = Buffer.from(payload.content, "base64");
      const next = decodeJson(bytes);
      storedBytes = bytes;
      storedSha = `sha-${++commitCount}`;
      fileWrites++;
      uploadedBytes += bytes.length;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        content: { sha: storedSha },
        commit: { sha: `commit-${commitCount}`, html_url: `https://github.com/test-owner/test-league/commit/${commitCount}`, committer: { date: new Date(next.savedAt).toISOString() } }
      }));
      return;
    }
    return response(res, 404, { message: `Unexpected ${method} ${url.pathname}` });
  });

  await new Promise(resolve => fakeGithub.listen(0, "127.0.0.1", resolve));
  const port = fakeGithub.address().port;
  process.env.GITHUB_API_BASE_URL = `http://127.0.0.1:${port}`;
  process.env.GITHUB_TOKEN = "test-token";
  process.env.GITHUB_REPOSITORY = "test-owner/test-league";
  process.env.GITHUB_BRANCH = "main";
  process.env.GITHUB_DATA_PATH = "league-data/league-data.json";

  try {
    const { createGithubBackup } = require("../github-backup");
    const github = createGithubBackup(path.resolve(__dirname, ".."));
    const loaded = await github.getLatestLeagueData(FILE_PATH);
    assert.equal(loaded.found, true);
    assert.equal(branchMetadataReads, 1, "the GitHub default-branch metadata is resolved once and reused for subsequent season reads");
    assert.equal(branchRefReads, 1, "the GitHub branch ref is resolved once and reused for subsequent season reads");
    assert.equal(loaded.data.state.kaiserFantasyScores.length, 18000, "the gzip season file reconstructs the complete score ledger");
    const plainBytes = Buffer.byteLength(JSON.stringify(season));
    assert.ok(storedBytes.length < plainBytes * 0.12, `gzip should substantially reduce a repeated-field season file (${storedBytes.length} vs ${plainBytes} bytes)`);

    const updated = structuredClone(loaded.data);
    updated.savedAt++;
    updated.state.kaiserFantasyScores[0].points = 99;
    const version = { path: FILE_PATH, sha: loaded.sha, branch: loaded.branch, branchExists: loaded.branchExists };
    const readsBeforeSave = fileReads;
    const writesBeforeSave = fileWrites;
    const bytesBeforeSave = uploadedBytes;
    const saved = await github.saveLeagueData(updated, "test fast scoring save", FILE_PATH, version);

    assert.equal(fileReads, readsBeforeSave, "the save reuses the cached GitHub file SHA instead of downloading the large season file first");
    assert.equal(fileWrites, writesBeforeSave + 1, "a warmed season save makes one GitHub Contents API write");
    assert.equal(saved.compressed, true);
    assert.ok(saved.sha, "the save returns the new content SHA for the next edit");
    const thisUploadBytes = uploadedBytes - bytesBeforeSave;
    assert.ok(thisUploadBytes < plainBytes * 0.12, "the GitHub upload contains compressed JSON rather than the full pretty-printed file");

    const verified = await github.getLatestLeagueData(FILE_PATH);
    assert.equal(verified.data.state.kaiserFantasyScores[0].points, 99, "compressed writes round-trip to the exact saved score value");
    assert.equal(branchMetadataReads, 1, "repeated file reads do not repeat the repository metadata request");
    assert.equal(branchRefReads, 1, "repeated file reads do not repeat the branch-ref request");
    console.log(`Fast season-save tests passed: ${plainBytes.toLocaleString()} JSON bytes compressed to ${storedBytes.length.toLocaleString()} bytes; warmed save performed one GitHub write and no pre-save file download.`);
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
