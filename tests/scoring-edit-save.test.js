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
  window: { KFStorage: { mode: "server", async writeScoreGroup(groupKey, records, nextScores) { writes.push({ key: "kaiserFantasyScores", groupKey, records, nextScores }); flushCount++; if (flushError) throw flushError; return "server"; } } }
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
  const returnedMode = await context.__test.persistScoringResults(replaced, "id:group-a", next);
  assert.equal(returnedMode, "server", "server-mode save returns only after flush confirms the save");
  assert.equal(writes.length, 1, "edited score group is sent once");
  assert.equal(writes[0].key, "kaiserFantasyScores");
  assert.equal(writes[0].groupKey, "id:group-a");
  assert.deepEqual(Array.from(writes[0].records, record => record.id), ["new-a", "new-c"], "only the changed event rows are sent to the server");
  assert.equal(writes[0].nextScores.length, 3, "the browser still keeps the complete local scoring ledger for immediate UI updates");
  assert.equal(flushCount, 1, "the awaited targeted GitHub save is confirmed before the form reports success");

  flushError = new Error("GitHub unavailable");
  await assert.rejects(context.__test.persistScoringResults(replaced, "id:group-a", next), /GitHub unavailable/, "a failed remote save is surfaced to the scoring form");
  assert.equal(writes.length, 2, "failed remote save still retains the edited browser copy for retry");
  assert.equal(flushCount, 2);

  assert.match(app, /async function submitRaceResults\(e\)/, "scoring submission awaits asynchronous storage confirmation");
  assert.match(app, /await persistScoringResults\(nextScores,originalEditKey,records\)/, "the scoring form waits for GitHub confirmation after sending only the selected event rows");
  assert.match(app, /editingScoreGroupKey=locallyStored\?`id:\$\{groupId\}`:originalEditKey/, "failed edited saves remain editable/retryable without generating duplicate groups");
  assert.match(app, /The original scored event could not be found in this season's saved results/, "the editor refuses to report success if its original group disappeared");
  assert.match(app, /Retry Save Scoring Changes/, "the editor provides a retry action after a failed GitHub save");

  console.log("Scoring edit-save tests passed: selected result-group delta saves, unrelated result preservation, awaited GitHub confirmation, explicit failure handling, and retry without duplicate groups.");
})().catch(error => { console.error(error); process.exitCode = 1; });
