KAISER FAMILY FANTASY SMX — GITHUB-ONLY / NODE.JS PROJECT

This package restores the league's core structure to the version from the GASGAS-logo update, while retaining the requested additions: the site-wide motocross background, Triple Crown Series with CAN 250 and CAN 450, primary/secondary rider affiliations, MXON, and the Reigning Triple Crown Champion checkbox and number-plate color.

ROSTER / DRAFT STRUCTURE
- SMX draft room: 250 (3), 450 (3). SMX Next is not an active division.
- Triple Crown Series draft room: CAN 250 (2), CAN 450 (2).
- MXGP draft room: MXGP (3), MX2 (3).
- MotoGP draft room: MotoGP (3).
- F1 draft room: F1 (3).
- Total: 22 primary-series roster spots per team.
- Riders may have multiple secondary affiliations. Only the Primary Series counts toward team roster limits and quotas.
- A rider may belong to only one fantasy team across all draft rooms.

REMOVED SERIES
- All WMX divisions and SMX Next are removed from active rider, roster, draft, and scoring choices.
- F2, F3, Moto2, Moto3, and F1 Academy are removed as separate classes.
- Existing F2/F3/F1 Academy primary riders migrate into F1; existing Moto2/Moto3 primary riders migrate into MotoGP.
- WMX-only and SMX Next-only riders are archived in the athlete database and released from active rosters; if either has a valid retained secondary affiliation, that affiliation is promoted to Primary Series. Their old scoring records are retained as archived history.
- Existing teams with multiple former F2/F3/F1 Academy riders or Moto2/Moto3 riders may exceed the new F1/MotoGP quota after migration. Their rosters are preserved; review and drop excess riders through Team Management.

TRIPLE CROWN SERIES
- Triple Crown Series is its own schedule/scoring category and its own snake-draft room.
- Divisions: CAN 250 and CAN 450. Roster requirements: 2 each.
- Triple Crown Series scoring bonuses: Fastest qualifier (+2), Moto 1 winner (+5), Moto 2 winner (+5), Fastest lap (+1).
- TCS team standings appear as “TCS Points”. TCS scores remain separate from SMX and MXGP standings.
- Reigning Triple Crown Champion is available on Add Athlete and Edit Rider and receives gold numbers on a purple plate. Current Points Leader (white on red) remains the highest-priority number color.

MXON
- MXON remains a special schedule/scoring event and does not create a primary roster class or roster quota.
- MXON MXGP, MXON MX2, and MXON Open are secondary-only athlete affiliations, selectable when adding or editing a rider.
- Scoring has six tabs: MX2 Qualifying Race, MXGP Qualifying Race, Open Qualifying Race, Moto 1, Moto 2, and Moto 3.
- MX2 Qualifying Race selects only MXON MX2 riders; MXGP Qualifying Race selects only MXON MXGP riders; Open Qualifying Race selects only MXON Open riders.
- Moto 1 selects MXON MXGP and MXON MX2 riders; Moto 2 selects MXON MX2 and MXON Open riders; Moto 3 selects MXON MXGP and MXON Open riders.
- All six tabs have 40 rider positions and use the MXGP moto finish-points table (1st 25, 2nd 22, 3rd 20, 4th 18, 5th 16, then decreasing by one through 20th; 21st–40th receive 0 finish points).
- Qualifying Race bonuses: Fastest Lap (+1), Nation 1st Qualifying (+3), Nation 2nd Qualifying (+2), Nation 3rd Qualifying (+1).
- Moto bonuses: Fastest Lap (+1), Nation 1st (+10), Nation 2nd (+5), Nation 3rd (+3).
- MXON points are credited to the rider's primary-series standings bucket (SMX, TCS, or MXGP).

SCHEDULE
- Event types: SMX, Triple Crown Series, MXGP, MotoGP, F1, and MXON.
- Events support single-day and multi-day date ranges, round numbers, country, optional sub-region, and event editing.
- Commissioner can select a scheduled event from a dedicated Edit Scheduled Event control or use the Edit Scheduled Event button in that event row. Editing loads the saved event details into the schedule form; saving updates the existing event instead of creating a duplicate.
- Triple Crown Series schedule badge uses forest green. MXON uses blue.
- Roster moves and trades lock only for athletes affiliated with an actively scheduled series; other series remain open.

