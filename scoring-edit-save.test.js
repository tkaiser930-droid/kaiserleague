"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");

const start = app.indexOf("function scoreGroupKey(");
const end = app.indexOf("function scoredGroups(", start);
assert(start >= 0 && end > start, "scoring edit helpers are present");

const writes = [];
let flushCount = 0;
let flushError = null;
const context = {
  clean: value => String(value ?? "").trim(),
  norm: value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, ""),
  canonicalScoreSeries: value => String(value ?? "").trim() === "CAN" ? "Triple Crown Series" : String(value ?? "").trim(),
  K: { S: "kaiserFantasyScores" },
  write: (key, value) => writes.push({ key, value }),
  window: { KFStorage: { mode: "server", async flush() { flushCount++; if (flushError) throw flushError; } } }
};
vm.runInNewContext(`${app.slice(start, end)}\nglobalThis.__test = { scoreGroupKey, replaceScoredResultGroup, persistScoringResults };`, context);

const prior = [
  { id: "old-a", resultGroupId: "group-a", series: "SMX", division: "250", event: "Houston", round: 4 },
  { id: "old-b", resultGroupId: "group-a", series: "SMX", division: "250", event: "Houston", round: 4 },
  { id: "other", resultGroupId: "group-b", series: "SMX", division: "450", event: "Houston", round: 4 }
];
const next = [
  { id: "new-a", resultGroupId: "group-a", series: "SMX", division: "250", event: "Houston", round: 4 },
  { id: "new-c", resultGroupId: "group-a", series: "SMX", division: "250", event: "Houston", round: 4 }
];
const replaced = context.__test.replaceScoredResultGroup(prior, "id:group-a", next);
assert.deepEqual(Array.from(replaced, record => record.id), ["other", "new-a", "new-c"], "editing replaces every row in the selected result group but preserves other events/divisions");
assert.equal(replaced.filter(record => context.__test.scoreGroupKey(record) === "id:group-a").length, 2, "edited rows retain one shared result-group identity");

(async () => {
  const returnedMode = await context.__test.persistScoringResults(replaced);
  assert.equal(returnedMode, "server", "server-mode save returns only after flush confirms the save");
  assert.equal(writes.length, 1, "edited score collection is written once");
  assert.equal(writes[0].key, "kaiserFantasyScores");
  assert.equal(flushCount, 1, "GitHub storage flush is awaited");

  flushError = new Error("GitHub unavailable");
  await assert.rejects(context.__test.persistScoringResults(replaced), /GitHub unavailable/, "a failed remote save is surfaced to the scoring form");
  assert.equal(writes.length, 2, "failed remote save still retains the edited browser copy for retry");
  assert.equal(flushCount, 2);

  assert.match(app, /async function submitRaceResults\(e\)/, "scoring submission awaits asynchronous storage confirmation");
  assert.match(app, /await persistScoringResults\(nextScores\)/, "the scoring form waits for GitHub save confirmation");
  assert.match(app, /editingScoreGroupKey=locallyStored\?`id:\$\{groupId\}`:originalEditKey/, "failed edited saves remain editable/retryable without generating duplicate groups");
  assert.match(app, /The original scored event could not be found in this season's saved results/, "the editor refuses to report success if its original group disappeared");
  assert.match(app, /Retry Save Scoring Changes/, "the editor provides a retry action after a failed GitHub save");

  console.log("Scoring edit-save tests passed: complete event-group replacement, unrelated result preservation, awaited GitHub confirmation, explicit failure handling, and retry without duplicate groups.");
})().catch(error => { console.error(error); process.exitCode = 1; });
