"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const teamRegistry = app.split("const RACE_TEAM_BRANDS={")[1]?.split("\n};\nfunction raceTeamBrand")[0] || "";
assert.ok(teamRegistry, "race-team branding registry exists");
const teams = [
  { name: "Renault", file: "renault.svg", color: "#F6D500" },
  { name: "AlphaTauri", file: "alphatauri.svg", color: "#737B84" },
  { name: "Alfa Romeo", file: "alfa-romeo.svg", color: "#8A1538" },
  { name: "Racing Point", file: "bwt-racing-point.svg", color: "#E5007D" },
  { name: "Kick Sauber", file: "kick-sauber.svg", color: "#39FF14" }
];

for (const team of teams) {
  const config = teamRegistry.match(new RegExp('"' + team.name + '"\\s*:\\s*\\{([^}]+)\\}', "m"));
  assert.ok(config, `${team.name} configuration exists`);
  for (const property of ["color", "accent", "number"]) {
    assert.ok(config[1].includes(`${property}":"${team.color}"`), `${team.name} ${property} matches its single assigned color`);
  }

  const asset = path.join(root, "assets", "logos", "race-teams", team.file);
  assert.ok(fs.existsSync(asset), `${team.name} SVG exists`);
  const svg = fs.readFileSync(asset, "utf8");
  assert.match(svg, /^<svg[\s>]/, `${team.name} asset is an SVG`);
  assert.match(svg, /aria-label=/, `${team.name} logo has an accessible label`);
  const colors = [...new Set(svg.match(/#[0-9A-Fa-f]{6}/g) || [])].map(value => value.toUpperCase());
  assert.deepEqual(colors, [team.color], `${team.name} logo uses only ${team.color}`);
}

const renault = fs.readFileSync(path.join(root, "assets", "logos", "race-teams", "renault.svg"), "utf8");
assert.doesNotMatch(renault, /<text\b/i, "Renault remains symbol-only with no wordmark");
const renaultViewBox = renault.match(/viewBox="0 0 ([0-9.]+) ([0-9.]+)"/);
assert.ok(renaultViewBox, "Renault logo has a measurable viewBox");
assert.ok(Number(renaultViewBox[1]) / Number(renaultViewBox[2]) < 0.8, "Renault diamond is distinctly taller than it is wide");
const manufacturerRegistry = app.split("const BRAND={")[1]?.split("\n};\nconst MANUFACTURER_PURPLE")[0] || "";
assert.ok(manufacturerRegistry, "manufacturer brand registry exists");
const renaultManufacturer = manufacturerRegistry.match(/(?:^|\n)Renault:\{([^}]+)\}/m);
assert.ok(renaultManufacturer, "Renault is registered as a manufacturer brand");
assert.ok(renaultManufacturer[1].includes('color:"#F6D500"'), "Renault manufacturer brand uses its assigned yellow");
assert.ok(renaultManufacturer[1].includes('image:"assets/logos/race-teams/renault.svg"'), "Renault manufacturer badge uses the local diamond logo");
assert.ok(renaultManufacturer[1].includes('fit:"square"'), "Renault manufacturer badge uses a square logo frame like other symbol brands");
assert.match(app, /if\(m\.includes\("renault"\)\) return "Renault";/, "Renault and Renault Sport manufacturer names resolve to the Renault brand");
assert.match(app, /function brandBadge\(value\)[\s\S]*?const image=b\?\.image/, "Renault's local image is rendered through the standard manufacturer brand badge");

console.log("F1 monochrome team logo and Renault manufacturer badge tests passed.");
