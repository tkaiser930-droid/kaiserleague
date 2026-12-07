"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const app = fs.readFileSync(require.resolve("../app.js"), "utf8");
const server = fs.readFileSync(require.resolve("../server.js"), "utf8");

const appStart = app.indexOf("function athleteResultDateValue(");
const appEnd = app.indexOf("\nfunction athleteResultDateLabel(", appStart);
assert(appStart >= 0 && appEnd > appStart, "athlete history ordering helpers exist");
const appContext = {
  clean: value => String(value ?? "").trim(),
  norm: value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, ""),
  canonicalScoreSeries: value => String(value ?? "").trim() === "CAN" ? "Triple Crown Series" : String(value ?? "").trim(),
  eventRoom: value => String(value ?? "").trim()
};
vm.runInNewContext(`${app.slice(appStart, appEnd)}\nglobalThis.__historySort = sortAthleteHistoryRecords;`, appContext);

const sourceRecords = [
  { id: "mxgp-moto2", seasonYear: 2026, series: "MXGP", division: "MXGP", event: "Great Britain", round: 8, scheduledEventId: "mxgp-gb-2026", eventDate: "2026-06-07", scoringPhase: "Moto 2", recordedAt: "2026-06-08T12:00:00Z", place: 2 },
  { id: "mxgp-moto1", seasonYear: 2026, series: "MXGP", division: "MXGP", event: "Great Britain", round: 8, scheduledEventId: "mxgp-gb-2026", eventDate: "2026-06-07", scoringPhase: "Moto 1", recordedAt: "2026-06-08T11:00:00Z", place: 3 },
  { id: "mxgp-qualifying", seasonYear: 2026, series: "MXGP", division: "MXGP", event: "Great Britain", round: 8, scheduledEventId: "mxgp-gb-2026", eventDate: "2026-06-07", scoringPhase: "Qualifying Race", recordedAt: "2026-06-08T10:00:00Z", place: 4 },
  { id: "f1-gp", seasonYear: 2025, series: "F1", division: "F1", event: "China", round: 2, scheduledEventId: "f1-china-2025", eventDate: "2025-03-23", scoringPhase: "Grand Prix", recordedAt: "2025-03-23T10:00:00Z", place: 8 },
  { id: "f1-sprint", seasonYear: 2025, series: "F1", division: "F1", event: "China", round: 2, scheduledEventId: "f1-china-2025", eventDate: "2025-03-23", scoringPhase: "Sprint", recordedAt: "2025-03-22T10:00:00Z", place: 2 },
  { id: "tcs-moto2", seasonYear: 2025, series: "Triple Crown Series", division: "CAN 250", event: "RedBud", round: 4, scheduledEventId: "tcs-redbud-2025", eventDate: "2025-06-14", scoringPhase: "Moto 2", recordedAt: "2025-06-14T22:00:00Z", place: 1 },
  { id: "tcs-moto1", seasonYear: 2025, series: "Triple Crown Series", division: "CAN 250", event: "RedBud", round: 4, scheduledEventId: "tcs-redbud-2025", eventDate: "2025-06-14", scoringPhase: "Moto 1", recordedAt: "2025-06-14T20:00:00Z", place: 2 },
  { id: "latest-event", seasonYear: 2026, series: "SMX", division: "450", event: "Finale", round: 3, scheduledEventId: "smx-final-2026", eventDate: "2026-09-20", scoringPhase: "", recordedAt: "2026-09-20T22:00:00Z", place: 6 }
];
const ordered = Array.from(appContext.__historySort(sourceRecords), record => record.id);
assert.deepEqual(ordered, [
  "latest-event",
  "mxgp-qualifying", "mxgp-moto1", "mxgp-moto2",
  "tcs-moto1", "tcs-moto2",
  "f1-sprint", "f1-gp"
], "events are ordered by event date and sessions within an event follow when they were held");

const serverStart = server.indexOf("function athleteHistorySeriesKey(");
const serverEnd = server.indexOf("const DRAFT_PROJECTION_ROOMS", serverStart);
assert(serverStart >= 0 && serverEnd > serverStart, "server athlete-history ordering helpers exist");
const serverContext = { normalizedName: value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "") };
vm.runInNewContext(`${server.slice(serverStart, serverEnd)}\nglobalThis.__historySort = sortAthleteHistoryRecords;`, serverContext);
assert.deepEqual(Array.from(serverContext.__historySort(sourceRecords), record => record.id), ordered, "the public API returns the same event/session order as the athlete profile");
assert.match(server, /const records = sortAthleteHistoryRecords\(seasons\.flatMap\(season => season\.records \|\| \[\]\)\)/, "public athlete-history API uses the event-aware ordering");
assert.match(app, /records=sortAthleteHistoryRecords\(result\.records\)/, "athlete profile applies the event-aware ordering consistently");

// Triple Crown Series Moto 1 is the only Canadian TCS session with the
// fastest-qualifier checkbox; Moto 2 must not get an extra qualifier bonus.
const qualifierStart = app.indexOf("function shouldAutoSelectFastestQualifier(");
const qualifierEnd = app.indexOf("\nfunction applyOfficialResults(", qualifierStart);
assert(qualifierStart >= 0 && qualifierEnd > qualifierStart, "fastest-qualifier auto-selection helper exists");
const qualifierContext = {};
vm.runInNewContext(`${app.slice(qualifierStart, qualifierEnd)}\nglobalThis.__shouldSelect = shouldAutoSelectFastestQualifier;`, qualifierContext);
assert.equal(qualifierContext.__shouldSelect("Triple Crown Series", "", "Moto 1"), true, "TCS Moto 1 preselects parsed fastest qualifier");
assert.equal(qualifierContext.__shouldSelect("Triple Crown Series", "", "Moto 2"), false, "TCS Moto 2 does not repeat the fastest-qualifier bonus");
assert.match(app, /if\(shouldAutoSelectFastestQualifier\(selectedScoringSeries,[\s\S]*?fastestQualifierBonus\)/, "parsed fastest-qualifier is applied to the scoring grid when the series/phase allows it");
assert.match(app, /series==="Triple Crown Series"\)return scoringPhase==="Moto 1"/, "Triple Crown Series only grants the fastest-qualifier control on Moto 1");

