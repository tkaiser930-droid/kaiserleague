"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const bootstrap = fs.readFileSync(path.join(root, "bootstrap.js"), "utf8");
const buildId = "kf-athlete-archive-profile-link-20261224c-runtime-config";

function section(source, start, end) {
  const a = source.indexOf(start);
  assert.notEqual(a, -1, `Missing source section: ${start}`);
  const b = source.indexOf(end, a + start.length);
  assert.notEqual(b, -1, `Missing section terminator: ${end}`);
  return source.slice(a, b);
}

// Opening the Commissioner dashboard must not pull the large scoring ledger.
const commissionerEntry = section(app, "const enterCommissionerBody=async()=>", '$("commLoginForm").onsubmit=');
assert.doesNotMatch(commissionerEntry, /loadKey\(K\.S|ensureCommissionerScoresLoaded/,
  "Commissioner login should remain light until Scoring or Historical Results is opened");
assert.match(commissionerEntry, /renderCommissionerSeasonControls\(meta\)/,
  "The season metadata retrieved during sign-in should be reused instead of fetched again");
assert.match(app, /async function ensureCommissionerScoresLoaded\(\)[\s\S]*?await window\.KFStorage\.loadKey\(K\.S,year\)/,
  "The full scoring ledger should be explicitly loaded on demand");
assert.match(app, /if\(!scoreHistoryLoaded\(\)\)\{[\s\S]*?await ensureCommissionerScoresLoaded\(\)[\s\S]*?const records=scores\(\),roundCount=/,
  "Season archive confirmation must load the ledger before counting scored results");

// Only the active Commissioner section should be rerendered during refreshes.
const renderComm = section(app, "function renderComm(){", "function populateEditAthleteForm(");
assert.match(renderComm, /active===\"athletes\"[\s\S]*?renderCommissionerAthletes\(\)/);
assert.match(renderComm, /active===\"schedule\"\)renderCommSchedule\(\)/);
const tabActivation = section(app, "function activateCommissionerTab(tabKey){", "function setupCommissionerTabs(");
assert.match(tabActivation, /const commissionerVisible=sessionStorage\.getItem\(\"commAuthV2\"\)/,
  "Commissioner tab content should not render before authentication");
assert.doesNotMatch(renderComm, /renderCommissionerAthletes\(\);renderCommSchedule\(\)/,
  "Hidden Commissioner tables should not be rebuilt on every refresh");

// Large Commissioner tables should paint only the current page.
const athleteList = section(app, "function renderCommissionerAthletes(){", "function renderCommissionerPagination(");
assert.match(athleteList, /filtered\.slice\(start,start\+COMMISSIONER_SCORE_PAGE_SIZE\)/);
assert.match(athleteList, /commissionerAthletePagination/);
const scoreHistory = section(app, "function renderCommissionerScoreHistory(){", "function renderCommissionerScoringPanel(");
assert.match(scoreHistory, /commissionerScoreHistorySorted\.slice\(start,start\+COMMISSIONER_SCORE_PAGE_SIZE\)/);
const scoredEvents = section(app, "function renderScoredEventHistory(){", "function beginEditScoring(");
assert.match(scoredEvents, /groups\.slice\(start,start\+COMMISSIONER_SCORE_PAGE_SIZE\)/);
const historicalPanel = section(app, "function renderHistoricalSeasonPanel(){", "async function switchCommissionerSeason(");
assert.match(historicalPanel, /historicalEventSorted\.slice\(eventStart,eventStart\+COMMISSIONER_SCORE_PAGE_SIZE\)/);
assert.match(historicalPanel, /breakdown\.slice\(averageStart,averageStart\+COMMISSIONER_SCORE_PAGE_SIZE\)/);
assert.doesNotMatch(historicalPanel, /renderCommissionerSeasonControls\(\)/,
  "Historical pagination should not refetch the season metadata on each page change");

// The large history summary and plate snapshot lookup should be cached/linear.
const historicalBreakdown = section(app, "function historicalScoringBreakdown(records){", "function renderHistoricalSeasonPanel(");
assert.match(historicalBreakdown, /new Map\(athletes\(\)\.map\(athlete=>\[id\(athlete\),athlete\]\)\)/);
assert.doesNotMatch(historicalBreakdown, /group\.records\.slice\(\)\.sort/,
  "Historical number-plate snapshots should not sort every rider's complete record group");
assert.match(historicalPanel, /records!==historicalSummarySource/,
  "Historical summary counts should be cached for repeat pagination renders");

// Archiving a year should not transfer the new active season's score file.
assert.match(bootstrap, /const remote = await apiState\(seasonYear, \{ excludeScores: true \}\);/);
assert.match(bootstrap, /The multi-megabyte scoring ledger is intentionally not loaded when the/);
assert.match(bootstrap, new RegExp(`status\\.build !== "${buildId}"`));


// Editing a 2026 athlete should persist all related profile/roster changes with one compact write.
const athleteSave = section(app, "async function saveEditedAthlete(e){", "function draftOrderKeysValid(");
assert.match(athleteSave, /await writeEntities\(\[\{key:K\.A,id:oldId,value:updated\},\.\.\.changedTeams\]/,
  "athlete and affected team-roster copies should save as compact record patches");
assert.match(athleteSave, /renderCommissionerAthletes\(\)/);
assert.doesNotMatch(athleteSave, /refresh\(\)/,
  "saving an athlete should not rerender every public and Commissioner section");
const batchWriter = section(bootstrap, "function storageWriteMany(values) {", "async function flush()");
assert.match(batchWriter, /apiPutMany\(payload, updatedAt, targetYear\)/,
  "batched client writes should use one server request");
const server = fs.readFileSync(path.join(root, "server.js"), "utf8");
assert.match(server, /function seasonOverlayPath\(year, kind = "state"\)/,
  "the server stores small state and score deltas in season-specific override files");
assert.match(server, /const scoreOverlayPath = .*scores-overrides\.json\.gz|seasonOverlayPath\(target, kind\)/,
  "score edits use compact per-season delta persistence rather than whole-ledger uploads");
assert.match(server, /url\.pathname === "\/api\/state\/batch" && req\.method === "PUT"/,
  "multiple Commissioner state changes can be committed through one API request");
assert.match(server, /url\.pathname === "\/api\/state\/entities" && req\.method === "PUT"/,
  "single athlete/team edits can be persisted as compact entity patches rather than rewriting full collections");
assert.match(server, /url\.pathname === "\/api\/scoring\/result-group" && req\.method === "PUT"/,
  "a scoring edit can transmit only the selected result group instead of the complete multi-megabyte ledger");
assert.match(server, /url\.pathname === "\/api\/scoring\/records" && req\.method === "PUT"/,
  "historical attribution corrections can transmit only changed scoring records");
assert.match(app, /persistHistoricalScoreCorrections\(preview\.records,preview\.changedRecords\)/,
  "historical correction UI sends only the selected rows that actually changed");
assert.match(bootstrap, /function storageWriteScoreRecords\(records, nextScores\)/,
  "targeted historical corrections update the in-memory ledger but transmit only changed rows");
assert.match(app, /writeEntities\(\[\{key:K\.A,id:oldId,value:updated\},\.\.\.changedTeams\]/,
  "editing one athlete sends only that athlete plus affected team copies");
assert.match(app, /writeScoreGroup\(replaceGroupKey,records,nextScores\)/,
  "recording or editing a race sends only the event's scoring rows while preserving the local full ledger");
assert.match(bootstrap, /function storageWriteScoreGroup\(replaceGroupKey, records, nextScores\)/,
  "the browser stores the complete working ledger in memory but sends only a result-group delta");
assert.match(bootstrap, /function storageWriteEntities\(patches, optimisticValues = \{\}\)/,
  "single-record edits use the targeted entity-update API");
assert.match(app, /function buildHistoricalRecordIndex\(records,year=selectedSeasonYear\)/,
  "historical maintenance should build one ID/name index for the large score ledger");
assert.match(app, /recordIndex\.recordsFor\(athlete\)/,
  "athlete cleanup and division reconciliation should inspect only that athlete's score rows");
const historicalMaintenance = section(app, "function historicalAthleteMaintenancePlans(records){", "function renderHistoricalAthleteMaintenanceTool(");
assert.match(historicalMaintenance, /const recordIndex=buildHistoricalRecordIndex\(records,year\)/,
  "both archive-maintenance plans should share the same indexed record lookup");
const seasonSwitch = section(app, "async function switchCommissionerSeason(year){", "async function copyRidersFromSeason(){");
assert.doesNotMatch(seasonSwitch, /refresh\(\)/,
  "switching Commissioner archive years should not rerender the entire public website");
assert.match(app, /Do not load another season just to initialize the Commissioner dashboard/,
  "the single-athlete source picker should not fetch a second season until requested");

console.log("Commissioner performance tests passed: lazy ledger loading, authenticated active-tab rendering, paged tables, cached history work, compact athlete/team patches, event-group-only scoring saves, accurate archive counts, and lightweight year transitions.");
