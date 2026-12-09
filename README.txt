KAISER FAMILY FANTASY SMX — MAIN USER WEBSITE

This package contains the public-facing fantasy league website. Its application source code is deployed from its own GitHub code repository, separate from the Commissioner website's code repository. The existing private `tkaiser930-droid/LeagueSave` repository remains the single shared data store.

PUBLIC USER FEATURES RETAINED
- Home and league standings.
- Teams, team claiming, team sign-in, roster management, add/drop, trades, and trade notifications.
- Athlete directory, athlete profiles, race-result history, series/class affiliations, and number-plate styling.
- Teams & Manufacturers directories.
- Draft participation, team picks, draft rooms, and projected draft picks.
- Schedule and event information.
- All public data reads and user-side changes, including team management, roster moves, trades, and team draft picks.

LEAGUE STRUCTURE RETAINED
- SMX draft room: 250 (3), 450 (3). Triple Crown Series: CAN 250 (2), CAN 450 (2). MXGP: MXGP (3), MX2 (3). MotoGP: MotoGP (3). F1: F1 (3). Total: 22 primary-series roster spots per team.
- MXON primary rider classes: MXON MXGP, MXON MX2, and MXON Open. MXON results and scoring history remain available where the existing public API exposes them.
- Only each rider's primary series counts toward team roster limits and class quotas; secondary affiliations remain available for series filtering and class-specific race numbers.
- Existing scoring rules, event formats, number plates, race-team/manufacturer branding, athlete history, and Vancouver timezone behavior are retained.

TWO WEBSITE CODE REPOSITORIES — ONE SHARED DATA REPOSITORY
- Store this public main-site code in its own GitHub code repository. Store the Commissioner application code in a separate GitHub code repository.
- The Commissioner service hosts the Node.js API and Commissioner Dashboard. It reads and writes the existing private data repository `tkaiser930-droid/LeagueSave`.
- The main service does not store league data or access GitHub directly. It forwards all `/api/*` requests to the Commissioner service.
- Do NOT create `LeagueSave-Commissioner`, and do NOT migrate or duplicate any data. Existing season JSON files remain in `LeagueSave/league-data/`.
- Public user actions and Commissioner actions reach the same backend and same current data, so team rosters, scores, trades, draft picks, athlete records, schedules, and history stay synchronized.

RENDER DEPLOYMENT — MAIN WEBSITE
1. Push the contents of this package to the main website's own GitHub code repository.
2. Deploy that code repository as a Node.js Render Web Service (Node 22+).
3. Build command: `npm install`.
4. Start command: `npm start`.
5. Health check: `/healthz`.
6. Set `KF_COMMISSIONER_SITE_URL` to the separate Commissioner Render service URL. The main site's Commissioner Portal link and API gateway use this value.
7. Do not set `GITHUB_TOKEN` or `GITHUB_REPOSITORY` on the main public service.

COMMISSIONER SERVICE CONFIGURATION
- Push the separate Commissioner package to its own GitHub code repository and deploy it as a separate Render service.
- On the Commissioner service, set `GITHUB_REPOSITORY=tkaiser930-droid/LeagueSave` and `GITHUB_TOKEN` to an existing fine-grained token with Contents: Read and write and Metadata: Read permissions on that existing private data repository.
- Set `KF_MAIN_SITE_URL` on the Commissioner service to the deployed main-site URL.
- Keep Commissioner password and session secrets only on the Commissioner service.

SHARED DATA AND SECURITY
- The Commissioner service is the only live league-data API and persistence authority. Its GitHub token stays on the server and never appears in browser JavaScript or the public main-site service.
- The main service proxies API requests to the Commissioner backend, preserving request methods, query strings, request bodies, and response cookies.
- Both websites use the existing `LeagueSave` repository and the same `league-data/seasons/YYYY.json` and `league-data/season-index.json` paths.
- No Render persistent disk, second league-data repository, or data migration is required.
- Keep `LeagueSave` private because it contains team information, owner credentials, trades, draft state, and historical season files.

For complete two-service deployment instructions, see `SPLIT-DEPLOYMENT.txt` in this package and the corresponding file in the Commissioner package.
