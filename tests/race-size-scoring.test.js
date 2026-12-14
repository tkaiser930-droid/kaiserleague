"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const app = fs.readFileSync(require.resolve("../app.js"), "utf8");
const start = app.indexOf("function smxSupercrossPointsForRaceSize(");
const end = app.indexOf("\nfunction f1PointsForRaceSize", start);
assert(start >= 0 && end > start, "SMX Supercross field-size scoring helper exists");
const helperEnd = app.indexOf("\nconst SCORE_BONUSES", end);
assert(helperEnd > end, "F1 field-size scoring helper exists");
const helpers = app.slice(start, helperEnd);
const context = {
  SMX_POSITION_POINTS: [25,22,20,18,17,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1,0],
  SX_MX_POSITION_POINTS: [25,22,20,18,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1],
  F1_SPRINT_POSITION_POINTS: Array.from({ length: 22 }, (_, index) => index < 8 ? 8 - index : 0)
};
vm.runInNewContext(`${helpers}\nglobalThis.__test = { smxSupercrossPointsForRaceSize, smxRaceSizePointsDescription, f1PointsForRaceSize };`, context);
const smx20 = Array.from(context.__test.smxSupercrossPointsForRaceSize(20));
const smx22 = Array.from(context.__test.smxSupercrossPointsForRaceSize(22));
const smx24 = Array.from(context.__test.smxSupercrossPointsForRaceSize(24));
assert.equal(smx20.length, 20);
assert.deepEqual(smx20, [25,22,20,18,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1], "20-rider SMX scoring remains unchanged");
assert.equal(smx22.length, 22);
assert.deepEqual(smx22, [25,22,20,18,17,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1,0], "22-rider SMX scoring uses 25, 22, 20, 18, 17 then decreases by one to 0");
assert.equal(smx24.length, 24, "24-rider SMX scoring creates 24 finish positions");
assert.deepEqual(smx24.slice(0,22), smx22, "24-rider SMX preserves all 22-rider finish points");
assert.deepEqual(smx24.slice(22), [0,0], "23rd and 24th receive zero points in the 24-rider SMX table");
assert.match(context.__test.smxRaceSizePointsDescription(24), /23rd and 24th receiving 0 points/);
const f1_20 = Array.from(context.__test.f1PointsForRaceSize(20));
const f1_22 = Array.from(context.__test.f1PointsForRaceSize(22));
const f1_24 = Array.from(context.__test.f1PointsForRaceSize(24));
assert.equal(f1_20.length, 20);
assert.deepEqual(f1_20, [25,22,20,18,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1], "20-driver F1 Grand Prix mirrors the 20-rider Supercross table");
assert.deepEqual(f1_22, [25,22,20,18,17,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1,0]);
assert.equal(f1_24.length, 24);
assert.deepEqual(f1_24.slice(0,22), f1_22, "24-driver F1 uses the same points as the 22-driver table");
assert.deepEqual(f1_24.slice(22), [0,0], "23rd and 24th receive zero points");
const sprint24 = Array.from(context.__test.f1PointsForRaceSize(24, "Sprint"));
assert.deepEqual(sprint24.slice(0,8), [8,7,6,5,4,3,2,1], "Sprint points remain unchanged");
assert.ok(sprint24.slice(8).every(points => points === 0), "all remaining Sprint finish positions score zero");
assert.match(app, /raceSize:config\.raceSize\|\|0/, "the selected race size is saved with each scored segment");

