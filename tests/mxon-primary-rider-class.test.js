"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync(require.resolve("../app.js"), "utf8");

const series = ["250", "450", "MXGP", "MX2", "CAN 250", "CAN 450", "F1", "MotoGP"];
const mxon = ["MXON MXGP", "MXON MX2", "MXON Open"];
const primaryOptions = [...series, ...mxon];
const clean = value => String(value ?? "").trim();
const norm = value => clean(value).toLowerCase().replace(/[^a-z0-9]/g, "");
const name = athlete => clean(athlete?.name || athlete?.riderName || "Unnamed athlete");
const cls = athlete => clean(athlete?.primarySeries || athlete?.class || athlete?.riderClass || "450");
const normalizeStart = source.indexOf("function normalizeAthleteSeries(");
const normalizeEnd = source.indexOf("\nfunction athleteNumberForSeries(", normalizeStart);
assert(normalizeStart >= 0 && normalizeEnd > normalizeStart, "primary-series normalization helpers must exist");
const normalizeContext = {
  SERIES: series,
  MXON_SUB_SERIES: mxon,
  PRIMARY_SERIES_OPTIONS: primaryOptions,
  SECONDARY_SERIES_OPTIONS: primaryOptions,
  SERIES_REMAP: { f2: "F1", f3: "F1", f1academy: "F1", moto2: "MotoGP", moto3: "MotoGP" },
  clean, norm, name, cls,
  id: athlete => String(athlete.id ?? `${norm(name(athlete))}-${norm(cls(athlete))}`)
};
vm.runInNewContext(`${source.slice(normalizeStart, normalizeEnd)}; globalThis.normalize=normalizeAthleteSeries; globalThis.seriesFor=athleteSeries;`, normalizeContext);

for (const division of mxon) {
  const normalized = normalizeContext.normalize({ name: `Rider ${division}`, number: "7", primarySeries: division, class: division, secondarySeries: ["MXGP"] });
  assert.equal(normalized.primarySeries, division, `${division} remains a valid primary class`);
  assert.equal(normalized.class, division, `${division} is reflected in the legacy class field`);
  assert.equal(normalized.seriesArchived, false, `${division} profiles are not archived`);
  assert.deepEqual(Array.from(normalizeContext.seriesFor(normalized)), [division, "MXGP"], `${division} is included in the rider's eligible series`);
}

const legacyRestored = normalizeContext.normalize({
  id: "legacy-mxon-rider", name: "Legacy MXON Rider", number: "14", primarySeries: "MXGP", class: "MXGP",
  secondarySeries: ["450"], secondaryNumbers: { "450": "104" }, legacyPrimarySeries: "MXON MXGP", seriesArchived: false
});
assert.equal(legacyRestored.primarySeries, "MXON MXGP", "a pre-existing legacy marker restores an MXON primary class after prior normalization");
assert(legacyRestored.secondarySeries.includes("MXGP"), "the old promoted regular primary class is preserved as secondary");
assert(legacyRestored.secondarySeries.includes("450"), "other secondary classes are preserved during MXON primary restoration");

const scoringStart = source.indexOf("function athleteEligibleForScoring(");
const scoringEnd = source.indexOf("\nfunction scoreEventLabel(", scoringStart);
assert(scoringStart >= 0 && scoringEnd > scoringStart, "MXON scoring eligibility helper must exist");
const scoringContext = {
  scoringPhase: "Moto 1",
  athleteSeries: athlete => [cls(athlete), ...(athlete.secondarySeries || [])]
};
vm.runInNewContext(`${source.slice(scoringStart, scoringEnd)}; globalThis.eligible=athleteEligibleForScoring;`, scoringContext);
assert.equal(scoringContext.eligible({ primarySeries: "MXON MXGP", secondarySeries: [] }, "MXON", "MXON"), true, "MXON primary MXGP riders are eligible for Moto 1 without an MXON secondary affiliation");
assert.equal(scoringContext.eligible({ primarySeries: "MXON MX2", secondarySeries: [] }, "MXON", "MXON"), true, "MXON primary MX2 riders are eligible for Moto 1 without an MXON secondary affiliation");
scoringContext.scoringPhase = "Moto 2";
assert.equal(scoringContext.eligible({ primarySeries: "MXON Open", secondarySeries: [] }, "MXON", "MXON"), true, "MXON primary Open riders are eligible for Moto 2 without a secondary affiliation");
scoringContext.scoringPhase = "MXGP Qualifying Race";
assert.equal(scoringContext.eligible({ primarySeries: "MXGP", secondarySeries: [] }, "MXON", "MXON"), false, "ordinary MXGP primary status alone does not grant MXON qualifying eligibility");