LARGE-SEASON PERFORMANCE
- Per-year season files are stored as gzip-compressed JSON at league-data/seasons/YYYY.json.gz. Existing plain YYYY.json files remain readable and are retained as a legacy fallback.
- Result saves reuse the cached GitHub content SHA and upload compressed JSON without re-downloading the full season file before each save.
- Large browser-to-server scoring save requests are gzip-compressed when the browser supports CompressionStream.
- Ordinary public pages load athlete, team, trade, draft, and schedule data plus compact pre-aggregated team/athlete point summaries. They do not download the full scoring ledger on initial page load.
- The complete scoring ledger is loaded only for Commissioner scoring/history and on demand when a team owner opens detailed scoring.
- Public standings and athlete point totals use compact summaries; the server caches those summaries and invalidates them when scoring data changes.
- Startup GitHub reads use a short five-second in-memory JSON read cache and coalesce simultaneous reads of the same file. Writes invalidate the affected cached path. Set GITHUB_JSON_READ_CACHE_MS to change the window (0 disables the read cache).
- The live /api/github/status probe always checks GitHub metadata/commit directly, but for season files larger than GitHub's 1 MB inline limit it does not download the multi-megabyte blob just to verify availability (large season files often contain profile images). Small files still populate the short cache for the immediately following state request.
- Large season and overlay files use GitHub's raw media type instead of base64 JSON blobs when reading content, cutting download size by about 25%.
- The server binds its port before warming the active season in the background, so static pages and health checks respond immediately instead of waiting for GitHub downloads.
- Browser startup skips a redundant final status recheck unless it recovered an offline browser edit into GitHub.
- Split state and scoring overlays are read alongside the base season file instead of waiting for the base file to finish first. Manual reloads and explicit refresh/force reads bypass cached JSON reads.
- Loaded scoring views check the summary version during refresh and fetch full history only when new scoring data exists. Large JSON API responses use gzip when supported.
- Every scoring record, historical result, and backup remains complete. The next successful save upgrades an older plain JSON season path to its compressed `.json.gz` version; the original plain file is retained as a fallback and is not deleted.

GITHUB-ONLY STORAGE / RENDER DEPLOYMENT
- GitHub is the only shared persistent store for league data. Default repository: tkaiser930-droid/LeagueSave. Each season is stored in league-data/seasons/YYYY.json.gz (gzip-compressed JSON), with league-data/season-index.json tracking active and archived years.
- The Node server loads the active season from GitHub into memory at startup and commits each accepted change directly back to that season file. Existing plain league-data/seasons/YYYY.json files and the former league-data/league-data.json path remain readable as migration sources; the next successful save writes the compressed league-data/seasons/YYYY.json.gz version.
- No Render persistent disk or local server-side league-data JSON file is used. The Render service hosts the website and API only.
- In Render > Service > Environment, set GITHUB_TOKEN, GITHUB_REPOSITORY=tkaiser930-droid/LeagueSave, GITHUB_BACKUP_PASSWORD, COMMISSIONER_PASSWORD, COMMISSIONER_SESSION_SECRET, GITHUB_BRANCH (blank for default), GITHUB_DATA_PATH=league-data/league-data.json (legacy migration only), GITHUB_SEASON_DIRECTORY=league-data/seasons, GITHUB_SEASON_INDEX_PATH=league-data/season-index.json, and KF_ACTIVE_SEASON=2027. The token needs Contents: Read and write and Metadata: Read.
- Do not set DATA_DIR. The included render.yaml no longer declares a persistent disk.
- Before deploying this update from the former disk-based version, first use the current live site’s Commissioner > Data & Backup > Save Current League JSON to GitHub. Confirm the GitHub commit and download a JSON backup. Only then deploy and remove the old Render persistent disk.
- Manual portable JSON download and restore remain available in Data & Backup. When GitHub is offline, the browser copy can still be downloaded; server-side shared saving reports an error rather than falling back to a Render disk.
- For Docker deployment, use the included Dockerfile; no persistent disk is required.

