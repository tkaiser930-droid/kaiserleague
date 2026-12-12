"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const bootstrap = fs.readFileSync(path.join(root, "bootstrap.js"), "utf8");
const buildId = "kf-mxon-athlete-history-flag-plates-20261211b";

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

console.log("Commissioner performance tests passed: lazy ledger loading, authenticated active-tab rendering, paged tables, cached history work, accurate archive counts, and lightweight year transitions.");