const bucketStart = source.indexOf("function scoreSeriesBucket(");
const bucketEnd = source.indexOf("\nfunction teamSeriesTotal(", bucketStart);
assert(bucketStart >= 0 && bucketEnd > bucketStart, "MXON team scoring bucket helper must exist");
const bucketContext = { clean, norm };
vm.runInNewContext(`${source.slice(bucketStart, bucketEnd)}; globalThis.bucket=scoreSeriesBucket;`, bucketContext);
assert.equal(bucketContext.bucket({ series: "MXON", riderClass: "MXON MXGP" }), "MXGP", "MXON MXGP primary results continue to count in the MXGP team category");
assert.equal(bucketContext.bucket({ series: "MXON", riderClass: "MXON MX2", riderSecondarySeries: ["250"] }), "MXGP", "MXON MX2 results count in MXGP even when the athlete retains a 250 secondary class");
assert.equal(bucketContext.bucket({ series: "MXON", riderClass: "MXON Open", riderSecondarySeries: ["450"] }), "SMX", "MXON Open results use the preserved 450 affiliation for the appropriate team category");
assert.equal(bucketContext.bucket({ series: "MXON", riderClass: "MXON Open", riderSecondarySeries: ["MXGP"] }), "MXGP", "MXON Open results use an underlying MXGP affiliation when one is preserved");

assert(source.includes('Object.entries(PRIMARY_SERIES_GROUPS)'), "Add/Edit Rider primary-class selectors include the MXON optgroup");
assert(source.includes('PRIMARY_SERIES_GROUPS={...SERIES_GROUPS,MXON:MXON_SUB_SERIES}'), "the primary-class options include MXON MXGP, MXON MX2 and MXON Open");
assert(source.includes('PRIMARY_SERIES_OPTIONS.includes(cls(a))'), "public and commissioner athlete lists include MXON-primary riders");
assert(source.includes('if(isMXONDivision(selected))return selected;'), "batch imports use the selected MXON class as primary even when history has a regular primary class");
assert(source.includes('primarySeriesProfileForImportedResult(existing,division,number)'), "batch updates can promote existing profiles to the selected MXON primary class");
assert(source.includes('riderMXONChampionAtScoring:competition==="MXON"&&!!mxonDivision&&snapshotStatusEnabled(athlete.reigningMXONChampion)'), "MXON champion status remains available when scoring a primary MXON class or a short-form MXON division, including legacy truthy flags");

const rosterStart = source.indexOf("function hasOpenPrimaryRosterSlot(");
const rosterEnd = source.indexOf("\nfunction quota(", rosterStart);
assert(rosterStart >= 0 && rosterEnd > rosterStart, "primary-class roster eligibility helper must exist");
const rosterContext = {
  MAX_ROSTER_SIZE: 22,
  REQ: { "250": 3, "450": 3, MXGP: 3, MX2: 3, "CAN 250": 2, "CAN 450": 2, F1: 3, MotoGP: 3 },
  cls,
  roster: team => team.roster || [],
  counts: team => {
    const result = Object.fromEntries(Object.keys(rosterContext.REQ).map(key => [key, 0]));
    for (const rider of team.roster || []) if (result[cls(rider)] !== undefined) result[cls(rider)]++;
    return result;
  }
};
vm.runInNewContext(`${source.slice(rosterStart, rosterEnd)}; globalThis.canAdd=hasOpenPrimaryRosterSlot;`, rosterContext);
const teamWithRoom = { roster: [{ primarySeries: "250" }] };
assert.equal(rosterContext.canAdd(teamWithRoom, { primarySeries: "MXON MXGP" }), true, "MXON primary riders can use an open overall roster spot without consuming a regular-series quota");
assert.equal(rosterContext.canAdd(teamWithRoom, { primarySeries: "250" }), true, "regular primary classes retain their normal quota while spots are open");
const teamAtLimit = { roster: Array.from({ length: 22 }, () => ({ primarySeries: "MXON Open" })) };
assert.equal(rosterContext.canAdd(teamAtLimit, { primarySeries: "MXON MX2" }), false, "MXON primary riders still respect the 22-athlete team roster limit");

console.log("MXON primary rider class tests passed: primary class normalization, recovery of previously archived MXON profiles, scoring eligibility, batch migration, athlete selectors and roster limits.");
