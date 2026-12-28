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
assert.match(app, /if\(profileImage\)\{updated\.profileImage=profileImage;delete updated\.profileImageAvailable\}else if\(profileImageRemoved\)\{delete updated\.profileImage;updated\.profileImageAvailable=false\}else if\(current\.profileImageAvailable===true\)\{delete updated\.profileImage;updated\.profileImageAvailable=true\}/, "the athlete record stores a new image, explicitly removes one, or keeps the existing server image without re-uploading the data URL");
assert.match(app, /const profileImageRemoved=\$\(\"editAthProfileImageData\"\)\?\.dataset\?\.profileImageRemoved===\"1\";/, "the edit form tracks an intentional image removal");
assert.match(app, /if\(hidden\.dataset\)hidden\.dataset\.profileImageRemoved=\"1\";/, "removing an athlete image sets the explicit removal marker");
assert.match(app, /if\(hidden\.dataset\)delete hidden\.dataset\.profileImageRemoved;/, "choosing a new image or resetting the field clears the removal marker");
assert.match(app, /loadAthleteProfileImage\(a\)\.then\(profileImage=>\{/, "the edit form loads a saved image only when the rider is opened for editing");
assert.match(app, /if\(profileImageRequest!==editAthleteProfileImageRequest\)return;/, "stale lazy edit-image requests cannot overwrite a different rider form");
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
assert.match(serverSource(), /assertValidProfileImagesInState\(values, incomingEntries\.map\(\(\[key\]\) => key\)\)/, "batch/key saves validate incoming athlete images");
assert.match(serverSource(), /validateAthleteProfileImageRecord\(patch\.value, "Athlete"\)/, "entity athlete patches validate profile images before persistence");
assert.match(serverSource(), /assertValidProfileImagesInState\(normalized\.state\)/, "full season saves validate profile images");
assert.match(serverSource(), /url\.pathname === "\/api\/state\/profile-image" && req\.method === "GET"/, "the server exposes an on-demand single-rider profile image endpoint");
assert.match(serverSource(), /url\.searchParams\.get\("includeProfileImages"\)/, "full backups can explicitly opt into profile image data");
assert.match(serverSource(), /const state = publicStateForClient\(database\.state, \{ includeProfileImages, excludeScores: deferScores \}\);/, "ordinary state responses use the stripped client state");

// State responses strip full data URLs and expose only a small availability
// marker so all saved images are never transferred or parsed on page load.
const PNG_ALT = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAwEBPwF//8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAgBAgEBPwF//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPyF//9oADAMBAAIAAwAAABD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/EB//xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/EB//xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/EB//2Q==";
const publicFixture = {
  kaiserFantasyAthletes: [
    { id: "rider-1", name: "Jett Lawrence", primarySeries: "450", profileImage: PNG_DATA_URL },
    { id: "rider-2", name: "No Photo", primarySeries: "450" }
  ],
  kaiserFantasyTeams: [
    { key: "team-1", name: "Team One", profileImage: "data:image/png;base64,AAAA", roster: [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450", profileImage: PNG_DATA_URL }] }
  ],
  kaiserFantasyScores: [{ id: "score-1", riderId: "rider-1" }]
};
const publicState = server.publicStateForClient(publicFixture);
assert.equal(Object.prototype.hasOwnProperty.call(publicState.kaiserFantasyAthletes[0], "profileImage"), false, "ordinary state responses never include a rider image data URL");
assert.equal(publicState.kaiserFantasyAthletes[0].profileImageAvailable, true, "a rider with a stored image is marked available for lazy loading");
assert.equal(Object.prototype.hasOwnProperty.call(publicState.kaiserFantasyAthletes[1], "profileImageAvailable"), false, "riders without an image receive no availability marker");
assert.equal(Object.prototype.hasOwnProperty.call(publicState.kaiserFantasyTeams[0], "profileImage"), false, "team records never expose image data");
assert.equal(Object.prototype.hasOwnProperty.call(publicState.kaiserFantasyTeams[0].roster[0], "profileImage"), false, "roster copies strip full image data from ordinary responses");
assert.equal(publicState.kaiserFantasyTeams[0].roster[0].profileImageAvailable, true, "roster copies keep only the lightweight availability marker");
assert.equal(publicFixture.kaiserFantasyAthletes[0].profileImage, PNG_DATA_URL, "sanitizing a response never mutates the stored season data");
const fullState = server.publicStateForClient(publicFixture, { includeProfileImages: true });
assert.equal(fullState.kaiserFantasyAthletes[0].profileImage, PNG_DATA_URL, "opt-in export/backup retrieval can still include the full image");
assert.equal(fullState.kaiserFantasyTeams[0].roster[0].profileImage, PNG_DATA_URL, "opt-in retrieval includes roster copies intact");
assert.equal(server.publicStateValueForClient("kaiserFantasyAthletes", publicFixture.kaiserFantasyAthletes)[0].profileImageAvailable, true, "individual category responses also strip image data");
assert.equal(server.findAthleteProfileImageRecord(publicFixture, { id: "rider-1" }).name, "Jett Lawrence", "the on-demand lookup finds an athlete by ID");
assert.equal(server.findAthleteProfileImageRecord(publicFixture, { name: "No Photo", athleteClass: "450" }).id, "rider-2", "the on-demand lookup can resolve an athlete by name and class");
assert.equal(server.athleteProfileImageValue(server.findAthleteProfileImageRecord(publicFixture, { name: "Jett Lawrence" })), PNG_DATA_URL, "the on-demand response validates only the clicked rider's image");

// Saving stripped client records preserves images through availability markers;
// explicit removals clear the image, and inline replacements take precedence.
const oldDatabase = {
  state: {
    kaiserFantasyAthletes: [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450", profileImage: PNG_DATA_URL }],
    kaiserFantasyTeams: [{ key: "team-1", name: "Team One", roster: [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450", profileImage: PNG_DATA_URL }] }]
  }
};
const hydrated = server.hydrateStateProfileImages(oldDatabase, {
  kaiserFantasyAthletes: [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450", number: "18", profileImageAvailable: true }],
  kaiserFantasyTeams: [{ key: "team-1", name: "Team One", roster: [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450", number: "18", profileImageAvailable: true }] }]
});
assert.equal(hydrated.kaiserFantasyAthletes[0].profileImage, PNG_DATA_URL, "an unrelated athlete edit keeps the existing server-side image");
assert.equal(hydrated.kaiserFantasyAthletes[0].profileImageAvailable, undefined, "the transient availability marker is not persisted");
assert.equal(hydrated.kaiserFantasyAthletes[0].number, "18", "the submitted athlete changes are preserved alongside the hydrated image");
assert.equal(hydrated.kaiserFantasyTeams[0].roster[0].profileImage, PNG_DATA_URL, "roster copies are hydrated back from the existing team or master image");
assert.equal(hydrated.kaiserFantasyTeams[0].roster[0].profileImageAvailable, undefined, "roster availability markers are not persisted");
const removedState = server.hydrateStateProfileImages(oldDatabase, {
  kaiserFantasyAthletes: [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450", profileImageAvailable: false }],
  kaiserFantasyTeams: [{ key: "team-1", name: "Team One", roster: [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450", profileImageAvailable: false }] }]
});
assert.equal(removedState.kaiserFantasyAthletes[0].profileImage, undefined, "an explicit removal clears the stored athlete image");
assert.equal(removedState.kaiserFantasyTeams[0].roster[0].profileImage, undefined, "an explicit removal clears roster copies too");
assert.equal(removedState.kaiserFantasyAthletes[0].profileImageAvailable, undefined, "removal does not persist the availability marker");
const replacedState = server.hydrateStateProfileImages(oldDatabase, {
  kaiserFantasyAthletes: [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450", profileImage: PNG_ALT }]
});
assert.equal(replacedState.kaiserFantasyAthletes[0].profileImage, PNG_ALT, "a newly uploaded inline image replaces the existing image");
const athletePatch = server.hydrateEntityPatchProfileImages(oldDatabase, "kaiserFantasyAthletes", { id: "rider-1", name: "Jett Lawrence", primarySeries: "450", number: "18", profileImageAvailable: true });
assert.equal(athletePatch.profileImage, PNG_DATA_URL, "entity patches preserve an existing athlete image when the client sent a stripped record");
const removedPatch = server.hydrateEntityPatchProfileImages(oldDatabase, "kaiserFantasyAthletes", { id: "rider-1", name: "Jett Lawrence", primarySeries: "450", profileImageAvailable: false });
assert.equal(removedPatch.profileImage, undefined, "entity patches honor explicit image removal");
const teamPatch = server.hydrateEntityPatchProfileImages(oldDatabase, "kaiserFantasyTeams", { key: "team-1", name: "Team One", roster: [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450", profileImageAvailable: true }] });
assert.equal(teamPatch.roster[0].profileImage, PNG_DATA_URL, "team entity patches hydrate roster copies without re-uploading image data");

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

  // Execute the real client helpers and popup renderer. The popup first paints
  // the exact no-image baseline, requests only the clicked rider's image on
  // demand, and wraps the profile stage only after a valid image arrives.
  const helperStart = app.indexOf("const ATHLETE_PROFILE_IMAGE_TYPES=");
  const helperEnd = app.indexOf("function raceNumberValue(");
  const modalStart = app.indexOf("function openAthleteDetail(");
  const modalEnd = app.indexOf("function athleteResultDateValue(", modalStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart && modalStart >= 0 && modalEnd > modalStart, "profile helpers and athlete popup are present");
  assert.match(app, /profileImage=inlineImage\|\|cachedAthleteProfileImage\(a\);/, "the popup paints any cached image immediately");
  assert.match(app, /paint\(profileImage\);[\s\S]*if\(profileImage\|\|a\?\.profileImageAvailable!==true\)return;[\s\S]*loadAthleteProfileImage\(a\)\.then/, "the popup only starts a lazy image request when the clicked rider has an available image");
  assert.match(app, /if\(request!==dialog\._athleteDetailRequest\|\|String\(athleteId\)!==dialog\._athleteDetailAthlete\)return;/, "a stale lazy image response cannot replace a different rider popup");

  const dialog = { id: "", innerHTML: "", className: "", open: false, showModal() { this.open = true; }, querySelector() { return { onclick: null }; }, addEventListener() {}, setAttribute() {} };
  const fetchCalls = [];
  let pendingFetch = null;
  const fetchJsonResponse = image => ({ ok: true, status: 200, json: async () => ({ ok: true, profileImage: image }) });
  const context = {
    document: { getElementById: id => id === "athleteDetailDialog" ? dialog : null, createElement: () => dialog, body: { append() {} } },
    $: id => id === "athleteDetailDialog" ? dialog : null,
    window: { KF_RESULTS_ARCHIVE_URL: "https://archive.example.test/", location: { href: "https://fantasy.example.test/athletes.html" } },
    location: { href: "https://fantasy.example.test/athletes.html", origin: "https://fantasy.example.test", protocol: "https:" },
    fetch: (url, options) => { fetchCalls.push({ url: String(url), options }); return new Promise(resolve => { pendingFetch = resolve; }); },
    URL, Promise,
    clean: value => String(value ?? "").trim(),
    norm: value => String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]/g, ""),
    esc: value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;"),
    name: athlete => String(athlete.name || ""),
    id: athlete => String(athlete.id || athlete.riderId || ""),
    cls: athlete => String(athlete.primarySeries || athlete.class || athlete.riderClass || "450"),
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
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));

  context.__openAthleteDetail("rider-1");
  const noImageMarkup = dialog.innerHTML;
  assert.equal(fetchCalls.length, 0, "opening a rider without a saved image performs no image request");
  assert.ok(noImageMarkup.startsWith('<div class="athlete-detail-shell"><div>BANNER</div><header class="athlete-detail-header"><div><p class="eyebrow">ATHLETE PROFILE</p>'), "no-image profile uses the exact original shell and header markup");
  assert.ok(noImageMarkup.endsWith('View full athlete profile on Kaiser Motorsports Results Archive ↗</a></div>'), "no-image profile uses the exact original closing markup");
  assert.ok(!noImageMarkup.includes("athlete-detail-profile-image") && !noImageMarkup.includes("athlete-profile-body") && !noImageMarkup.includes("athlete-profile-content"), "no-image profile renders no image element or extra wrapper");
  assert.equal(dialog.open, true, "profile popup opens as before");

  context.__athletes = [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450", profileImage: PNG_DATA_URL }];
  context.__openAthleteDetail("rider-1");
  const imageMarkup = dialog.innerHTML;
  assert.equal(fetchCalls.length, 0, "an inline backup/import image renders without an extra request");
  assert.ok(imageMarkup.startsWith(`<div class="athlete-detail-shell"><div>BANNER</div><div class="athlete-profile-body"><img class="athlete-detail-profile-image" src="${PNG_DATA_URL}" alt="Jett Lawrence profile photo"><div class="athlete-profile-content"><header class="athlete-detail-header"><div>`), "set profile image becomes the background stage directly below the manufacturer banner behind all profile content");
  assert.ok(imageMarkup.endsWith('View full athlete profile on Kaiser Motorsports Results Archive ↗</a></div></div></div>'), "image profile closes the content and background stage wraps cleanly");
  assert.ok(!imageMarkup.includes('athlete-detail-header has-profile-image'), "the profile photo no longer occupies a small thumbnail slot in the header");
  assert.ok(imageMarkup.includes('alt="Jett Lawrence profile photo"'), "profile image has accessible alternative text");
  assert.ok(imageMarkup.includes("athlete-detail-stats-current") && imageMarkup.includes("View full athlete profile on Kaiser Motorsports Results Archive"), "existing profile content remains intact with an image");
  assert.ok(!imageMarkup.includes("javascript:"), "unsafe image values are never rendered");

  context.__athletes = [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450", profileImage: "javascript:alert(1)" }];
  context.__openAthleteDetail("rider-1");
  assert.equal(dialog.innerHTML, noImageMarkup, "invalid saved image data falls back to the exact no-image rendering");
  assert.equal(fetchCalls.length, 0, "an invalid inline image does not trigger a lazy request");

  // A server-stripped athlete starts with the exact baseline and only fetches
  // that rider's image after the rider is clicked.
  fetchCalls.length = 0; pendingFetch = null;
  context.__athletes = [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450", profileImageAvailable: true }];
  context.__openAthleteDetail("rider-1");
  assert.equal(dialog.innerHTML, noImageMarkup, "a lazy rider paints the exact original no-image markup before the image arrives");
  assert.equal(fetchCalls.length, 1, "only the clicked rider's image is requested");
  assert.equal(fetchCalls[0].url, "/api/state/profile-image?year=2027&id=rider-1&name=Jett+Lawrence&class=450", "the on-demand request identifies the clicked rider and season");
  assert.equal(fetchCalls[0].options.cache, "no-store", "profile image responses are not stale-cached by the browser");
  pendingFetch(fetchJsonResponse(PNG_DATA_URL));
  await flush();
  assert.equal(dialog.innerHTML, imageMarkup, "the valid lazy image upgrades the popup to the full profile background stage");
  assert.equal(fetchCalls.length, 1, "the lazy image load does not repeat for the same rider");

  context.__openAthleteDetail("rider-1");
  assert.equal(dialog.innerHTML, imageMarkup, "reopening a rider immediately uses the per-rider cached image");
  assert.equal(fetchCalls.length, 1, "reopening a cached rider performs no additional image request");

  context.__athletes = [{ id: "rider-2", name: "Invalid Image Rider", primarySeries: "450", profileImageAvailable: true }];
  context.__openAthleteDetail("rider-2");
  assert.ok(!dialog.innerHTML.includes("athlete-profile-body"), "invalid lazy image begins with the baseline profile");
  pendingFetch(fetchJsonResponse("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="));
  await flush();
  assert.ok(!dialog.innerHTML.includes("athlete-profile-body"), "an invalid lazy image response leaves the exact baseline profile unchanged");
  const invalidFetchCount = fetchCalls.length;
  context.__openAthleteDetail("rider-2");
  await flush();
  assert.equal(fetchCalls.length, invalidFetchCount, "a failed/empty image result is cached so clicking the rider again does not refetch");

  // Stale request guard: switching riders before an image resolves must not
  // overwrite the newly opened rider's popup.
  context.__athletes = [
    { id: "rider-3", name: "Slow Image Rider", primarySeries: "450", profileImageAvailable: true },
    { id: "rider-4", name: "Fast Baseline Rider", primarySeries: "450" }
  ];
  context.__openAthleteDetail("rider-4");
  const rider4Baseline = dialog.innerHTML;
  context.__openAthleteDetail("rider-3");
  const rider3Fetch = pendingFetch;
  context.__openAthleteDetail("rider-4");
  assert.equal(dialog.innerHTML, rider4Baseline, "opening another rider uses that rider's baseline");
  rider3Fetch(fetchJsonResponse(PNG_DATA_URL));
  await flush();
  assert.equal(dialog.innerHTML, rider4Baseline, "a late image for a previously clicked rider does not alter the current rider popup");

  // Storage bridge: the browser works with stripped records, keeps image-bearing
  // collections memory-only, and requests full images only for exports/backups.
  const values = new Map();
  const localStorage = {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key)
  };
  const putCalls = [];
  const stateRequests = [];
  const remoteAthletes = [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450", profileImage: PNG_DATA_URL }];
  const remoteTeams = [{ key: "team-1", name: "Team One", roster: [{ ...remoteAthletes[0] }] }];
  const publicAthletes = remoteAthletes.map(({ profileImage, ...athlete }) => ({ ...athlete, profileImageAvailable: true }));
  const publicTeams = remoteTeams.map(team => ({ ...team, roster: team.roster.map(({ profileImage, ...athlete }) => ({ ...athlete, profileImageAvailable: true })) }));
  const jsonResponse = body => ({ ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => body });
  const fetch = async (url, options = {}) => {
    const parsed = new URL(String(url), "https://league.example");
    if (parsed.pathname === "/api/github/status") return jsonResponse({ configured: true, verified: true, build: "kf-rider-profile-image-20261227f", activeYear: 2027, statusYear: 2027 });
    if (parsed.pathname === "/api/state" && !options.method) {
      const full = parsed.searchParams.get("includeProfileImages") === "1";
      stateRequests.push(parsed.search);
      return jsonResponse({
        state: {
          kaiserFantasyAthletes: full ? remoteAthletes : publicAthletes,
          kaiserFantasyTeams: full ? remoteTeams : publicTeams,
          kaiserFantasyTrades: [], kaiserFantasyDraftState: { picks: [] }, kaiserFantasyDraftSettings: {}, kaiserFantasySchedule: []
        },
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
  assert.equal(JSON.parse(JSON.stringify(window.KFStorage.read("kaiserFantasyAthletes")))[0].profileImageAvailable, true, "the working copy marks that a rider image can be loaded on demand");
  assert.equal(JSON.parse(JSON.stringify(window.KFStorage.read("kaiserFantasyAthletes")))[0].profileImage, undefined, "ordinary page loading never downloads or holds inline image data");
  assert.equal(values.has("kaiserFantasyAthletes"), false, "athlete records with available profile images are not mirrored into localStorage");
  assert.equal(values.has("__kf_season_local__2027__value__kaiserFantasyAthletes"), false, "no oversized scoped athlete mirror is written to localStorage");
  assert.equal(values.has("kaiserFantasyTeams"), false, "team roster copies carrying profile image markers are also kept out of localStorage");
  assert.equal(JSON.parse(JSON.stringify(window.KFStorage.read("kaiserFantasyTeams")))[0].roster[0].profileImageAvailable, true, "team roster copies keep only the lightweight marker in the working copy");
  assert.equal(stateRequests.every(search => !/includeProfileImages=1/.test(search)), true, "normal page startup does not request profile image data");

  const exported = await window.KFStorage.exportState();
  assert.equal(exported.kaiserFantasyAthletes[0].profileImage, PNG_DATA_URL, "export/backup explicitly retrieves full rider images");
  assert.equal(exported.kaiserFantasyTeams[0].roster[0].profileImage, PNG_DATA_URL, "export/backup includes roster copy images");
  assert.ok(stateRequests.some(search => /includeProfileImages=1/.test(search)), "the backup request opts into full profile image data");

  const updatedAthletes = [{ id: "rider-1", name: "Jett Lawrence", profileImage: PNG_DATA_URL, number: "1" }];
  await window.KFStorage.writeEntities([{ key: "kaiserFantasyAthletes", id: "rider-1", value: updatedAthletes[0] }], { kaiserFantasyAthletes: updatedAthletes });
  assert.equal(putCalls.length, 1, "the profile image save uses one entity-patch request");
  assert.equal(putCalls[0].patches[0].value.profileImage, PNG_DATA_URL, "a newly selected profile image travels in the entity patch into the GitHub-backed save");
  assert.equal(window.KFStorage.pendingWrites, 0, "the image save is confirmed through the normal storage bridge");
  assert.equal(values.has("kaiserFantasyAthletes"), false, "saving an image does not attempt a localStorage mirror");

  const preservedAthletes = [{ id: "rider-1", name: "Jett Lawrence", primarySeries: "450", profileImageAvailable: true, number: "2" }];
  await window.KFStorage.writeEntities([{ key: "kaiserFantasyAthletes", id: "rider-1", value: preservedAthletes[0] }], { kaiserFantasyAthletes: preservedAthletes });
  assert.equal(putCalls.length, 2, "an unrelated rider edit saves without re-uploading image data");
  assert.equal(Object.prototype.hasOwnProperty.call(putCalls[1].patches[0].value, "profileImage"), false, "stripped client records omit the profile image data URL");
  assert.equal(putCalls[1].patches[0].value.profileImageAvailable, true, "the stripped record carries only the availability marker for server hydration");

  console.log("Rider profile image tests passed: commissioner picker/preview/remove wiring, client validation and 4K-ready 2560px/1 MB preparation, server data-URL signature/size enforcement on entity/batch/full saves, stripped lazy state responses, on-demand single-rider loading and caching, preserved/removed image hydration, exact no-image baseline rendering, and GitHub-backed persistence without localStorage quota pressure.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