LOCAL DEVELOPMENT
- Install Node.js 22 or newer.
- Copy .env.example to .env and configure the GitHub token/repository/password for shared saving.
- Run npm install and npm start.
- Open the URL printed by the server (normally http://127.0.0.1:10000/).
- Without a configured GitHub token, the site intentionally uses browser-only storage. The portable JSON download is still available; no local server-side league-data file is created.

DATA SAFETY
- Download a league backup from Data & Backup before deploying updates, importing old data, or resetting the league.
- The GitHub repository is the only shared persistent source of truth. Browser localStorage retains a local working copy and supports portable backup downloads.
- The server writes each accepted change directly to GitHub. If GitHub rejects a save, the browser copy is retained and the save failure is surfaced; there is no Render/local-file fallback.

BACKGROUND AND BRANDING
- The enhanced motocross action image remains at assets/site-background.webp and is applied across every page.
- Manufacturer logos and colors from the GASGAS-logo version remain. Later sponsor-only badge entries have been removed as part of this rollback.

RIDER PROFILE IMAGES
- Commissioners can attach an optional JPG, PNG, WebP, or GIF profile image (up to 30 MB) to an athlete in Add Athlete or Edit Rider. The browser optimizes it up to 2560px for 4K profile backgrounds and stores it as a bounded base64 `profileImage` data URL (up to 1 MB decoded) on the athlete record and matching roster copies inside the GitHub-backed season save. No separate image store is used.
- Normal state and season responses never include stored profile image data URLs and page load never parses them. Each available image is represented only by a small `profileImageAvailable` marker; the exact data URL is fetched from `/api/state/profile-image` only when that rider's profile popup is opened (or their saved photo is needed in Edit Rider), and valid responses are cached per rider in memory. Riders without an image trigger no extra request, invalid/missing images fall back to the exact original appearance, and stale responses cannot replace another rider's popup.
- Full backups/exports explicitly request complete images. When saving an unrelated edit to a stripped athlete record, the server rehydrates the existing stored image; explicit removal clears it. Athlete collections containing images remain memory-only in the browser so they do not exhaust the localStorage quota.

SECURITY
- Historical season state and season editing APIs require a commissioner session. Public athlete-history responses contain only selected athlete details and scored results; team passwords, ownership credentials, trades and draft data are not exposed.
- Keep the LeagueSave repository private. GitHub repository permissions are separate from the website commissioner login.
- Set a strong COMMISSIONER_PASSWORD and COMMISSIONER_SESSION_SECRET in Render environment variables; do not commit either value.

COMMISSIONER DASHBOARD NAVIGATION
- The Commissioner page is organized into Athletes, Scoring, Draft, Schedule, Historical Results, and Data & Backup tabs. A commissioner-only season dropdown selects the current or an archived season to edit or score; it offers seasons from 2010 onward.
- Historical Results shows rider totals, unique event-round counts, and average points per round grouped by rider, series, and class. Every non-current season is an archived season and uses the same commissioner editing/scoring workflow; full archived workspaces are commissioner-only, while public rider profiles expose sanitized scored results from all archived seasons.
- Archive Current Season marks the active year as archived and starts the next year with the rider directory and team identities but no rosters, scores, trades, draft, or schedule.
- Riders and schedules can be copied between season files; copied rider numbers and race teams are season-specific, and copied schedule dates move to the destination year.
- Each year has its own GitHub JSON file at league-data/seasons/YYYY.json.gz (gzip-compressed JSON); league-data/season-index.json tracks the active year and archive status.
- Athletes contains Add Athlete, Edit Rider, and All Athletes.
- Scoring contains Score Race Results, Previously Scored Events, and Scoring History.
- Draft contains Draft Management.
- Schedule contains Add Schedule Event, Edit Scheduled Event controls, and Scheduled Events.

SCHEDULE EVENT TYPES
- SMX secondary event types: Supercross, Motocross, and SMX. When Supercross is selected, choose East, West, or East/West in the additional Supercross Division field. The schedule displays Supercross East, Supercross West, or Supercross East/West.
- Triple Crown Series event types: Stage 1, Stage 2, and Stage 3.
- MXGP, MotoGP, and F1 each support Grand Prix as a secondary event type.
- F1 also supports Sprint as a secondary event type.

SCORING FORMATS
- Supercross: selectable 20-, 22-, or 24-rider tables. The 20-rider table remains unchanged: 1st 25, 2nd 22, 3rd 20, 4th 18, 5th 16, then decrease by one point per place through 20th (1 point). The 22-rider table is 25, 22, 20, 18, 17, then decreases by one through 22nd (0). The 24-rider table uses the 22-rider points and awards 0 finish points for 23rd and 24th. Bonuses: Fastest Qualifier (+2), Heat Winner (+3), Fastest Lap (+1).
- Motocross (SMX event type) and Triple Crown Series: separate Moto 1 and Moto 2 tabs, each with 40 rider slots. Places 1–20 use the 20-place Supercross points table; places 21–40 receive 0 finish points but remain selectable for bonuses. Moto 1 bonuses: Fastest Qualifier (+2), Fastest Lap (+1). Moto 2 bonus: Fastest Lap (+1). Triple Crown Series does not apply a Stage 1/2/3 multiplier.
- MXGP: Qualifying Race, Moto 1, and Moto 2 tabs. Qualifying Race awards 10–1 points for 1st–10th and 0 points for 11th–40th, with no bonuses. Both Moto tabs use MXGP moto points and Fastest Lap (+1) only; MXGP Moto 1 does not award Fastest Qualifier.
- SMX event type: selectable 20-, 22-, or 24-rider overall tables using the corresponding Supercross points table. The 24-rider table extends the 22-rider table with two additional zero-point positions. Round 1 uses normal points, Round 2 doubles the total score, and Round 3 triples the total score. The multiplier applies to placement points and selected bonuses. Bonuses: Fastest Qualifier (+2), Moto 1 Fastest Lap (+1), Moto 2 Fastest Lap (+1), Moto 1 Winner (+3), Moto 2 Winner (+3). Moto wins are bonuses only, not separate scoring tabs.
- F1 Grand Prix: one 22-rider Grand Prix table using the standard 22-place points table. Bonuses: Fastest Qualifier (+3), Fastest Lap (+1).
- F1 Sprint event: two scoring tabs, Grand Prix and Sprint. Grand Prix uses the standard F1 Grand Prix table. Sprint awards 8 points for 1st, then decreases by one point through 8th (1 point); 9th–22nd receive 0. Both tabs use Fastest Qualifier (+3) and Fastest Lap (+1).
- MotoGP: always has two scoring tabs, Grand Prix and Sprint. Grand Prix uses the standard 22-place points table. Sprint awards 12 points for 1st, 9 for 2nd, 7 for 3rd, then decreases by one point per place through 9th (1 point); 10th–22nd receive 0. Both tabs use Fastest Qualifier (+3) and Fastest Lap (+1).
- The scoring form derives event type from the selected schedule event. MotoGP always displays both tabs; F1 displays separate tabs only for scheduled Sprint events.

GITHUB-ONLY SAVING
- See GITHUB-BACKUP-SETUP.txt for token permissions, the one-time migration from the former Render-disk version, and local JSON download/restore instructions.


NAVIGATION AND TIME DISPLAY UPDATE
----------------------------------
The navigation is consolidated into Teams, Athletes, and Teams & Manufacturers. Team claiming and roster management are available on the Teams page. Athlete filters include all/available, series, and ownership. Race-team and manufacturer directories share dropdown filters. Data & Backup is embedded as a commissioner-only tab. Legacy page URLs redirect to their consolidated destinations.

All date/time interpretation and display in the website uses the America/Vancouver timezone. Draft planned starts entered in the commissioner datetime-local field are interpreted as Vancouver local time.
OFFICIAL RACE RESULTS IMPORT
----------------------------
The Commissioner > Scoring tab supports a preview-first official race-results importer. Paste an official result-table URL or upload an official CSV export. It matches rider names/numbers to the selected series and division, then loads matched finishing positions into the existing scoring grid for review. It never posts scores automatically. CSV files need Position and Rider (or Driver) columns; Number, Team, and Best Lap are optional.

URL fetching is handled by the Node server, so run the site with `npm start` rather than VS Code Live Server. The importer allowlists official domains per series and will refuse unrelated URLs. Some official sites require a sign-in or render their result tables dynamically; for those, download an official CSV export and upload it. The official MotoGP Fast Lap Rider PDF linked from the selected RAC / SPR session is a supported special case and is parsed server-side using `pdfjs-dist`; arbitrary PDF and Excel imports are not supported. See RESULTS-IMPORT-SETUP.txt for the source-domain list and details.


MXGP importer request correction (November 16, 2026)
- The final `reslists.aspx` request now retains hidden non-framework view parameters from the dropdown form when present, including `view=classification`. The previous final-URL builder cleared the whole query string and dropped this state after the dropdown selections; the corrected builder no longer strips it.
- Mismatch errors now include the exact selected dropdown labels and option values (Championship, Class, Round, Session) alongside the final source URL. This is intended to identify the actual portal option-value mapping if the live source still returns a different classification.


Historical season files
-----------------------
The commissioner dashboard provides seasons from 2010 through the active year. Every year before the active year is automatically an archived season and uses the same editable/scorable historical-season workflow; there is no separate non-archived historical workspace state. Each year has its own GitHub file under league-data/seasons/YYYY.json.gz (gzip-compressed JSON); league-data/season-index.json records the active year and archived status. The active year defaults to 2027 and can be changed with KF_ACTIVE_SEASON before the index is initialized.

Only the active season is served to public team, draft, schedule and current standings endpoints. Accessing any archived season's full workspace requires a commissioner session cookie. The public athlete profile API returns a sanitized subset of rider results from the active season and every archived season, plus per-series/class average points; it does not return historical team passwords, owner details, trades or draft information. Keep the LeagueSave repository private because it contains the underlying season save files.

Archive Current Season saves the year snapshot, carries forward independent copies of the rider directory and team identities, and creates the next year without rosters, scores, trades, draft state or schedule. Copy Between Seasons can copy rider records or schedule events to the selected year. Local JSON backup download and restore apply to the currently selected year.


COMMISSIONER TABLE FILTERS
--------------------------
Commissioner > Athletes includes live search by athlete name, number, race team, manufacturer, country/region, series affiliation and owner, plus series and fantasy-owner dropdowns. Series filtering includes secondary-series affiliations. Commissioner > Schedule includes live search, series, event-type and year filters. The scheduled-event edit dropdown follows the same active filters. Clear Filters resets each section. These are view-only controls and do not alter or save league data.


COMMISSIONER PERFORMANCE OPTIMIZATION (December 9, 2026)
--------------------------------------------------------
- The large scoring ledger is no longer downloaded when the Commissioner Dashboard first opens. The Athletes, Draft, Schedule and Data & Backup sections can be used without transferring the multi-megabyte scoring file.
- The Scoring and Historical Results sections load the full ledger only when opened. The same in-memory copy is reused when switching between those sections, and cached derived views are rebuilt only when the underlying score array changes.
- Commissioner athlete, scoring history, scored-event and historical-results tables render at most 100 rows at a time, with Previous / Next controls. Filtering remains available across the complete matching dataset.
- Historical average grouping uses a single athlete index and a one-pass scoring-record aggregation; it no longer searches the entire athlete directory or sorts every rider's individual history group for each result.
- Background refreshes render only the active Commissioner section instead of rebuilding hidden tables. Historical table pagination no longer reloads season metadata.
- Season switches and the post-archive new-season state request compact state without downloading the new season's score ledger. Archive confirmation explicitly loads the prior season ledger first so its rider-result and round counts remain accurate.
- No scoring records, historical results, bonuses, athlete data or season files are deleted or rewritten by these display/loading optimizations.

RESULTS ARCHIVE ATHLETE LINKS
-----------------------------
All "View Rider Stats" / athlete profile links across the main website, including the Draft screen, use one shared URL helper. The Node server exposes the configured Render value to the browser through /runtime-config.js before app.js loads.

Set this environment variable on the main website's Render service:

  KF_RESULTS_ARCHIVE_URL=https://your-existing-results-archive.onrender.com/

No Results Archive deployment or archive code change is needed when changing this URL. After changing the Render variable, redeploy/restart the main website. Confirm /healthz includes resultsArchiveConfigured: true.
