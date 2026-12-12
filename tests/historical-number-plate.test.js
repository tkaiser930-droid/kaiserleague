"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const app = fs.readFileSync(require.resolve("../app.js"), "utf8");
const start = app.indexOf("const BRAND={");
const end = app.indexOf("function normalizeNumber", start);
assert(start >= 0 && end > start, "number-plate and historical snapshot helpers exist");
const context = {
  clean: value => String(value ?? "").trim(),
  norm: value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, ""),
  esc: value => String(value ?? "").replace(/[&<>"']/g, character => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[character]),
  cls: athlete => String(athlete?.primarySeries || athlete?.class || athlete?.riderClass || athlete?.category || athlete?.series || "450").trim(),
  flagEmoji: value => value === "NZ" ? "🇳🇿" : value === "GB" ? "🇬🇧" : "",
  normalizeNationality: value => /^[A-Z]{2}$/.test(String(value||"")) ? String(value) : "",
  countryName: value => ({NZ:"New Zealand",GB:"United Kingdom"}[value]||""),
  KNOWN_NATIONALITY: {},
  mcolor: () => "#777777",
  raceTeamBrand: () => null
};
vm.runInNewContext(`${app.slice(start,end)}\nglobalThis.__test={numberHTML,numberPlateColors,athletePlateSnapshotFromRecord,athletePlateScoringSnapshot};`, context);
const plate = (flags, series = "450") => context.__test.numberHTML("18", "Honda", { class: series, manufacturer: "Honda", ...flags });
assert.match(plate({ pointsLeader: true }), /--number-color:#E60012;--number-ink:#FFFFFF/, "points leader keeps the red plate with white numbers");
assert.match(plate({ reigningSMXChampion: true }), /--number-color:#6B2FB9;--number-ink:#F2D16B/, "reigning SMX champion keeps the purple/gold plate");
assert.match(plate({ reigningTripleCrownChampion: true }, "CAN 450"), /--number-color:#6B2FB9;--number-ink:#F2D16B/, "Triple Crown champion styling applies to Triple Crown Series divisions");
assert.match(plate({ reigningSMXChampion: true }, "CAN 450"), /--number-color:#FFFFFF;--number-ink:#000000/, "SMX champion status does not override Triple Crown Series plates");
assert.match(plate({ reigningTripleCrownChampion: true }, "450"), /--number-color:#FFFFFF;--number-ink:#000000/, "Triple Crown Series champion status does not override SMX plates");
assert.match(plate({ reigningWorldChampion: true }, "CAN 450"), /--number-color:#FFFFFF;--number-ink:#000000/, "World Champion status does not override Triple Crown Series plates");
assert.match(plate({ reigningWorldChampion: true }, "MXGP"), /--number-color:#000000;--number-ink:#F2D16B/, "World Champion styling applies to MXGP divisions");
assert.match(plate({ reigningWorldChampion: true }, "F1"), /--number-color:#000000;--number-ink:#F2D16B/, "World Champion styling applies to F1 with gold numbers on black");
assert.match(plate({ reigningWorldChampion: true }, "MotoGP"), /--number-color:#000000;--number-ink:#F2D16B/, "World Champion styling applies to MotoGP with gold numbers on black");
assert.match(plate({ reigningWorldChampion: true }, "450"), /--number-color:#FFFFFF;--number-ink:#000000/, "World Champion status does not override SMX plates");
for (const division of ["MXON MXGP", "MXON MX2", "MXON Open"]) {
  const regularMxon = context.__test.numberHTML("5", "KTM", { class: division, nationality: "NZ" });
  assert.match(regularMxon, /race-number-mxon-regular/, `${division} uses the regular MXON flag plate`);
  assert.match(regularMxon, /🇳🇿/, `${division} uses the rider country flag as the plate background`);
  assert.match(regularMxon, /race-number-mxon-regular-value[^>]*>5</, `${division} displays the assigned rider number`);
  assert.doesNotMatch(regularMxon, /--number-color:/, `${division} does not fall back to the generic class plate colors`);
}
const historic = context.__test.athletePlateSnapshotFromRecord(
  { class: "450", pointsLeader: true, reigningSMXChampion: false, reigningTripleCrownChampion: false, reigningWorldChampion: false, raceTeam: "Current Team", manufacturer: "Honda" },
  { riderPointsLeaderAtScoring: false, riderSMXChampionAtScoring: true, riderTripleCrownChampionAtScoring: false, riderWorldChampionAtScoring: false, riderRaceTeam: "Scoring Team", manufacturer: "KTM" }
);
assert.equal(historic.pointsLeader, false, "current points-leader status cannot leak into an older scoring snapshot");
assert.equal(historic.reigningSMXChampion, true);
assert.equal(historic.raceTeam, "Scoring Team");
assert.equal(historic.manufacturer, "KTM");
assert.match(context.__test.numberHTML("18", historic.manufacturer, historic), /--number-color:#6B2FB9;--number-ink:#F2D16B/, "historical profile uses status captured on the scored result");
const legacyWorldOnSMX = context.__test.athletePlateSnapshotFromRecord({ class: "450" }, {
  series: "SMX", division: "450", riderWorldChampionAtScoring: true,
  riderNumberPlateBackgroundAtScoring: "#000000", riderNumberPlateInkAtScoring: "#F2D16B"
});
assert.match(context.__test.numberHTML("18", "Honda", legacyWorldOnSMX), /--number-color:#FFFFFF;--number-ink:#000000/, "legacy historical World Champion color is corrected for SMX records");
const legacyTripleCrownOnSMX = context.__test.athletePlateSnapshotFromRecord({ class: "450" }, {
  series: "SMX", division: "450", riderTripleCrownChampionAtScoring: true,
  riderNumberPlateBackgroundAtScoring: "#6B2FB9", riderNumberPlateInkAtScoring: "#F2D16B"
});
assert.match(context.__test.numberHTML("18", "Honda", legacyTripleCrownOnSMX), /--number-color:#FFFFFF;--number-ink:#000000/, "legacy Triple Crown Series color is corrected for SMX records");
const secondaryDivisionPlate = context.__test.athletePlateScoringSnapshot(
  { class: "450", manufacturer: "Honda", pointsLeader: false, reigningSMXChampion: false, reigningTripleCrownChampion: false, reigningWorldChampion: false },
  "250"
);
assert.equal(secondaryDivisionPlate.riderNumberPlateBackgroundAtScoring, "#000000", "secondary-class scoring snapshots use the scored division's plate scheme");
assert.equal(secondaryDivisionPlate.riderNumberPlateInkAtScoring, "#FFFFFF");
const storedTeamPlate = context.__test.athletePlateSnapshotFromRecord(
  { class: "F1", raceTeam: "Current team", manufacturer: "Mercedes" },
  { riderRaceTeam: "Scoring team", manufacturer: "Mercedes", riderNumberPlateBackgroundAtScoring: "#000000", riderNumberPlateInkAtScoring: "#ABCDEF" }
);
assert.match(context.__test.numberHTML("44", "Mercedes", storedTeamPlate), /--number-color:#000000;--number-ink:#ABCDEF/, "saved team plate colors override later team-branding changes");
const historicF1WorldChampion = context.__test.athletePlateSnapshotFromRecord({ class: "F1", raceTeam: "Mercedes", manufacturer: "Mercedes" }, {
  series: "F1", riderWorldChampionAtScoring: true,
  riderNumberPlateBackgroundAtScoring: "#000000", riderNumberPlateInkAtScoring: "#F2D16B"
});
assert.match(context.__test.numberHTML("44", "Mercedes", historicF1WorldChampion), /--number-color:#000000;--number-ink:#F2D16B/, "historical F1 results retain World Champion plate styling");
const historicMotoGPWorldChampion = context.__test.athletePlateSnapshotFromRecord({ class: "MotoGP", raceTeam: "Ducati Lenovo", manufacturer: "Ducati" }, {
  series: "MotoGP", riderWorldChampionAtScoring: true,
  riderNumberPlateBackgroundAtScoring: "#000000", riderNumberPlateInkAtScoring: "#F2D16B"
});
assert.match(context.__test.numberHTML("93", "Ducati", historicMotoGPWorldChampion), /--number-color:#000000;--number-ink:#F2D16B/, "historical MotoGP results retain World Champion plate styling");
const updatedSMXResave = context.__test.athletePlateScoringSnapshot({
  pointsLeader: false, reigningSMXChampion: true, reigningTripleCrownChampion: true, reigningWorldChampion: true
}, "450", "SMX");
assert.equal(updatedSMXResave.riderSMXChampionAtScoring, true, "SMX champion status is snapshotted for SMX scoring");
assert.equal(updatedSMXResave.riderTripleCrownChampionAtScoring, false, "TCS champion status is excluded from SMX snapshots");
assert.equal(updatedSMXResave.riderWorldChampionAtScoring, false, "World Champion status is excluded from SMX snapshots");
assert.deepEqual(JSON.parse(JSON.stringify([updatedSMXResave.riderNumberPlateBackgroundAtScoring,updatedSMXResave.riderNumberPlateInkAtScoring])), ["#6B2FB9","#F2D16B"]);
const updatedTCSResave = context.__test.athletePlateScoringSnapshot({
  pointsLeader: false, reigningSMXChampion: true, reigningTripleCrownChampion: true, reigningWorldChampion: true
}, "CAN 450", "Triple Crown Series");
assert.equal(updatedTCSResave.riderSMXChampionAtScoring, false, "SMX champion status is excluded from TCS snapshots");
assert.equal(updatedTCSResave.riderTripleCrownChampionAtScoring, true, "TCS champion status is snapshotted for TCS scoring");
assert.equal(updatedTCSResave.riderWorldChampionAtScoring, false, "World Champion status is excluded from TCS snapshots");
const updatedWorldResave = context.__test.athletePlateScoringSnapshot({
  pointsLeader: false, reigningSMXChampion: true, reigningTripleCrownChampion: true, reigningWorldChampion: true
}, "MXGP", "MXGP");
assert.equal(updatedWorldResave.riderSMXChampionAtScoring, false, "SMX champion status is excluded from MXGP snapshots");
assert.equal(updatedWorldResave.riderTripleCrownChampionAtScoring, false, "TCS champion status is excluded from MXGP snapshots");
assert.equal(updatedWorldResave.riderWorldChampionAtScoring, true, "World Champion status is snapshotted for MXGP scoring");
const updatedF1WorldResave = context.__test.athletePlateScoringSnapshot({
  pointsLeader: false, reigningWorldChampion: true
}, "F1", "F1");
assert.equal(updatedF1WorldResave.riderWorldChampionAtScoring, true, "World Champion status is snapshotted for F1 scoring");
assert.deepEqual(JSON.parse(JSON.stringify([updatedF1WorldResave.riderNumberPlateBackgroundAtScoring,updatedF1WorldResave.riderNumberPlateInkAtScoring])), ["#000000","#F2D16B"], "F1 World Champion snapshot stores black plate with gold number");
const updatedMotoGPWorldResave = context.__test.athletePlateScoringSnapshot({
  pointsLeader: false, reigningWorldChampion: true
}, "MotoGP", "MotoGP");
assert.equal(updatedMotoGPWorldResave.riderWorldChampionAtScoring, true, "World Champion status is snapshotted for MotoGP scoring");
assert.deepEqual(JSON.parse(JSON.stringify([updatedMotoGPWorldResave.riderNumberPlateBackgroundAtScoring,updatedMotoGPWorldResave.riderNumberPlateInkAtScoring])), ["#000000","#F2D16B"], "MotoGP World Champion snapshot stores black plate with gold number");
assert.match(app, /\.\.\.athletePlateScoringSnapshot\(x\.a,division,series\)/, "re-saved results refresh plate status using both division and competition series");
assert.doesNotMatch(app, /riderPointsLeaderAtScoring:old\?old\.riderPointsLeaderAtScoring/, "re-saving no longer preserves stale points-leader status");
assert.match(app, /athletePlateSnapshotFromRecord\(\{\.\.\.athlete,primarySeries:resultClass,class:resultClass\},record\)/, "each public historical result renders its own scoring-time plate");
assert.match(app, /snapshotKeys=\["riderPointsLeaderAtScoring","riderSMXChampionAtScoring","riderTripleCrownChampionAtScoring","riderWorldChampionAtScoring","riderMXONChampionAtScoring"\]/, "Commissioner historical summaries include the MXON champion flag when choosing the scoring-time plate snapshot");
assert.match(app, /athleteNameHTML\(riderFromRecord\(s\),true,true,s\.division\|\|s\.riderClass,s\.riderNumber,s\.series\)/, "team and Commissioner score-history rows pass the scored competition to the MXON plate renderer");
assert.deepEqual(JSON.parse(JSON.stringify(context.__test.numberPlateColors("KTM", { class: "MXON MX2", pointsLeader: true }))), ["#000000", "#FFFFFF"], "MXON MX2 retains white-on-black even if the athlete is also a points leader");
assert.deepEqual(JSON.parse(JSON.stringify(context.__test.numberPlateColors("KTM", { class: "MXON MXGP", reigningWorldChampion: true }))), ["#FFFFFF", "#000000"], "MXON MXGP retains black-on-white regardless of non-MXON champion statuses");
assert.deepEqual(JSON.parse(JSON.stringify(context.__test.numberPlateColors("KTM", { class: "MXON Open" }))), ["#FFFFFF", "#000000"], "MXON Open uses black-on-white");
const mxonMx2 = context.__test.numberHTML("84", "KTM", { class: "MXON MX2", manufacturer: "KTM" });
assert.match(mxonMx2, /race-number-mxon-regular/, "MXON MX2 plate uses the country-flag layout");
assert.match(mxonMx2, /race-number-mxon-regular-value/, "MXON MX2 number uses the white number styling");
const mxonMxgp = context.__test.numberHTML("5", "KTM", { class: "MXON MXGP", manufacturer: "KTM" });
assert.match(mxonMxgp, /race-number-mxon-regular/, "MXON MXGP plate uses the country-flag layout");
assert.match(mxonMxgp, /race-number-mxon-regular-value/, "MXON MXGP number uses the white number styling");
const mxonOpen = context.__test.numberHTML("7", "KTM", { class: "MXON Open", manufacturer: "KTM" });
assert.match(mxonOpen, /race-number-mxon-regular/, "MXON Open plate uses the country-flag layout");
assert.match(mxonOpen, /race-number-mxon-regular-value/, "MXON Open number uses the white number styling");
const mxonChampionPlate = context.__test.numberHTML("5", "KTM", { class: "MXON MXGP", manufacturer: "KTM", nationality: "NZ", reigningMXONChampion: true });
assert.match(mxonChampionPlate, /race-number-mxon-champion/);
assert.match(mxonChampionPlate, /🇳🇿/);
assert.match(mxonChampionPlate, /race-number-mxon-champion-value[^>]*>5/);
const stringTrueMXONChampion = context.__test.numberHTML("5", "KTM", { class: "MXON MXGP", nationality: "NZ", reigningMXONChampion: "true" });
assert.match(stringTrueMXONChampion, /race-number-mxon-champion-value/, "legacy string-valued MXON champion profile flags still render the champion plate");
const numericTrueMXONChampion = context.__test.athletePlateSnapshotFromRecord({ class: "MXON MXGP", nationality: "GB" }, { series: "MXON", division: "MXON", riderClass: "MXON MXGP", nationality: "NZ", riderMXONChampionAtScoring: 1 });
assert.equal(numericTrueMXONChampion.reigningMXONChampion, true, "numeric legacy MXON champion snapshots are normalized to true for history display");
assert.match(context.__test.numberHTML("5", "KTM", numericTrueMXONChampion), /race-number-mxon-champion-value/, "numeric saved MXON champion status renders the gold champion number");
const savedFalseMXONChampion = context.__test.athletePlateSnapshotFromRecord({ class: "MXON MXGP", nationality: "NZ", reigningMXONChampion: true }, { series: "MXON", division: "MXON", riderClass: "MXON MXGP", riderMXONChampionAtScoring: false });
assert.equal(savedFalseMXONChampion.reigningMXONChampion, false, "an explicit false historical snapshot is not overwritten by the athlete's current champion flag");
const mxonPrimaryScoringRecord = context.__test.athletePlateScoringSnapshot({ class: "MXON MXGP", nationality: "NZ", reigningMXONChampion: "true" }, "MXON MXGP", "MXON");
assert.equal(mxonPrimaryScoringRecord.riderMXONChampionAtScoring, true, "scoring saves MXON champion status for an MXON primary-class athlete");
const mxonSecondaryScoringRecord = context.__test.athletePlateScoringSnapshot({ class: "450", secondarySeries: ["MXON MXGP"], nationality: "NZ", reigningMXONChampion: true }, "MXON", "MXON");
assert.equal(mxonSecondaryScoringRecord.riderMXONChampionAtScoring, true, "scoring saves MXON champion status for a regular-primary athlete with an MXON secondary affiliation");
const roundTripMXONHistory = context.__test.athletePlateSnapshotFromRecord({ class: "450", secondarySeries: ["MXON MXGP"], nationality: "GB" }, { ...mxonSecondaryScoringRecord, series: "MXON", division: "MXON", riderClass: "450", riderSecondarySeries: ["MXON MXGP"], nationality: "NZ" });
const roundTripMXONPlate = context.__test.numberHTML("5", "KTM", roundTripMXONHistory);
assert.match(roundTripMXONPlate, /race-number-mxon-champion/, "a champion status saved during scoring round-trips into the historical champion plate class");
assert.match(roundTripMXONPlate, /race-number-mxon-country-flag[^>]*>🇳🇿/, "the saved champion status retains the country flag in the plate background");
const nonMxOnChampionPlate = context.__test.numberHTML("5", "KTM", { class: "MXGP", manufacturer: "KTM", nationality: "NZ", reigningMXONChampion: true });
assert.doesNotMatch(nonMxOnChampionPlate, /race-number-mxon-champion/, "MXON champion plate styling is never applied to MXGP or other non-MXON divisions");
const mxonStatusOnTCS = context.__test.numberHTML("5", "KTM", { class: "CAN 450", scoringSeries: "Triple Crown Series", manufacturer: "KTM", nationality: "NZ", reigningMXONChampion: true });
assert.doesNotMatch(mxonStatusOnTCS, /race-number-mxon-champion/, "MXON champion plate cannot leak into Triple Crown Series scoring");
const mxonSnapshot = context.__test.athletePlateScoringSnapshot({ class: "MXGP", manufacturer: "KTM", nationality: "NZ", reigningMXONChampion: true }, "MXON MXGP", "MXON");
assert.equal(mxonSnapshot.riderMXONChampionAtScoring, true, "MXON champion state is snapshotted on MXON results");
const nonMxOnSnapshot = context.__test.athletePlateScoringSnapshot({ class: "MXGP", manufacturer: "KTM", reigningMXONChampion: true }, "MXGP");
assert.equal(nonMxOnSnapshot.riderMXONChampionAtScoring, false, "MXON champion state is not attached to non-MXON results");
const mxonPrimaryWorldSnapshot = context.__test.athletePlateScoringSnapshot({ class: "MXON MXGP", manufacturer: "KTM", nationality: "NZ", reigningMXONChampion: true }, "MXGP", "MXGP");
assert.equal(mxonPrimaryWorldSnapshot.riderMXONChampionAtScoring, false, "an MXON-primary rider scored in MXGP does not receive MXON plate treatment");
const mxonPrimaryInWorldPlate = context.__test.numberHTML("5", "KTM", { class: "MXON MXGP", scoringSeries: "MXGP", nationality: "NZ", reigningMXONChampion: true });
assert.doesNotMatch(mxonPrimaryInWorldPlate, /race-number-mxon-country-flag/, "an MXON primary affiliation cannot force the country flag plate onto a non-MXON result");
const mxonHistorical = context.__test.athletePlateSnapshotFromRecord({ class: "MXON MXGP", nationality: "GB" }, { nationality: "NZ", series: "MXON", division: "MXON MXGP", riderMXONChampionAtScoring: true, riderNumberPlateBackgroundAtScoring: "#171717", riderNumberPlateInkAtScoring: "#F2D16B" });
assert.equal(mxonHistorical.nationality, "NZ", "historical MXON plate uses nationality captured on the scored result");
assert.equal(mxonHistorical.reigningMXONChampion, true, "historical MXON plate restores the recorded champion status");
assert.match(context.__test.numberHTML("5", "KTM", mxonHistorical), /race-number-mxon-country-flag[^>]*aria-hidden="true">🇳🇿/, "historical MXON champion plates continue to display the rider's country flag as the background");
const directShortMxgp = context.__test.numberHTML("5", "KTM", { class: "MXGP", scoringSeries: "MXON", nationality: "NZ" });
assert.match(directShortMxgp, /race-number-mxon-country-flag[^>]*aria-hidden="true">🇳🇿/, "a short MXGP division plus the MXON competition renders a country-flag plate directly");
const legacyShortMxgp = context.__test.athletePlateSnapshotFromRecord({ class: "450", nationality: "GB" }, { series: "MXON", division: "MXGP", riderClass: "450", nationality: "NZ", riderNumber: "5", riderMXONChampionAtScoring: false, riderNumberPlateBackgroundAtScoring: "#FFFFFF", riderNumberPlateInkAtScoring: "#000000" });
assert.equal(legacyShortMxgp.class, "MXON MXGP", "legacy MXON records with a short MXGP division are normalized to the MXON plate class");
assert.match(context.__test.numberHTML("5", "KTM", legacyShortMxgp), /race-number-mxon-country-flag[^>]*aria-hidden="true">🇳🇿/, "legacy MXON records render country-flag plates even when division is stored as MXGP");
const genericMxOnHistory = context.__test.athletePlateSnapshotFromRecord(
  { class: "450", primarySeries: "450", secondarySeries: ["MXON MXGP"], nationality: "GB" },
  { series: "MXON", division: "MXON", riderClass: "450", riderSecondarySeries: ["MXON MXGP"], nationality: "NZ", riderNumber: "5" }
);
assert.equal(genericMxOnHistory.class, "MXON MXGP", "athlete history resolves a generic MXON event division from the scored rider affiliation");
assert.match(context.__test.numberHTML("5", "KTM", genericMxOnHistory), /race-number-mxon-country-flag[^>]*aria-hidden="true">🇳🇿/, "generic MXON history rows use the nationality flag instead of the saved solid plate color");
const genericMxOnHistoryClass = context.__test.athletePlateSnapshotFromRecord(
  { class: "MXON MX2", nationality: "GB" },
  { series: "MXON", division: "MXON", riderClass: "MXON MX2", nationality: "NZ", riderNumber: "84", riderNumberPlateBackgroundAtScoring: "#000000", riderNumberPlateInkAtScoring: "#FFFFFF" }
);
assert.equal(genericMxOnHistoryClass.class, "MXON MX2", "the per-rider MXON class wins over the generic competition division");
assert.match(context.__test.numberHTML("84", "KTM", genericMxOnHistoryClass), /race-number-mxon-country-flag[^>]*aria-hidden="true">🇳🇿/, "MXON MX2 history entries use the country flag behind the number");
const eventInferredMxOnHistory = context.__test.athletePlateSnapshotFromRecord(
  { class: "450", nationality: "GB" },
  { division: "MXON", riderClass: "450", eventType: "MXON", event: "Motocross of Nations", nationality: "NZ", riderNumber: "5" }
);
assert.match(context.__test.numberHTML("5", "KTM", eventInferredMxOnHistory), /race-number-mxon-country-flag[^>]*aria-hidden="true">🇳🇿/, "legacy athlete history infers MXON plate treatment from MXON event metadata when the series field is missing");
const fullSeriesMxOnHistory = context.__test.athletePlateSnapshotFromRecord(
  { class: "MXGP", nationality: "GB" },
  { series: "MXON MXGP", division: "MXGP", nationality: "NZ", riderNumber: "5" }
);
assert.match(context.__test.numberHTML("5", "KTM", fullSeriesMxOnHistory), /race-number-mxon-country-flag[^>]*aria-hidden="true">🇳🇿/, "full MXON division labels stored in the series field are recognized in athlete history");
const shortMx2Scoring = context.__test.athletePlateScoringSnapshot({ class: "MX2", manufacturer: "KTM", nationality: "NZ", reigningMXONChampion: true }, "MX2", "MXON");
assert.equal(shortMx2Scoring.riderMXONChampionAtScoring, true, "MXON championship status is correctly snapshotted when the scoring division is the short MX2 label");

const server = fs.readFileSync(require.resolve("../server.js"), "utf8");
for (const key of ["riderPointsLeaderAtScoring", "riderSMXChampionAtScoring", "riderTripleCrownChampionAtScoring", "riderWorldChampionAtScoring"]) {
  assert.ok(server.includes(`${key}: record.${key} === true`), `public history API exposes ${key}`);
}
assert.equal((server.match(/riderMXONChampionAtScoring: savedSnapshotFlag\(record\.riderMXONChampionAtScoring \?\? record\.reigningMXONChampionAtScoring \?\? record\.reigningMXONChampion \?\? record\.mxonChampionAtScoring\)/g)||[]).length, 2, "both athlete-history and full race-result APIs normalize canonical and legacy MXON champion snapshot fields");
assert.match(server, /function savedSnapshotFlag\(value\)/, "server normalizes legacy boolean / string / numeric snapshot flags");
assert.match(server, /nationality: record\.nationality \|\| athlete\?\.nationality \|\| ""/, "public race results expose the saved nationality and use the master athlete as a legacy fallback");
assert.match(server, /riderSecondarySeries: Array\.isArray\(record\.riderSecondarySeries\)/, "public athlete history and race-detail responses preserve per-result secondary affiliations for generic MXON divisions");
for (const key of ["riderNumberPlateBackgroundAtScoring", "riderNumberPlateInkAtScoring"]) {
  assert.ok(server.includes(`${key}: record.${key} || ""`), `public history API exposes ${key}`);
}
const commissioner = fs.readFileSync(require.resolve("../commissioner.html"), "utf8");
assert.match(commissioner, /id="mxonChampion"[^>]*Reigning MXON Champion|Reigning MXON Champion[^<]*<\/label>/, "Add Athlete form exposes reigning MXON champion");
assert.match(commissioner, /id="editMXONChampion"/, "Edit Athlete form exposes reigning MXON champion");
assert.match(app, /reigningMXONChampion:\$\("mxonChampion"\)\.checked/, "new athletes save MXON champion status");
assert.match(app, /reigningMXONChampion:\$\("editMXONChampion"\)\.checked/, "edited athletes save MXON champion status");
assert.match(app, /isMXONDivision\(displaySeries\)&&a\.reigningMXONChampion\?"MXON Champion":""/, "MXON champion badge is restricted to MXON divisions");
const css = fs.readFileSync(require.resolve("../styles.css"), "utf8");
assert.match(css, /\.race-number-mxon-champion[^{}]*\{[^}]*background:transparent!important/i, "MXON champion plate does not use a solid status-color background");
assert.match(css, /\.race-number-mxon-champion,\.race-number-mxon-regular\{[^}]*border:0!important;outline:0!important/i, "MXON flag plates have no white outer border or outline");
assert.match(css, /\.race-number-mxon-country-flag\{[^}]*position:absolute;inset:-2px/i, "country flag fills the MXON plate behind the number");
console.log("Historical number-plate tests passed: scoring-time plate snapshots, MXON division colors, country-flag champion plate and status isolation.");

assert.match(css, /\.race-number-mxon-regular[^{}]*\{[^}]*background:transparent!important/i, "regular MXON plates do not use a solid class-color background");
assert.match(css, /\.race-number-mxon-regular-value,.race-number-mxon-champion-value\{[^}]*color:#fff[^}]*-webkit-text-stroke:\.9px #000/, "regular MXON numbers remain high contrast over the country flag");
assert.match(css, /\.race-number-mxon-country-flag\{[^}]*position:absolute;inset:-2px/, "the country flag fills both regular and champion MXON plate backgrounds");