const configStart = app.indexOf("function scoreFormatConfig(){");
const configEnd = app.indexOf("\nfunction updateScoreModeControls", configStart);
assert(configStart >= 0 && configEnd > configStart, "scoring format configuration is available for direct tests");
const configSource = app.slice(configStart, configEnd);
const ui = {
  scoreSeries: { value: "SMX" },
  scoreSmxEventType: { value: "SMX" },
  scoreSmxSupercrossFormat: { value: "Standard" },
  scoreRaceSize: { value: "20" },
  scoreRound: { value: "1" }
};
const configContext = {
  $: id => ui[id] || null,
  clean: value => String(value ?? "").trim(),
  selectedScoreScheduleEvent: () => null,
  scorePhaseOptions: () => ["Grand Prix", "Sprint"],
  scoringPhase: "Grand Prix",
  currentSmxEventType: () => ui.scoreSmxEventType.value,
  selectedScoringRaceSize: series => {
    const allowed = series === "F1" ? [20,22,24] : series === "MotoGP" ? [22,24] : [20,22,24];
    const selected = Number(ui.scoreRaceSize.value);
    return allowed.includes(selected) ? selected : (["F1","MotoGP"].includes(series) ? 22 : 20);
  },
  smxSupercrossPointsForRaceSize: context.__test.smxSupercrossPointsForRaceSize,
  SMX_POSITION_POINTS: context.SMX_POSITION_POINTS,
  SX_MX_POSITION_POINTS: context.SX_MX_POSITION_POINTS,
  MOTOCROSS_POSITION_POINTS: Array.from({ length: 40 }, (_, index) => index < 20 ? [25,22,20,18,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1][index] : 0),
  MXGP_QUALIFYING_RACE_POINTS: Array.from({ length: 40 }, (_, index) => index < 10 ? 10 - index : 0),
  SCORE_BONUSES: {},
  GRAND_PRIX_BONUSES: [["fastestQualifier", "Fastest qualifier", 3], ["fastestLap", "Fastest lap", 1]],
  MOTOGP_SPRINT_POSITION_POINTS: [12,9,7,6,5,4,3,2,1,...Array(13).fill(0)]
};
vm.runInNewContext(`${configSource}\nglobalThis.__config = scoreFormatConfig;`, configContext);
let smxConfig = configContext.__config();
assert.equal(smxConfig.rowCount, 20, "SMX main-event defaults to 20 positions");
assert.equal(smxConfig.raceSize, 20, "SMX main-event saves the selected 20-rider format");
assert.deepEqual(Array.from(smxConfig.positionPoints), [25,22,20,18,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1]);
ui.scoreRaceSize.value = "22";
smxConfig = configContext.__config();
assert.equal(smxConfig.rowCount, 22, "SMX main-event expands to 22 scoring positions");
assert.equal(smxConfig.raceSize, 22, "SMX main-event saves the selected 22-rider format");
assert.deepEqual(Array.from(smxConfig.positionPoints), [25,22,20,18,17,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1,0]);
ui.scoreRaceSize.value = "24";
smxConfig = configContext.__config();
assert.equal(smxConfig.rowCount, 24, "SMX main-event creates 24 scoring positions");
assert.equal(smxConfig.raceSize, 24, "SMX main-event saves the selected 24-rider format");
assert.deepEqual(Array.from(smxConfig.positionPoints).slice(0,22), [25,22,20,18,17,16,15,14,13,12,11,10,9,8,7,6,5,4,3,2,1,0]);
assert.deepEqual(Array.from(smxConfig.positionPoints).slice(22), [0,0], "SMX 24-rider places 23 and 24 receive zero points");
assert.deepEqual(JSON.parse(JSON.stringify(smxConfig.bonuses.map(([key, label, points]) => [key, points]))), [
  ["fastestQualifier", 2], ["moto1FastestLap", 1], ["moto2FastestLap", 1], ["moto1Winner", 3], ["moto2Winner", 3]
], "SMX bonuses are unchanged in the 22-rider format");
ui.scoreRaceSize.value = "22";
ui.scoreRound.value = "2";
smxConfig = configContext.__config();
assert.equal(smxConfig.multiplier, 2, "SMX Round 2 multiplier remains active with the 22-rider format");
assert.deepEqual(Array.from(smxConfig.positionPoints).slice(0, 5).map(points => points * smxConfig.multiplier), [50,44,40,36,34]);
ui.scoreRound.value = "3";
smxConfig = configContext.__config();
assert.equal(smxConfig.multiplier, 3, "SMX Round 3 multiplier remains active with the 22-rider format");
ui.scoreRound.value = "1";
ui.scoreSmxEventType.value = "Supercross";
ui.scoreSmxSupercrossFormat.value = "Triple Crown";
smxConfig = configContext.__config();
assert.equal(smxConfig.rowCount, 22, "Supercross still supports the 22-rider format");
assert.equal(smxConfig.supercrossScoringFormat, "Triple Crown");
ui.scoreSmxSupercrossFormat.value = "Standard";
smxConfig = configContext.__config();
assert.equal(smxConfig.rowCount, 22, "standard Supercross retains the 22-rider format");
ui.scoreRaceSize.value = "24";
smxConfig = configContext.__config();
assert.equal(smxConfig.rowCount, 24, "standard Supercross supports a 24-rider field");
assert.deepEqual(Array.from(smxConfig.positionPoints).slice(22), [0,0]);
ui.scoreSmxSupercrossFormat.value = "Triple Crown";
smxConfig = configContext.__config();
assert.equal(smxConfig.supercrossScoringFormat, "Triple Crown");
ui.scoreRaceSize.value = "24";
smxConfig = configContext.__config();
assert.equal(smxConfig.rowCount, 24, "Triple Crown Supercross supports a 24-rider field");
assert.deepEqual(Array.from(smxConfig.positionPoints).slice(22), [0,0]);