// Actual draft picks resolve their current athlete profile and use its current
// class-specific number and championship checkbox flags, not stale pick-time
// or scoring-time plate colors.
const draftStart = app.indexOf("function draftPickAthleteHTML(");
const draftEnd = app.indexOf("\nfunction draftOrder(", draftStart);
assert(draftStart >= 0 && draftEnd > draftStart, "draft pick athlete renderer exists");
assert.match(app.slice(draftStart, draftEnd), /athleteNumberForSeries\(current,displaySeries\)/, "draft number comes from the current class-specific athlete number");
assert.match(app.slice(draftStart, draftEnd), /delete plateAthlete\.numberPlateBackgroundAtScoring[\s\S]*delete plateAthlete\.pointsLeaderAtScoring/, "draft plates discard stale scoring-time color snapshots and use current checkboxes");
assert.match(app.slice(draftStart, draftEnd), /byNameAndClass=byName\.find/, "draft picks can resolve a current profile when an older season-specific athlete ID no longer matches");
assert.match(app, /draftPickAthleteHTML\(p,room\)/, "draft picks render through the current-athlete plate renderer");
assert.match(server, /pointsLeader: athlete\.pointsLeader === true,[\s\S]*reigningSMXChampion: athlete\.reigningSMXChampion === true,[\s\S]*reigningTripleCrownChampion: athlete\.reigningTripleCrownChampion === true,[\s\S]*reigningWorldChampion: athlete\.reigningWorldChampion === true/, "projected draft API supplies current championship checkbox states");
assert.match(app, /draftPointsLeader:athlete\?!!athlete\.pointsLeader:false,[\s\S]*draftReigningSMXChampion/, "draft pick snapshots title checkbox states as fallback when the current athlete profile is unavailable");

// Exercise the actual draft pick renderer with a saved pick whose ID and
// number are stale. It must resolve the current profile by name/class and
// use the current Commissioner championship checkbox for its plate colors.
const draftHelper = app.slice(draftStart, draftEnd);
const liveAthlete = {
  id: "live-eli-tomac", name: "Eli Tomac", primarySeries: "450", class: "450", number: "3",
  secondarySeries: [], secondaryNumbers: {}, manufacturer: "KTM", raceTeam: "Red Bull KTM Factory Racing",
  pointsLeader: false, reigningSMXChampion: true, reigningTripleCrownChampion: false,
  reigningWorldChampion: false, reigningMXONChampion: false,
  numberPlateBackgroundAtScoring: "#E60012", numberPlateInkAtScoring: "#FFFFFF", pointsLeaderAtScoring: true
};
const draftRuntime = {
  clean: value => String(value ?? "").trim(),
  norm: value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, ""),
  esc: value => String(value ?? "").replace(/[&<>"']/g, character => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;", "'":"&#39;"}[character])),
  cls: athlete => String(athlete?.primarySeries || athlete?.class || athlete?.riderClass || athlete?.category || athlete?.series || "450").trim(),
  name: athlete => String(athlete?.name || athlete?.riderName || "Unnamed athlete"),
  id: athlete => String(athlete?.id ?? athlete?.riderId ?? ""),
  athletes: () => [liveAthlete],
  athleteSeriesForDraftRoom: () => "450",
  athleteNumberForSeries: athlete => String(athlete?.number || ""),
  riderFromPick: () => { throw new Error("The current live profile should be used instead of the stale pick snapshot."); }
};
const plateRuntimeStart = app.indexOf("const BRAND={");
const plateRuntimeEnd = app.indexOf("function normalizeNumber", plateRuntimeStart);
const plateRuntime = app.slice(plateRuntimeStart, plateRuntimeEnd);
vm.runInNewContext(`${plateRuntime}
function athleteNameHTML(athlete, withNumber, detail, displaySeries, number){const current={...athlete,primarySeries:displaySeries,class:displaySeries};return numberHTML(number,current.manufacturer,current);}
${draftHelper}
globalThis.__renderDraftPick=draftPickAthleteHTML;`, draftRuntime);
const livePlateHTML = draftRuntime.__renderDraftPick({
  athleteId: "old-season-id", athleteName: "Eli Tomac", athleteClass: "450", athleteDraftSeries: "450",
  riderNumber: "17", manufacturer: "Honda", draftPointsLeader: true, draftReigningSMXChampion: false
}, "SMX");
assert.match(livePlateHTML, />3<\/span>/, "draft number plate uses the current athlete number, not the saved pick number");
assert.match(livePlateHTML, /--number-color:#6B2FB9;--number-ink:#F2D16B/, "draft number plate uses the current SMX champion checkbox color");
assert.doesNotMatch(livePlateHTML, /#E60012|>17<\/span>/, "draft number plate ignores stale points-leader snapshots and saved pick number when a current profile exists");

console.log("Athlete history event ordering, TCS fastest qualifier, and current draft number plate tests passed.");
