"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const app = fs.readFileSync(path.join(root, "app.js"), "utf8");
const bootstrap = fs.readFileSync(path.join(root, "bootstrap.js"), "utf8");
const commissioner = fs.readFileSync(path.join(root, "commissioner.html"), "utf8");
const css = fs.readFileSync(path.join(root, "styles.css"), "utf8");
const server = require("../server.js");

// A valid 1x1 PNG data URL used to exercise both client and server validation.
const PNG_DATA_URL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

// Commissioner UI: both add and edit forms provide an optional image picker,
// preview/remove controls, and a hidden field that participates in the save.
for (const prefix of ["addAth", "editAth"]) {
  assert.ok(commissioner.includes(`id="${prefix}ProfileImage"`), `${prefix} form has a profile image file input`);
  assert.ok(commissioner.includes(`id="${prefix}ProfileImageData"`), `${prefix} form has a hidden image data field`);
  assert.ok(commissioner.includes(`id="${prefix}ProfileImagePreview"`), `${prefix} form has a profile image preview`);
  assert.ok(commissioner.includes(`id="${prefix}ProfileImageMessage"`), `${prefix} form has a profile image status message`);
  assert.match(commissioner, new RegExp(`accept="image/jpeg,image/png,image/webp,image/gif"[^>]*id="${prefix}ProfileImage"|id="${prefix}ProfileImage"[^>]*accept="image/jpeg,image/png,image/webp,image/gif"`), `${prefix} file picker accepts JPG/PNG/WebP/GIF`);
}
assert.match(commissioner, /id="removeAddAthProfileImage"/, "Add Athlete can remove a pending profile image");
assert.match(commissioner, /id="removeEditAthProfileImage"/, "Edit Rider can remove an existing profile image");
assert.match(app, /function readAthleteProfileImageFile\(file\)/, "client resizes and validates selected image files");
assert.match(app, /ATHLETE_PROFILE_IMAGE_MAX_SOURCE_BYTES=30\*1024\*1024/, "4K source images up to 30 MB are accepted");
assert.match(app, /ATHLETE_PROFILE_IMAGE_MAX_DIMENSION=2560/, "selected images are optimized up to 2560px for 4K profile backgrounds");
assert.match(app, /ATHLETE_PROFILE_IMAGE_MAX_BYTES=1024\*1024/, "the stored profile image is bounded to 1 MB");
assert.match(app, /ATHLETE_PROFILE_IMAGE_QUALITY_STEPS=\[0\.9,0\.82,0\.74,0\.66,0\.58,0\.5\]/, "compression tries progressively lower WebP/JPEG qualities");
assert.match(app, /ATHLETE_PROFILE_IMAGE_SCALE_STEPS=\[1,0\.85,0\.72,0\.6,0\.5\]/, "compression falls back to smaller sizes when a detailed 4K image is still too large");
assert.match(app, /context\.imageSmoothingQuality="high"/, "downscaling uses high-quality image smoothing");
assert.match(commissioner, /up to 30 MB[^<]*optimized up to 2560px/, "commissioner forms explain the 30 MB source and 4K-ready optimization");
assert.match(app, /await waitForAthleteProfileImageLoad\("editAthProfileImageData"\)/, "saving a rider waits for image processing to finish");
assert.match(app, /profileImage=clean\(\$\("editAthProfileImageData"\)\?\.value\)/, "the edited athlete reads the prepared profile image");
assert.match(app, /if\(profileImage\)updated\.profileImage=profileImage;else delete updated\.profileImage;/, "the athlete record persists or clears the profile image and has no empty image field");
assert.match(app, /if\(profileImage\)a\.profileImage=profileImage;/, "a newly added athlete stores the profile image on the athlete record");
assert.match(app, /writeEntities\(\[\{key:K\.A,id:oldId,value:updated\},\.\.\.changedTeams\]/, "edited athlete and roster copies continue to persist through the league-save entity API");
assert.match(css, /\.profile-image-field\{/, "profile image picker is styled");
assert.match(css, /\.athlete-profile-body\{display:grid;grid-template-columns:minmax\(0,1fr\);position:relative;isolation:isolate;margin:-20px -22px -22px;background:#11131a\}/, "profile body forms a full-bleed background stage only when an image is present");
assert.match(css, /\.athlete-detail-profile-image\{grid-area:1\/1;position:relative;z-index:0;display:block;width:100%;height:auto;align-self:center;/, "the profile image scales at its natural aspect ratio so the complete image is always visible without cropping");
assert.ok(!css.includes(".athlete-detail-profile-image{position:absolute;inset:0;z-index:-2;"), "the profile image no longer uses a cropping full-bleed background layer");
assert.match(css, /\.athlete-profile-body::before\{[^}]*background:linear-gradient\(180deg,rgba\(10,12,18,\.28\),[^}]*\}/, "the background photo receives a dark readability overlay only when present");
assert.match(css, /\.athlete-profile-content\{grid-area:1\/1;position:relative;z-index:2;min-width:0;padding:20px 22px 22px\}/, "profile content overlays the background image while preserving its original spacing");
assert.match(css, /@media\(max-width:680px\)\{\.athlete-profile-body\{margin:-20px -14px -14px\}\.athlete-profile-content\{padding:20px 14px 14px\}\}/, "the background stage and content spacing adapt to mobile shell padding");

// Server-side validation: only bounded JPG/PNG/WebP/GIF data URLs with matching
// binary signatures are accepted in athlete records and roster copies.
assert.equal(server.athleteProfileImageError(undefined, "Athlete"), "", "missing image stays valid");
assert.equal(server.athleteProfileImageError("", "Athlete"), "", "empty image stays valid");
assert.equal(server.athleteProfileImageError(PNG_DATA_URL, "Athlete"), "", "a valid PNG data URL is accepted");
assert.equal(server.athleteProfileImageError("data:image/png;base64," + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(600 * 1024, 1)]).toString("base64"), "Athlete"), "", "a 4K-profile image up to the new 1 MB budget is accepted");
for (const bad of [
  "javascript:alert(1)",
  "https://example.com/rider.png",
  "data:text/html;base64,PHNjcmlwdD4=",
  "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
  "data:image/png;base64,not-base64!!",
  "data:image/png;base64," + Buffer.from("plain text pretending to be png").toString("base64"),
  "data:image/png;base64," + Buffer.alloc(1025 * 1024, 1).toString("base64")
]) {
  assert.notEqual(server.athleteProfileImageError(bad, "Athlete"), "", `invalid image must be rejected: ${bad.slice(0, 42)}`);
}
assert.throws(() => server.validateAthleteProfileImageRecord({ name: "Bad Rider", profileImage: "javascript:alert(1)" }), error => error.status === 400 && /Bad Rider/.test(error.message), "invalid athlete images produce an actionable 400 validation error");
assert.throws(() => server.assertValidProfileImagesInState({
  kaiserFantasyTeams: [{ key: "team-1", roster: [{ id: "rider-1", name: "Roster Rider", profileImage: "https://example.com/a.png" }] }]
}), error => error.status === 400 && /Roster athlete Roster Rider/.test(error.message), "invalid roster-copy images are rejected too");
assert.equal(server.assertValidProfileImagesInState({
  kaiserFantasyAthletes: [{ id: "rider-1", profileImage: PNG_DATA_URL }],
  kaiserFantasyTeams: [{ key: "team-1", roster: [{ id: "rider-1", profileImage: PNG_DATA_URL }] }]
}), undefined, "valid athlete and roster profile images pass state validation");
assert.match(serverSource(), /assertValidProfileImagesInState\(values, entries\.map\(\(\[key\]\) => key\)\)/, "batch/key saves validate incoming athlete images");
assert.match(serverSource(), /validateAthleteProfileImageRecord\(patch\.value, "Athlete"\)/, "entity athlete patches validate profile images before persistence");
assert.match(serverSource(), /assertValidProfileImagesInState\(normalized\.state\)/, "full season saves validate profile images");

function serverSource() { return fs.readFileSync(path.join(root, "server.js"), "utf8"); }

(async () => {
  // Invalid entity/batch writes fail before any GitHub call is attempted.
  await assert.rejects(
    () => server.saveSeasonEntityPatches(2027, { state: { kaiserFantasyAthletes: [], kaiserFantasyTeams: [] }, keyUpdatedAt: {}, savedAt: 0 },
      [{ key: "kaiserFantasyAthletes", id: "rider-1", value: { id: "rider-1", profileImage: "javascript:alert(1)" } }], Date.now()),
    error => error.status === 400, "invalid profile image entity patches are rejected before queuing a GitHub write");
  await assert.rejects(
    () => server.saveSeasonKeyBatch(2027, { state: { kaiserFantasyAthletes: [], kaiserFantasyTeams: [] }, keyUpdatedAt: {}, savedAt: 0 },
      { kaiserFantasyAthletes: [{ id: "rider-1", profileImage: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" }] }, Date.now()),
    error => error.status === 400, "invalid profile image collection saves are rejected before queuing a GitHub write");

  // Execute the real client preparation pipeline for a 3840x2160 upload and
  // confirm it is fit within the 2560px 4K-background target with high-quality
  // smoothing, and that client validation enforces the same 1 MB byte budget.
  const pipelineStart = app.indexOf("const ATHLETE_PROFILE_IMAGE_TYPES=");
  const pipelineEnd = app.indexOf("function renderAthleteProfileImagePreview(", pipelineStart);
  assert.ok(pipelineStart >= 0 && pipelineEnd > pipelineStart, "client profile image pipeline is present");
  const draws = [];
  const smoothing = [];
  const WEBP_DATA_URL = "data:image/webp;base64,UklGRg==";
  class FakeFileReader {
    readAsDataURL() { this.result = "data:image/jpeg;base64,AAAA"; queueMicrotask(() => this.onload?.()); }
  }
  class FakeImage {
    naturalWidth = 3840;
    naturalHeight = 2160;
    set src(value) { this._src = value; queueMicrotask(() => this.onload?.()); }
  }
  const fakeCanvas = {
    width: 0, height: 0,
    getContext() {
      return {
        imageSmoothingEnabled: false,
        imageSmoothingQuality: "",
        globalCompositeOperation: "source-over",
        fillStyle: "",
        drawImage(image, x, y, width, height) {
          draws.push({ width, height });
          smoothing.push(this.imageSmoothingQuality);
        },
        fillRect() {}
      };
    },
    toDataURL(type) { return type === "image/webp" ? WEBP_DATA_URL : "data:image/jpeg;base64,/9j/4AAQ"; }
  };
  const pipelineContext = {
    document: { createElement: tag => tag === "canvas" ? fakeCanvas : {} },
    FileReader: FakeFileReader,
    Image: FakeImage,
    Promise, Map, Math, Number, String, Error, RegExp, console
  };
  vm.createContext(pipelineContext);
  vm.runInContext(`${app.slice(pipelineStart, pipelineEnd)}\nglobalThis.readImage = readAthleteProfileImageFile;\nglobalThis.validImage = validAthleteProfileImageDataUrl;`, pipelineContext);
  const prepared4k = await pipelineContext.readImage({ type: "image/jpeg", size: 6 * 1024 * 1024 });
  assert.equal(prepared4k, WEBP_DATA_URL, "a 3840x2160 JPEG upload is resized and encoded successfully");
  assert.deepEqual(JSON.parse(JSON.stringify(draws[0])), { width: 2560, height: 1440 }, "3840x2160 source is fitted to 2560x1440 for the profile background");
  assert.equal(smoothing[0], "high", "4K downscaling uses high-quality smoothing");
  const clientLargePng = "data:image/png;base64," + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(600 * 1024, 1)]).toString("base64");
  assert.equal(pipelineContext.validImage(clientLargePng), true, "client accepts images within the 1 MB budget");
  assert.equal(pipelineContext.validImage("data:image/png;base64," + "A".repeat(1399976)), false, "client rejects images over the 1 MB decoded budget");

  // Execute the real client helpers and popup renderer. When no image is set,
  // the popup markup must remain exactly the original structure; when one is
  // set, the image appears in the profile header.
  const helperStart = app.indexOf("const ATHLETE_PROFILE_IMAGE_TYPES=");
  const helperEnd = app.indexOf("function readAthleteProfileImageFile(");
  const modalStart = app.indexOf("function openAthleteDetail(");
  const modalEnd = app.indexOf("function athleteResultDateValue(", modalStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart && modalStart >= 0 && modalEnd > modalStart, "profile helpers and athlete popup are present");
  const dialog = { id: "", innerHTML: "", className: "", open: false, showModal() { this.open = true; }, querySelector() { return { onclick: null }; }, addEventListener() {}, setAttribute() {} };
  const context = {
    document: { getElementById: id => id === "athleteDetailDialog" ? dialog : null, createElement: () => dialog, body: { append() {} } },
    $: id => id === "athleteDetailDialog" ? dialog : null,
    window: { KF_RESULTS_ARCHIVE_URL: "https://archive.example.test/", location: { href: "https://fantasy.example.test/athletes.html" } },
    location: { href: "https://fantasy.example.test/athletes.html" },
    clean: value => String(value ?? "").trim(),
    esc: value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;"),
    name: athlete => String(athlete.name || ""),
    id: athlete => String(athlete.id || athlete.riderId || ""),
    athletes: () => context.__athletes,
    owner: () => null,
    athleteSeasonPoints: () => 18,
    activeSeasonYear: () => "2027",
    resultsArchiveAthleteProfileUrl: () => "https://archive.example.test/?athleteId=rider-1",
    athleteBannerHTML: () => "<div>BANNER</div>",
    athleteNameHTML: athlete => `<div>${athlete.name}</div>`,
    seriesDisplayHTML: () => "450",
    __athletes: [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450" }]
  };
  vm.runInNewContext(`${app.slice(helperStart, helperEnd)}\n${app.slice(modalStart, modalEnd)}\nglobalThis.__openAthleteDetail=openAthleteDetail;`, context);
  context.__openAthleteDetail("rider-1");
  const noImageMarkup = dialog.innerHTML;
  assert.ok(noImageMarkup.startsWith('<div class="athlete-detail-shell"><div>BANNER</div><header class="athlete-detail-header"><div><p class="eyebrow">ATHLETE PROFILE</p>'), "no-image profile uses the exact original shell and header markup");
  assert.ok(noImageMarkup.endsWith('View full athlete profile on Kaiser Motorsports Results Archive ↗</a></div>'), "no-image profile uses the exact original closing markup");
  assert.ok(!noImageMarkup.includes("athlete-detail-profile-image") && !noImageMarkup.includes("athlete-profile-body") && !noImageMarkup.includes("athlete-profile-content"), "no-image profile renders no image element or extra wrapper");
  assert.equal(dialog.open, true, "profile popup opens as before");

  context.__athletes = [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450", profileImage: PNG_DATA_URL }];
  context.__openAthleteDetail("rider-1");
  const imageMarkup = dialog.innerHTML;
  assert.ok(imageMarkup.startsWith(`<div class="athlete-detail-shell"><div>BANNER</div><div class="athlete-profile-body"><img class="athlete-detail-profile-image" src="${PNG_DATA_URL}" alt="Jett Lawrence profile photo"><div class="athlete-profile-content"><header class="athlete-detail-header"><div>`), "set profile image becomes the background stage directly below the manufacturer banner behind all profile content");
  assert.ok(imageMarkup.endsWith('View full athlete profile on Kaiser Motorsports Results Archive ↗</a></div></div></div>'), "image profile closes the content and background stage wraps cleanly");
  assert.ok(!imageMarkup.includes('athlete-detail-header has-profile-image'), "the profile photo no longer occupies a small thumbnail slot in the header");
  assert.ok(imageMarkup.includes('alt="Jett Lawrence profile photo"'), "profile image has accessible alternative text");
  assert.ok(imageMarkup.includes("athlete-detail-stats-current") && imageMarkup.includes("View full athlete profile on Kaiser Motorsports Results Archive"), "existing profile content remains intact with an image");
  assert.ok(!imageMarkup.includes("javascript:"), "unsafe image values are never rendered");

  context.__athletes = [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450", profileImage: "javascript:alert(1)" }];
  context.__openAthleteDetail("rider-1");
  assert.equal(dialog.innerHTML, noImageMarkup, "invalid saved image data falls back to the exact no-image rendering");

  // Storage bridge: athlete collections containing profile images stay in
  // memory instead of filling localStorage, yet still save through the normal
  // GitHub entity API with the image intact.
  const values = new Map();
  const localStorage = {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  };
  const putCalls = [];
  const remoteAthletes = [{ id: "rider-1", name: "Jett Lawrence", profileImage: PNG_DATA_URL }];
  const remoteTeams = [{ key: "team-1", name: "Team One", roster: [{ ...remoteAthletes[0] }] }];
  const jsonResponse = body => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => body });
  const fetch = async (url, options = {}) => {
    const parsed = new URL(String(url), "https://league.example");
    if (parsed.pathname === "/api/github/status") return jsonResponse({ configured: true, verified: true, build: "kf-rider-profile-image-20261227d", activeYear: 2027, statusYear: 2027 });
    if (parsed.pathname === "/api/state" && !options.method) {
      return jsonResponse({
        state: { kaiserFantasyAthletes: remoteAthletes, kaiserFantasyTeams: remoteTeams, kaiserFantasyTrades: [], kaiserFantasyDraftState: { picks: [] }, kaiserFantasyDraftSettings: {}, kaiserFantasySchedule: [] },
        keyUpdatedAt: { kaiserFantasyAthletes: 100, kaiserFantasyTeams: 100 }, savedAt: 100, activeYear: 2027, seasonYear: 2027, storageLabel: "GitHub season files"
      });
    }
    if (parsed.pathname === "/api/state/entities" && options.method === "PUT") {
      const body = JSON.parse(options.body);
      putCalls.push(body);
      return jsonResponse({ ok: true, appliedKeys: ["kaiserFantasyAthletes"], seasonYear: 2027 });
    }
    throw new Error(`Unexpected bootstrap request: ${options.method || "GET"} ${url}`);
  };
  const body = { prepend() {}, appendChild(node) { if (String(node.src || "").startsWith("/runtime-config.js")) queueMicrotask(() => node.onload?.()); } };
  const document = { readyState: "complete", body, createElement: () => ({}), querySelector: () => null, getElementById: () => null, addEventListener() {} };
  const window = {};
  vm.runInNewContext(bootstrap, { window, document, localStorage, fetch, console, Date, Promise, Set, JSON, Object, Number, String, URL, location: { origin: "https://league.example" } });
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(window.KFStorage.mode, "server", "test browser connects to GitHub-backed season storage");
  assert.equal(JSON.parse(JSON.stringify(window.KFStorage.read("kaiserFantasyAthletes")))[0].profileImage, PNG_DATA_URL, "profile image remains readable from the season working copy");
  assert.equal(values.has("kaiserFantasyAthletes"), false, "athlete records with profile images are not mirrored into localStorage");
  assert.equal(values.has("__kf_season_local__2027__value__kaiserFantasyAthletes"), false, "no oversized scoped athlete mirror is written to localStorage");
  assert.equal(values.has("kaiserFantasyTeams"), false, "team roster copies carrying profile images are also kept out of localStorage");
  assert.equal(JSON.parse(JSON.stringify(window.KFStorage.read("kaiserFantasyTeams")))[0].roster[0].profileImage, PNG_DATA_URL, "team roster copies keep the profile image in the working copy");

  const updatedAthletes = [{ id: "rider-1", name: "Jett Lawrence", profileImage: PNG_DATA_URL, number: "1" }];
  await window.KFStorage.writeEntities([{ key: "kaiserFantasyAthletes", id: "rider-1", value: updatedAthletes[0] }], { kaiserFantasyAthletes: updatedAthletes });
  assert.equal(putCalls.length, 1, "the profile image save uses one entity-patch request");
  assert.equal(putCalls[0].patches[0].value.profileImage, PNG_DATA_URL, "the entity patch carries the profile image into the GitHub-backed league save");
  assert.equal(window.KFStorage.pendingWrites, 0, "the image save is confirmed through the normal storage bridge");
  assert.equal(values.has("kaiserFantasyAthletes"), false, "saving an image does not attempt a localStorage mirror");

  console.log("Rider profile image tests passed: commissioner picker/preview/remove wiring, client validation and 4K-ready 2560px/1 MB preparation, server data-URL signature/size enforcement on entity/batch/full saves, exact no-image popup fallback, profile image rendering, and GitHub-backed persistence without localStorage quota pressure.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
