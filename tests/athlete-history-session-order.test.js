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
  eventRoom: value => ["CAN", "CAN 250", "CAN 450", "CAN250", "CAN450"].includes(String(value ?? "").trim()) ? "Triple Crown Series" : (["250", "450"].includes(String(value ?? "").trim()) ? "SMX" : (["MXGP", "MX2"].includes(String(value ?? "").trim()) ? "MXGP" : String(value ?? "").trim()))
};
vm.runInNewContext(`${app.slice(appStart, appEnd)}\nglobalThis.__historySort = sortAthleteHistoryRecords; globalThis.__historyPhase = athleteHistoryDisplayPhase;`, appContext);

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
  "mxgp-moto2", "mxgp-moto1", "mxgp-qualifying",
  "tcs-moto2", "tcs-moto1",
  "f1-gp", "f1-sprint"
], "newest events appear first and later sessions appear above earlier sessions within each event");

// CAN 450: a later-entered result from Deschambault must not appear newer
// than Walton when the schedule says Deschambault was held first.
const scheduledEvents = [
  { id: "can-walton", series: "Triple Crown Series", round: 9, name: "Walton", date: "2026-08-16", eventType: "Stage 1" },
  { id: "can-descha", series: "Triple Crown Series", round: 8, name: "Deschambault", date: "2026-08-09", eventType: "Stage 1" },
  { id: "smx-final", series: "SMX", round: 3, name: "SMX Finale", date: "2026-09-20" },
  { id: "mxgp-gp", series: "MXGP", round: 12, name: "MXGP Finale", date: "2026-09-13" },
  { id: "f1-gp", series: "F1", round: 15, name: "Italian Grand Prix", date: "2026-09-06" },
  { id: "motogp-gp", series: "MotoGP", round: 18, name: "San Marino Grand Prix", date: "2026-08-30" },
  { id: "mxon-event", series: "MXON", round: 1, name: "MXON", date: "2026-09-27" }
];
const serverStart = server.indexOf("function athleteHistorySeriesKey(");
const serverEnd = server.indexOf("const DRAFT_PROJECTION_ROOMS", serverStart);
assert(serverStart >= 0 && serverEnd > serverStart, "server athlete-history ordering helpers exist");
const serverContext = { normalizedName: value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, "") };
vm.runInNewContext(`${server.slice(serverStart, serverEnd)}\nglobalThis.__historySort = sortAthleteHistoryRecords; globalThis.__resolveScheduled = resolveAthleteHistoryScheduledEvent; globalThis.__historyDate = athleteHistoryEventDate; globalThis.__historyPhase = athleteHistoryDisplayPhase;`, serverContext);
const deschambaultScheduled = serverContext.__resolveScheduled({ series: "Triple Crown Series", division: "CAN 450", event: "MX Deschambault", round: 8 }, scheduledEvents);
const waltonScheduled = serverContext.__resolveScheduled({ series: "CAN 450", division: "CAN 450", event: "Walton", round: 9 }, scheduledEvents);
assert.equal(deschambaultScheduled?.date, "2026-08-09", "CAN 450 Deschambault resolves to its scheduled date even without a saved scheduled-event ID");
assert.equal(waltonScheduled?.date, "2026-08-16", "CAN 450 Walton resolves to its scheduled date even without a saved scheduled-event ID");
assert.equal(serverContext.__historyDate({ series: "Triple Crown Series", division: "CAN 450", event: "MX Deschambault", round: 8, eventDate: "2026-08-22" }, scheduledEvents), "2026-08-09", "the scheduled date overrides a stale recorded event date");
for (const [series, division, event, round, expectedDate] of [
  ["SMX", "450", "SMX Finale", 3, "2026-09-20"],
  ["MXGP", "MXGP", "MXGP Finale", 12, "2026-09-13"],
  ["F1", "F1", "Italian Grand Prix", 15, "2026-09-06"],
  ["MotoGP", "MotoGP", "San Marino Grand Prix", 18, "2026-08-30"],
  ["MXON", "MXON", "MXON", 1, "2026-09-27"]
]) {
  assert.equal(serverContext.__historyDate({ series, division, event, round }, scheduledEvents), expectedDate, `${series} athlete history resolves its event date from the matching series schedule`);
}
const recoveredCanRecords = [
  { id: "deschambault", seasonYear: 2026, series: "Triple Crown Series", division: "CAN 450", event: "MX Deschambault", round: 8, eventDate: deschambaultScheduled.date, recordedAt: "2026-08-20T18:00:00Z", scoringPhase: "Moto 2" },
  { id: "walton", seasonYear: 2026, series: "Triple Crown Series", division: "CAN 450", event: "Walton", round: 9, eventDate: waltonScheduled.date, recordedAt: "2026-08-17T18:00:00Z", scoringPhase: "Moto 1" }
];
assert.deepEqual(Array.from(appContext.__historySort(recoveredCanRecords), record => record.id), ["walton", "deschambault"], "the event scheduled later is shown first even when the older event was scored later");