ui.scoreSeries.value = "MotoGP";
ui.scoreRaceSize.value = "22";
configContext.scoringPhase = "Grand Prix";
let motogpConfig = configContext.__config();
assert.equal(motogpConfig.rowCount, 22, "MotoGP defaults to a 22-rider field");
assert.equal(motogpConfig.raceSize, 22, "MotoGP saves its selected 22-rider field size");
assert.equal(Array.from(motogpConfig.positionPoints).length, 22, "MotoGP 22-rider Grand Prix creates 22 scoring rows");
const motogpGp22 = Array.from(motogpConfig.positionPoints);
ui.scoreRaceSize.value = "24";
motogpConfig = configContext.__config();
assert.equal(motogpConfig.rowCount, 24, "MotoGP 24-rider Grand Prix creates 24 scoring rows");
assert.equal(motogpConfig.raceSize, 24, "MotoGP saves the selected 24-rider field size");
assert.deepEqual(Array.from(motogpConfig.positionPoints).slice(0, 22), motogpGp22, "MotoGP 24-rider Grand Prix preserves all existing first-22 finish points");
assert.deepEqual(Array.from(motogpConfig.positionPoints).slice(22), [0,0], "MotoGP Grand Prix positions 23 and 24 score zero");
configContext.scoringPhase = "Sprint";
motogpConfig = configContext.__config();
assert.equal(motogpConfig.rowCount, 24, "MotoGP 24-rider Sprint creates 24 scoring rows");
assert.deepEqual(Array.from(motogpConfig.positionPoints).slice(0, 9), [12,9,7,6,5,4,3,2,1], "MotoGP Sprint points remain unchanged through 9th");
assert.ok(Array.from(motogpConfig.positionPoints).slice(9).every(points => points === 0), "MotoGP 24-rider Sprint awards zero after 9th");
assert.deepEqual(JSON.parse(JSON.stringify(motogpConfig.bonuses.map(([key,label,points]) => [key,points]))), [["fastestQualifier",3],["fastestLap",1]], "MotoGP fastest-qualifier and fastest-lap bonuses remain unchanged at 24 riders");
ui.scoreSeries.value = "SMX";
ui.scoreRaceSize.value = "20";
configContext.scoringPhase = "Grand Prix";

assert.match(app, /raceSizeWrap\.hidden=!\(isSupercross\|\|isSmxMainEvent\|\|isF1\|\|isMotoGP\)/, "race-size selector is visible for SMX main events, Supercross, F1, and MotoGP");
assert.match(app, /choices=isF1\?\[20,22,24\]:isMotoGP\?\[22,24\]:\[20,22,24\]/, "SMX selector offers 20-, 22-, and 24-rider formats, while MotoGP offers 22 and 24");
assert.match(app, /\[\"F1\",\"MotoGP\"\]\.includes\(series\.value\)\?\"22\":\"20\"/, "switching into MotoGP defaults the race size to 22");
assert.match(app, /\[\"F1\",\"MotoGP\"\]\.includes\(group\.series\)\?22:20/, "editing existing MotoGP scoring restores the saved size or defaults legacy records to 22");
assert.match(app, /first\.raceSize/, "editing a scored event restores its original field size");
assert.match(app, /Fastest qualifier \+3 and fastest lap \+1/, "F1 bonus values remain unchanged");
const commissioner = fs.readFileSync(require.resolve("../commissioner.html"), "utf8");
assert.match(commissioner, /id="scoreRaceSize"/, "commissioner scoring includes the race-size selector");
assert.match(commissioner, /id="scoredEventSeriesFilter"/, "previously scored events can be filtered by series before editing");
assert.match(commissioner, /id="scoredEventDivisionFilter"/, "previously scored events can be filtered by division before editing");
assert.match(commissioner, /id="scoredEventSearch"/, "previously scored events can be searched before editing");
assert.match(app, /const seriesGroups=allGroups\.filter\(g=>!seriesFilter\|\|g\.series===seriesFilter\)/, "scored-event list applies the selected series filter");
assert.match(app, /function beginEditScoring\(groupKey\)/, "filtered scored-event entries retain the normal edit workflow");
console.log("Race size and scoring-edit filter tests passed: SMX 20/22/24, F1 20/22/24, MotoGP 22/24 Grand Prix and Sprint, bonus preservation, and series/division/event filters.");
