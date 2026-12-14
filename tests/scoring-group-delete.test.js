"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const bootstrap = fs.readFileSync(path.join(root, "bootstrap.js"), "utf8");
const server = fs.readFileSync(path.join(root, "server.js"), "utf8");

assert.match(app, /data-delete-scoring=/, "the Scoring page's Previously Scored Events table provides a Delete action");
assert.match(app, /data-edit-scoring=/, "the existing Edit Scoring action remains available beside Delete");
assert.match(app, /el\.querySelectorAll\("\[data-delete-scoring\]"\)/, "the scoring page wires each Delete button to the selected result group");
assert.match(app, /confirm\(`DELETE SCORING RECORDS\?/, "deletion requires a confirmation before changing score data");
assert.match(app, /persistScoringResults\(nextScores,groupKey,\[\]\)/, "deletion sends an empty result list only for the selected scoring group");
assert.match(app, /Other events, sessions, athletes, athlete profiles, drafts and trades will remain unchanged/, "deletion confirmation documents the preserved data");
assert.match(bootstrap, /deleteScoreGroup: storageDeleteScoreGroup/, "the optimized storage API exposes targeted result-group deletion");
assert.match(bootstrap, /apiPutScoreGroup\(normalizedGroupKey, \[\], updatedAt, targetYear\)/, "deletion uses the small score-group API request, not the full scoring ledger");
assert.match(server, /if \(!records\.length && !replaceKey\) throw new Error\("A result group must be selected before its scoring records can be deleted\."\)/, "the server rejects an empty score update that does not identify a group");

// Exercise the server's actual group-deletion overlay logic. It must add only
// selected score keys to scoreDeletes and leave unrelated event records intact.
const scoreKeyStart = server.indexOf("function scoreOverlayRecordKey(");
const scoreKeyEnd = server.indexOf("function updateScoreOverlay(", scoreKeyStart);
const groupKeyStart = server.indexOf("function scoreGroupKeyForServer(");
const groupKeyEnd = server.indexOf("async function saveSeasonScoreRecords(", groupKeyStart);
assert(scoreKeyStart >= 0 && scoreKeyEnd > scoreKeyStart, "server score overlay identity helper exists");
assert(groupKeyStart >= 0 && groupKeyEnd > groupKeyStart, "server score-group save handler exists");

const initialRecords = [
  { id: "delete-1", resultGroupId: "group-delete", riderId: "rider-1", series: "SMX", division: "450", event: "Anaheim", round: 1, place: 1 },
  { id: "delete-2", resultGroupId: "group-delete", riderId: "rider-2", series: "SMX", division: "450", event: "Anaheim", round: 1, place: 2 },
  { id: "keep-1", resultGroupId: "group-keep", riderId: "rider-3", series: "SMX", division: "250", event: "Anaheim", round: 1, place: 1 }
];
const database = {
  savedAt: 100,
  keyUpdatedAt: { kaiserFantasyScores: 100 },
  state: { kaiserFantasyScores: initialRecords.slice() }
};
let persistedOverlay = null;
const overlay = {
  version: 1, seasonYear: 2026, baseSavedAt: 100, savedAt: 100,
  state: {}, keyUpdatedAt: {}, scoreUpserts: {}, scoreDeletes: [], entityUpserts: {}, entityDeletes: []
};
const context = {
  seasonBaseSavedAt: new Map([[2026, 100]]),
  seasonOverlayRemoteVersions: new Map(),
  seasonOverlayCache: new Map(),
  seasonCache: new Map(),
  scoreSummaryCache: new Map(),
  queueGithubOperation: async task => task(),
  seasonOverlayPath: (year, kind) => `league-data/seasons/${year}.${kind}.overlay.json`,
  seasonOverlayCacheKey: (year, kind) => `${year}:${kind}`,
  loadSeasonOverlay: async () => overlay,
  githubBackup: {
    async saveLeagueData(value, message, filePath, version) {
      persistedOverlay = JSON.parse(JSON.stringify(value));
      return { sha: "sha-after-delete", branch: "main", path: filePath };
    }
  },
  githubAutoLastError: "prior warning",
  githubAutoLastAt: "",
  githubLastSync: {}
};
const helpers = `${server.slice(scoreKeyStart, scoreKeyEnd)}\n${server.slice(groupKeyStart, groupKeyEnd)}\nglobalThis.__test = { scoreOverlayRecordKey, scoreGroupKeyForServer, saveSeasonScoreGroup };`;
vm.runInNewContext(helpers, context, { timeout: 2000 });

(async () => {
  const result = await context.__test.saveSeasonScoreGroup(2026, database, "id:group-delete", [], 200, "test remove scoring group");
  assert.equal(result.applied, true, "the targeted group deletion is accepted");
  assert.equal(result.deletedRecords, 2, "the deletion reports the number of removed rider result records");
  assert.deepEqual(Array.from(database.state.kaiserFantasyScores, record => record.id), ["keep-1"], "the deleted event group is removed while an unrelated scoring group remains");
  assert.ok(persistedOverlay, "the deletion is saved as a compact score overlay");
  assert.deepEqual(Array.from(persistedOverlay.scoreDeletes).sort(), ["id:delete-1", "id:delete-2"], "only the selected records are added to the overlay delete list");
  assert.deepEqual(Object.keys(persistedOverlay.scoreUpserts), [], "deleting a group does not create or rewrite score upserts");
  assert.equal(database.keyUpdatedAt.kaiserFantasyScores, 200, "the score-key version advances after the deletion");
  assert.equal(context.githubLastSync.message, "Deleted 2 scoring records from one 2026 event group.", "the server reports a deletion rather than a zero-record save");
  await assert.rejects(
    context.__test.saveSeasonScoreGroup(2026, database, "", [], 300, "invalid empty delete"),
    /A result group must be selected/,
    "the server refuses a broad delete request without a group key"
  );
  await assert.rejects(
    context.__test.saveSeasonScoreGroup(2026, database, "id:missing-group", [], 300, "missing group delete"),
    /selected scored event was not found/,
    "the server refuses to treat an already-missing group as a successful deletion"
  );
  console.log("Scoring group-delete tests passed: confirmed UI wiring, targeted compact delete request, group-specific server overlay deletion, unrelated-result preservation, and stale/missing-group safeguards.");
})().catch(error => { console.error(error); process.exitCode = 1; });