// Older Triple Crown entries use Race 1/Race 2 labels, display as Moto 1/Moto 2,
// and follow newest-session-first presentation (Moto 2 above Moto 1).
assert.equal(appContext.__historyPhase({ series: "Triple Crown Series", scoringPhase: "Race 1" }), "Moto 1", "TCS Race 1 history is displayed as Moto 1");
assert.equal(appContext.__historyPhase({ series: "CAN 450", scoringPhase: "Race 2" }), "Moto 2", "TCS Race 2 history is displayed as Moto 2");
const legacyTcsRows = [
  { id: "tcs-race2", seasonYear: 2026, series: "Triple Crown Series", division: "CAN 450", event: "Walton", round: 9, eventDate: "2026-08-16", scoringPhase: "Race 2", recordedAt: "2026-08-16T22:00:00Z" },
  { id: "tcs-race1", seasonYear: 2026, series: "Triple Crown Series", division: "CAN 450", event: "Walton", round: 9, eventDate: "2026-08-16", scoringPhase: "Race 1", recordedAt: "2026-08-16T20:00:00Z" }
];
assert.deepEqual(Array.from(appContext.__historySort(legacyTcsRows), record => record.id), ["tcs-race2", "tcs-race1"], "Triple Crown legacy race labels sort newest-first as Moto 2 then Moto 1");

const newestSessionRecords = [
  { id: "mxon-moto3", seasonYear: 2026, series: "MXON", division: "MXON", event: "MXON", round: 1, eventDate: "2026-09-27", scoringPhase: "Moto 3" },
  { id: "mxon-moto2", seasonYear: 2026, series: "MXON", division: "MXON", event: "MXON", round: 1, eventDate: "2026-09-27", scoringPhase: "Moto 2" },
  { id: "mxon-moto1", seasonYear: 2026, series: "MXON", division: "MXON", event: "MXON", round: 1, eventDate: "2026-09-27", scoringPhase: "Moto 1" },
  { id: "mxon-open-qual", seasonYear: 2026, series: "MXON", division: "MXON", event: "MXON", round: 1, eventDate: "2026-09-27", scoringPhase: "Open Qualifying Race" },
  { id: "mxon-mxgp-qual", seasonYear: 2026, series: "MXON", division: "MXON", event: "MXON", round: 1, eventDate: "2026-09-27", scoringPhase: "MXGP Qualifying Race" },
  { id: "mxon-mx2-qual", seasonYear: 2026, series: "MXON", division: "MXON", event: "MXON", round: 1, eventDate: "2026-09-27", scoringPhase: "MX2 Qualifying Race" },
  { id: "motogp-gp", seasonYear: 2026, series: "MotoGP", division: "MotoGP", event: "Italy", round: 8, eventDate: "2026-06-01", scoringPhase: "Grand Prix" },
  { id: "motogp-sprint", seasonYear: 2026, series: "MotoGP", division: "MotoGP", event: "Italy", round: 8, eventDate: "2026-06-01", scoringPhase: "Sprint" }
];
assert.deepEqual(Array.from(appContext.__historySort(newestSessionRecords), record => record.id), [
  "mxon-moto3", "mxon-moto2", "mxon-moto1", "mxon-open-qual", "mxon-mxgp-qual", "mxon-mx2-qual",
  "motogp-gp", "motogp-sprint"
], "MXON, MotoGP and all other sessions display in reverse chronological order within each event");
assert.deepEqual(Array.from(serverContext.__historySort(newestSessionRecords), record => record.id), Array.from(appContext.__historySort(newestSessionRecords), record => record.id), "server and browser agree on newest-session-first order");

assert.deepEqual(Array.from(serverContext.__historySort(sourceRecords), record => record.id), ordered, "the public API returns the same event/session order as the athlete profile");
assert.match(server, /const records = sortAthleteHistoryRecords\(seasons\.flatMap\(season => season\.records \|\| \[\]\)\)/, "public athlete-history API uses the event-aware ordering");
assert.match(server, /resolveAthleteHistoryScheduledEvent\(record, scheduledEvents\)/, "history API recovers event dates from the season schedule when score snapshots are missing");
assert.match(server, /eventDate: athleteHistoryEventDate\(record, scheduledEvents\)/, "history records use the scheduled event date before a stale scoring timestamp");
assert.match(app, /const historyPhase=athleteHistoryDisplayPhase\(record\)/, "athlete history displays normalized TCS Moto 1 and Moto 2 labels");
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
