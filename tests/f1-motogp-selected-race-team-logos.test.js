"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const registryStart = app.indexOf("const RACE_TEAM_BRANDS={");
const registryEnd = app.indexOf("\n};\nfunction raceTeamBrand", registryStart) + 3;
assert(registryStart >= 0 && registryEnd > registryStart, "race-team logo registry exists");
const registrySource = app.slice(registryStart, registryEnd);
const raceTeamStart = app.indexOf("function raceTeamBrand(value){");
const raceTeamEnd = app.indexOf("\nfunction isTeamColorSeries", raceTeamStart);
assert(raceTeamStart >= 0 && raceTeamEnd > raceTeamStart, "shared race-team resolver exists");
const historicalStart = app.indexOf("function isHistoricalTeamColorSeries(record){");
const historicalBrandEnd = app.indexOf("\nfunction historicalSelectedAthleteHTML", historicalStart);
assert(historicalStart >= 0 && historicalBrandEnd > historicalStart, "historical series-aware race-team resolver exists");
const context = {
  clean: value => String(value ?? "").trim(),
  norm: value => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, ""),
  esc: value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;")
};
vm.runInNewContext(`${registrySource}\n${app.slice(raceTeamStart, raceTeamEnd)}\n${app.slice(historicalStart, historicalBrandEnd)}\nglobalThis.__test={RACE_TEAM_BRANDS,isHistoricalTeamColorSeries,historicalTeamBrandConfig,historicalSelectedBrandHTML};`, context);
const brands = context.__test.RACE_TEAM_BRANDS;
const requiredTeams = [
  "Renault","Kick Sauber","AlphaTauri","Alfa Romeo","Racing Point","Alpine","Aston Martin","Audi","Cadillac","Ferrari","Haas","McLaren","Mercedes AMG Petronas","Racing Bulls","Red Bull Racing","Williams",
  "Aprilia Racing","BK8 Gresini Racing MotoGP","Ducati Lenovo Team","Honda HRC Castrol","Castrol Honda LCR","Monster Energy Yamaha MotoGP","Pertamina Enduro VR46 Racing Team","Prima Pramac Yamaha MotoGP","Red Bull KTM Factory Racing","Red Bull KTM Tech3","Superfile Trackhouse MotoGP Team"
];
for (const team of requiredTeams) {
  const config = brands[team];
  assert.ok(config, `${team} has a race-team logo mapping`);
  assert.ok(config.image && config.image.startsWith("assets/"), `${team} uses a bundled local logo instead of a remote image host`);
  const assetPath = path.join(root, config.image);
  assert.ok(fs.existsSync(assetPath), `${team} local logo asset exists: ${config.image}`);
  assert.ok(["wide", "square"].includes(config.fit), `${team} has an explicit logo fit mode`);
  if (config.image.endsWith(".svg")) {
    const svg = fs.readFileSync(assetPath, "utf8");
    const viewBox = svg.match(/viewBox=["']([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)["']/i);
    if (viewBox) {
      const aspect = Number(viewBox[3]) / Number(viewBox[4]);
      if (aspect > 1.5) assert.equal(config.fit, "wide", `${team} horizontal SVG wordmark uses wide sizing`);
    }
  }
}
assert.equal(context.__test.RACE_TEAM_BRANDS["Racing Bulls"].image, "assets/logos/race-teams/racing-bulls.svg", "Racing Bulls uses its own logo asset");
assert.equal(context.__test.isHistoricalTeamColorSeries({series:"F1",division:"450"}), true, "historical F1 series wins over a legacy non-F1 division label");
assert.equal(context.__test.isHistoricalTeamColorSeries({series:"MotoGP",division:"MotoGP Sprint"}), true, "MotoGP sprint records use race-team branding");
assert.equal(context.__test.isHistoricalTeamColorSeries({series:"SMX",division:"450"}), false, "SMX continues to use manufacturer branding");
const f1Config = context.__test.historicalTeamBrandConfig({series:"F1",division:"450",riderRaceTeam:"Mercedes"});
assert.equal(f1Config.image, "assets/logos/race-teams/mercedes-amg-petronas.svg", "short Mercedes team labels resolve to its local F1 wordmark");
const motogpConfig = context.__test.historicalTeamBrandConfig({series:"MotoGP",division:"MotoGP",riderRaceTeam:"Ducati"});
assert.equal(motogpConfig.image, "assets/logos/race-teams/ducati-lenovo-team.svg", "short Ducati team labels resolve to its local MotoGP wordmark");
const f1LogoHtml = context.__test.historicalSelectedBrandHTML({series:"F1",division:"450",riderRaceTeam:"Mercedes"}, true);
assert.match(f1LogoHtml, /src="assets\/logos\/race-teams\/mercedes-amg-petronas\.svg"/, "F1 selected athlete displays its bundled race-team logo");
const motoGpLogoHtml = context.__test.historicalSelectedBrandHTML({series:"MotoGP",division:"MotoGP",riderRaceTeam:"Ducati"}, true);
assert.match(motoGpLogoHtml, /src="assets\/logos\/race-teams\/ducati-lenovo-team\.svg"/, "MotoGP selected athlete displays its bundled race-team logo");
console.log("F1/MotoGP selected athlete race-team logos passed: local assets, legacy team-name resolution, all-series detection and logo rendering.");
