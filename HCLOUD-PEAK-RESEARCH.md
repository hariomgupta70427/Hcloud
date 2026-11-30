# HCloud Peak — Design Research: Drive / Dropbox / MEGA / iCloud / OneDrive / Box (2025–2026)

**Date:** 27 November 2026
**Track:** Design research (read-only; no code edited, no `.env` read, no git mutation, no spend)
**Method:** Public-web search + page-text fetch only. No live-browser visit, no signed-in session,
no account. Findings are evidence from vendor docs and reputable reporting, not live verified
clicks — Phase owners must still verify each adopted item against the live product at build time.

## Status change — read this first (27 Nov 2026, Hariom's urgent update)

The frozen design system (`hcloud-rebuild/03-DESIGN-SYSTEM.md`), `10-UI-REDESIGN-PROMPT.md`
Phases 2–8, `AGENTS.md` rules and the audit pack are now **ADVISORY reference, not law**.
This file uses them where they help and breaks them where a better solution exists, saying plainly
what is broken and why, with evidence. Hard lines unchanged: free only, no server of Hariom's,
no paid dependency, no `.env`, no git mutation, no live-browser claims.

**Verdicts used below (four-way):**

| Verdict | Meaning |
|---|---|
| **ALREADY IN SPEC** | The frozen spec / redesign prompt already requires this. No new work, just confirmation. |
| **EVIDENCE-BACKED ADDITION** | Concrete, does not violate the frozen spec. Quotes the spec clause it respects. Adopt freely. |
| **CONFLICTS WITH SPEC** | Contradicts the frozen spec. Do **not** adopt silently — recorded here as a dated amendment proposal with rationale; a Phase owner must approve it explicitly. |
| **RECOMMENDED DEVIATION** | **Better than the spec, with reason + evidence.** Breaks the frozen spec deliberately because the researched best-in-class solution is better for HCloud. Adopting it means amending the spec — do it openly, with this section as the justification. |

**Headline conclusion up front:** most of the frozen spec survives contact with 2025–2026 reality
— contained gradient, flat indigo progress, Lucide-only, system fonts, 56 px rows, 244 px sidebar,
cards-not-tables on mobile, two-level upload progress, Dropbox one-line share row. The evidence
says those choices are what real cloud platforms actually do (every one of the six uses a single
flat accent: Drive blue, Dropbox blue, OneDrive blue, Box blue, iCloud blue, MEGA red). The
spec's bans are therefore **vindicated, not overturned**, on gradient/glass/card-soup.
The genuine deviations are narrower and cheaper than expected: (1) a **density toggle** the spec
explicitly deferred, (2) **250 ms for drop/FLIP + preview morph** instead of the hard 200 ms
ceiling, (3) **default-expiry share links** instead of optional expiry, (4) a **Box-style Recents
carousel + MEGA-style transfer-manager sorting/prioritisation**, and (5) **illustrated (not 3D)
empty states**. Details in section 8 and the Top 10 in section 9.

**Context read first:** `hcloud-rebuild/03-DESIGN-SYSTEM.md` (tokens dark `#0B0D10` / light
`#F7F8F9`; gradient ONLY on logo tile / Upload button / FAB; Lucide only; system fonts; motion
150–200 ms ease-out; 14 banned anti-patterns), `hcloud-rebuild/10-UI-REDESIGN-PROMPT.md`
(Phases 2–8: shell, list/grid, upload queue, preview, search/CmdK, trash/toasts, responsive
390 px), `hcloud-live/docs/DESIGN.md`, `hcloud-live/HANDOFF.md` + `STATE.md` (Phase 1 + visible
shell pass done; `FilesPage.tsx` about 2,937 lines; authenticated drive never verified live).

---

## 1. Google Drive (web + Android) — 2025

### 1.1 Shell / sidebar / +New

- **Sidebar order (web):** `+ New` (full-width, top-left) → Home, My Drive, Computers,
  Shared with me, Shared drives, Recent, Starred, Trash → storage indicator at the bottom.
  Sources: UMA Technology Drive UI update; Google Drive help.
  **ALREADY IN SPEC** — prompt section 3 prescribes exactly this order ("This is Drive's order; do not
  reorder it") and the 244 px sidebar. Keep.
- **`+ New` menu:** New folder / File upload / Folder upload (+ Docs/Sheets/Slides on Google's
  own product; irrelevant to HCloud). **ALREADY IN SPEC** — prompt section 3: "+ New button (full width,
  40 px tall — opens: New folder / File upload / Folder upload)".
- **Sidebar width:** Drive's web sidebar is about 256–272 px in practice; the frozen 244 px is
  within tolerance and already shipped (Phase 1 / shell pass). **ALREADY IN SPEC** — do not
  churn the width for a few pixels; the collapsible 72 px icon rail is the more valuable part.
  **EVIDENCE-BACKED ADDITION** — collapse control: Drive tablet redesign puts a collapse/expand
  button at the top of the left nav rail (Android Police, Drive tablet redesign). Spec already
  has the rail; add an explicit collapse affordance. Respects spec section 5 "244 px sidebar /
  collapsible to a 72 px icon rail".

### 1.2 Topbar + search

- **Search placement:** Centred pill, max-width about 720 px, "Search in Drive" hint; `/` / CmdK
  style hint. **ALREADY IN SPEC** — prompt section 3 top bar.
- **Material 3 Expressive (Aug 2025, Android, v2.25.310.0):** thicker search app bar, hamburger
  and profile moved *outside* the field, whole list/grid in one large slightly-darker rounded
  container, short bottom bar. Source: 9to5Google, 27 Aug 2025; NewsBytes, 17 Aug 2025.
  **CONFLICTS WITH SPEC** (do not adopt silently) — the M3E "each list item in its own container"
  variant: putting every row in its own rounded container is **card soup**, banned anti-pattern
  #3 in `03-DESIGN-SYSTEM.md` section 7, and 9to5Google's own reviewer calls it "a bit busy".
  **Amendment proposal D-2026-11-27-A (rejected):** do NOT adopt per-item containers. Keep one
  continuous list in one container (the M3E variant Drive itself ships as the default).
  The thicker search bar + short bottom bar are fine and already compatible.
- **Search behaviour:** searches names **and** file content; filters Type / Owner / Date /
  Location. **ALREADY IN SPEC** — prompt sections 3/4.10. **EVIDENCE-BACKED ADDITION** — Drive's
  search results surface "files you're likely to need" (MacMyths refresh guide): rank recent +
  exact-name matches above stale content matches. Respects spec section 6 "Search is the primary
  retrieval route". Cheap ranking tweak, Phase 6.
- **Density:** Settings → General → Density: **Comfortable / Cozy / Compact** (Compact shrinks
  row spacing so more files fit; most visible in list view). Keyboard: Alt+T then Q cycles
  density. Sources: SolveYourTech; Google Drive keyboard-shortcuts help.
  **RECOMMENDED DEVIATION — D-2026-11-27-B.** The prompt section 3 says "Do not build a density toggle
  in this pass — the row height is fixed at 56 px." That is the wrong call. Drive — the product
  the whole rebuild is measured against — ships three densities, and Compact is the single
  cheapest way to make a long folder feel professional on a small laptop. **Recommendation:**
  ship **two** densities in Phase 3, not three: Comfortable (56 px, the frozen default) and
  Compact (44 px, Dropbox's row height — see section 2.3). One toggle in the sort/view menu, persisted
  per browser like the view toggle. No third "Cozy" step, no text-size change (Drive: density
  "doesn't change the size of your text or remove any information"). Cost is one row-height
  variable; risk is near zero because 44 px still clears the 44 px touch minimum only on
  desktop pointer — on touch, rows stay 56 px regardless of density (see section 7 mobile rule).
  Evidence: Drive density help + SolveYourTech (Compact "adds several extra rows"); Dropbox
  44 px rows (Doc-Hub UI research, section 2.3).

### 1.3 List vs grid

- **List columns:** Name (icon/thumbnail + name) | Owner | Last modified | File size.
  **ALREADY IN SPEC** — prompt section 3 list columns (checkbox | Name | Owner | Last modified |
  Size | Type). HCloud's Type column is a justified addition (Drive infers type from icon).
- **Row height:** about 48–56 px (Doc-Hub 2026 UI research: "Google Drive 48–56 px").
  **ALREADY IN SPEC** — 56 px frozen.
- **Grid view:** folders-then-files sections in grid; cards about 180–220 px, thumbnail on top (16:10).
  **ALREADY IN SPEC** — prompt section 3.
- **View toggle (M3E, rolling out 2025):** connected button group (list/grid) top-right of the
  file area. Source: 9to5Google M3E.
  **EVIDENCE-BACKED ADDITION** — use a *connected* (segmented) list/grid toggle rather than two
  separate icon buttons: one control, one selected state, less chrome. Respects spec section 2
  (single radius lever, flat indigo selected state) and prompt section 3 ("view toggle (grid/list)").
  Phase 3, trivial.

### 1.4 Preview — the December 2025 modern viewer (highest-value Drive finding)

- **Modern viewer (Google Workspace Updates, 5 Dec 2025; rollout Rapid Release now, Scheduled
  Release from 11 Dec 2025; all Workspace + personal accounts):** "significant improvements to
  the viewing experience of third party file formats, such as PDFs, videos, images, and audio
  files" — (a) **new left rail for PDFs with table of contents (where applicable) + page
  thumbnails**, (b) new file menu, (c) new toolbar and app bar, (d) **search by transcript for
  video**. Source (fetched verbatim): workspaceupdates.googleblog.com, "A more modern interface
  for viewing PDFs, videos, images, and audio files in Google Drive on the web", 5 Dec 2025.
  **ALREADY IN SPEC (partly)** — `03-DESIGN-SYSTEM.md` section 6 already lists "Drive 2025: PDF
  table-of-contents + thumbnails + transcript search; video player with transcript" as "what to
  steal", and prompt section 4.8 requires native PDF/video/audio preview.
  **EVIDENCE-BACKED ADDITION (the concrete part the spec leaves vague):** implement the PDF
  left rail as **TOC first, thumbnails second** (TOC when the PDF has one, else thumbnails
  only), not thumbnails-only. And add **transcript search only if a transcript exists** —
  HCloud has no transcription pipeline, so this is a Phase 5 *hook*, not a Phase 5 build: the
  video player gets a transcript-search entry point that is hidden when no transcript is
  available, rather than a dead control. Respects spec section 4.8 ("never a dead preview" / no dead
  controls) and the honest-copy rule in `docs/DESIGN.md` section 9. Do NOT copy Drive's "Audio
  overviews" (AI-generated spoken summaries, Android Central) — that needs a paid AI pipeline
  and violates the free-only line.
- **Details pane:** collapsible details pane alongside the file list — metadata, activity
  history, version info — without opening the file. Source: UMA Technology.
  **ALREADY IN SPEC** — prompt section 3 (right details pane 320–360 px, `I` key) and section 4.8.

### 1.5 Upload queue + progress

- **Web upload panel:** small panel bottom-right: "Uploading N items", rough time left, one row
  per file with a spinner; **Cancel** link for all; hover a row → spinner becomes an X to cancel
  that one file; closing the panel mid-upload prompts "Cancel upload?" (Continue upload /
  Cancel upload). **No Pause button on the web** — pause exists only in Drive for desktop
  (Settings → Pause syncing). Sources: TechnologyDots (tested 28 Oct 2026, 2 video files,
  "Uploading 2 items / 9 min left"); Live2Tech.
  **ALREADY IN SPEC (and HCloud exceeds Drive here — keep exceeding it):** prompt section 4.6
  requires per-file pause / retry / cancel + smoothed ETA + two-level progress (per-file % +
  MB/s + ETA, grand total in a draggable bottom-right widget, MEGA pattern). Drive web cannot
  pause; HCloud's spec is *better* than Drive on this axis. Do not regress to Drive's
  cancel-only behaviour to "match Drive". The honest-100% rule ("do NOT show 100% until the
  server confirms") is HCloud-specific and must stay.
  **EVIDENCE-BACKED ADDITION** — Drive's confirm-on-close behaviour: if the user closes /
  navigates away while uploads run, confirm ("Cancel upload?") instead of silently killing or
  silently continuing. Respects prompt section 4.11 (real confirm dialogs, never `window.confirm`).
  Phase 4, one dialog.
- **Drag & drop:** drag files onto the page → blue highlight, upload begins; progress bottom-right.
  **ALREADY IN SPEC** — prompt section 4.7.

### 1.6 Share sheet

- **Permissions:** Viewer / Commenter / Editor (+ Owner); "General access" Restricted vs
  Anyone with the link; up to 600 individual emails per file; prevent download/copy/print
  toggle. Source: Google Drive support, "Share and manage access".
  **ALREADY IN SPEC (adapted)** — prompt section 4.9 (Dropbox one-line row + expiry + password +
  revoke). HCloud has no Commenter role (no commenting surface) — Viewer / Editor-equivalent
  is the honest mapping; do not invent a Commenter permission with nothing behind it.
- **Expiry:** per-person "Add expiration", date within 1 year — **Workspace (paid) only**;
  free personal accounts do NOT get it; Drive links otherwise never expire.
  Source: Google support; LinkInSeconds (checked 5 Oct 2026).
  **RECOMMENDED DEVIATION — D-2026-11-27-C (share expiry).** Drive gates expiry behind paid
  Workspace; HCloud can beat Drive for free because expiry is a *local* decision (the link
  stops resolving after a date — no paid service needed). **Recommendation:** make expiry the
  **default, not an option** — new links default to 30 days, changeable to 7 / 30 / 90 days /
  no expiry (explicit opt-in, with the "no expiry" choice labelled as such). This directly
  serves frozen decision D8 ("No permanent public links") better than the spec's optional
  expiry does, and it is the single biggest trust win in the share sheet. Evidence: Drive's
  own expiry UX (per-person, max 1 year); MEGA/Box both treat expiry as a headline security
  control (sections 3.6, 6.6); HCloud's honest-limit copy ("a link works while the sender's device
  is online") pairs naturally with "and until [date]". Phase 5/6 with the share rebuild.
  This breaks prompt section 4.9's "plus expiry" (optional) framing — deliberately, and for the
  better. Record as amendment, not silent change.

### 1.7 Empty states

- Drive's empty states are illustrated + one-line + one action: e.g. Starred — illustration of
  a person holding a star, "No starred files", "Add stars to things that you want to easily
  find." (Facebook/Instagram screenshots, Oct 2026; 9to5Google.) **EVIDENCE-BACKED ADDITION**
  — the *pattern* (illustration + plain sentence + one action) is already the spec's four
  empty states (prompt section 4.12); the addition is the **copy formula**: never a bare "Empty"
  heading — always "[What is missing] + [how to fix it in one clause]". Respects spec section 8
  (plain-language error text). See also section 7.3 on illustration vs Spline.

### 1.8 Mobile (Android / iOS)

- **Bottom nav (stable since 2019, still current in 2026 screenshots):** Home | Starred |
  Shared | Files. Home is a suggestions feed ("files most important to you" — last opened,
  frequently shared, time of day). Source: Google Workspace Updates blog, 12 Mar 2019;
  2026 screenshots (Facebook, Jul 2026: "1 upload complete" + Home/Starred/Shared/Files).
  **ALREADY IN SPEC** — prompt section 5 phone table prescribes exactly Home / Starred / Shared /
  Files (max 4–5 items). Note: current HCloud mobile nav is Files / Trash / Sync
  (`docs/DESIGN.md` section 8) — that is the gap Phase 8 closes; Trash moves to the drawer / Files
  overflow, Sync becomes the top-bar pill (prompt section 3, single sync pill).
- **FAB (M3E, Aug 2025):** FAB *menu* replaces the bottom sheet: Folder, Upload, Scan, Docs,
  Sheets, Slides — up to 7 items. 9to5Google's verdict: "a really tall interface compared to
  the old 3×2 grid" and "pushing things at effectively seven items".
  **CONFLICTS WITH SPEC (partial — adopt the FAB, reject the 7-item menu).** Prompt section 5 allows
  one 56 px FAB bottom-right. A 7-item FAB menu violates the spec's own restraint and M3E's
  own guideline ("show 2–6 related actions floating on screen"). **Amendment proposal
  D-2026-11-27-D:** FAB opens a **bottom sheet with at most 4 actions** (New folder, Upload
  files, Upload folder, Scan — Scan only if/when a scan surface exists; otherwise 3). The
  M3E FAB-menu *idea* is right; its 7-item execution is the warning, not the model.
- **Upload confirmation:** mobile upload completion shows a notification-style "1 upload
  complete" with checkmark + dismiss. **EVIDENCE-BACKED ADDITION** — Sonner toast already
  covers this (prompt section 4.11); add the checkmark + explicit dismiss affordance. Phase 7.

---

## 2. Dropbox (web + mobile)

### 2.1 Shell / sidebar / +New

- **Two sidebars (web):** far-left icon nav (Home / Folders + avatar at bottom) + second nav
  bar (Photos, Shared, Deleted files, Signatures, File requests, …). Top bar: search left,
  account/settings right. Main area: action buttons (Upload / Create / Create Folder /
  Transfer a copy / Share) above the file list. Source: Experte Dropbox review (2026);
  Dropbox Help, "How to use the Dropbox website".
  **CONFLICTS WITH SPEC (do not adopt).** Two sidebars is Dropbox-specific chrome for a
  sprawling product (Paper, Sign, Transfer, …). HCloud is a single-purpose drive; a second
  sidebar would be card-soup-by-another-name and contradicts the frozen "quiet precision"
  principle (`docs/DESIGN.md` section 1) and prompt section 3 (one 244 px sidebar). **Amendment proposal
  D-2026-11-27-E (rejected):** keep one sidebar. What *is* adoptable is the collapsible
  sidebar control (half-filled square icon, bottom-left; Dropbox Help) — already covered by
  section 1.1's collapse affordance.
- **Sidebar order (web):** Home → All files → Photos → Shared (Recent / Folders / Files /
  Links tabs) → File requests → Deleted files → Starred. **ALREADY IN SPEC in spirit** —
  HCloud's order (Home, My Files, Recent, Starred, Shared with me, Trash) is Drive's, which
  the prompt explicitly chose over Dropbox's. Do not reorder to Dropbox's.
- **+New / Upload placement:** top action bar, not sidebar: **Upload** (highlighted/black),
  Create, Create Folder, Transfer a copy, Share. The Create menu lists Folder, Document,
  Presentation, Spreadsheet, Web shortcut, Upload, Transfer a copy, Send file request, Import
  from Google Drive / OneDrive, Edit, Sign (screenshot, Oct 2026).
  **ALREADY IN SPEC** — prompt section 3 already moved HCloud's Upload CTA to the page header
  (shell pass, HANDOFF 27 Nov 2026). Dropbox confirms the pattern: primary action lives with
  the content, not buried in the nav. **EVIDENCE-BACKED ADDITION** — the *verb* split: Dropbox
  separates **Upload** (bring files in) from **Create** (make something new). HCloud's `+ New`
  conflates both; keep the single `+ New` (simpler, Drive's pattern) but inside it keep the
  two groups visually separated (Upload files / Upload folder ——— New folder). Respects prompt
  section 3's menu contents. Phase 2, zero cost.

### 2.2 Topbar + search

- **Search:** top bar, "Search or ask a question". **Searches titles only, NOT document
  contents** (Experte: "Unlike Google Drive, it only searches titles, not document contents").
  **ALREADY IN SPEC — and HCloud is better:** prompt section 3 requires search of "names AND file
  content". Do not copy Dropbox's limitation; the spec's requirement stands. (Whether
  content search is feasible over Telegram-backed files is a backend question for Phase 6,
  not a UI question — the UI must not promise content search it cannot do; if content search
  cannot ship, the placeholder copy must say "Search files" not "Search names and content".)
- **Search filters:** Type / Owner / Date / Location dropdown in results.
  **ALREADY IN SPEC** — prompt section 4.10 (Type, Owner, Date, Location).

### 2.3 List vs grid

- **Row height about 44 px** (Doc-Hub 2026 UI research: "Dropbox ~44 px rows to fit avatar +
  thumbnail; hover reveals inline share/… icons"). **CONFLICTS WITH SPEC as a default** —
  frozen row is 56 px. But see **RECOMMENDED DEVIATION D-2026-11-27-B**: 44 px is exactly the
  right *Compact* density, not the default. Adopt as the Compact value, not the base.
- **Grid view:** folder cards show a **2×2 mini-collage of contents** (Dropbox pattern).
  **ALREADY IN SPEC** — prompt section 3 ("folders show a folder glyph with a 2×2 mini-collage of
  contents (Dropbox pattern)") and section 4.2. **Caveat from evidence:** the collage needs real
  thumbnails; HCloud's current grid reuses the same rows (no duplicated DOM — `docs/DESIGN.md`
  section 8). If a folder has no image children, fall back to the folder glyph — never a collage of
  generic icons (that reads as fake content, banned "fake substance").
- **Filter chips above the list:** Recents / Starred chips + Sort by Name (screenshot, Nov 2026).
  **EVIDENCE-BACKED ADDITION** — chips for Recents / Starred as a *view* switch inside All
  files, in addition to the sidebar nav. Respects prompt section 3 (filter chips Type / People /
  Modified). Phase 3, cheap.

### 2.4 Preview / details pane — the best preview model of the six

- **Quick view vs full screen (Dropbox Help, fetched verbatim):** "You can preview files and
  folders in either full screen or quick view on dropbox.com: **Full screen:** … entire browser
  page. **Quick view:** … right half of the browser page, with your Dropbox file list and
  navigation on the left." Preference toggles: "Files open in quick view" / "Folders open in
  quick view" (icon, upper right above the file list). Right-click → Open in → Preview
  (Dropbox). Source: help.dropbox.com/view-edit/preview
  **ALREADY IN SPEC** — prompt section 4.8 ("Also support Dropbox's Quick view: preview in the right
  half while the file list stays visible on the left"). **EVIDENCE-BACKED ADDITION** — the
  *preference*: a per-user toggle for "files open in quick view" vs full screen, persisted
  like the view toggle. Respects prompt section 4.8 and the persisted-preference pattern already in
  the product (view toggle persisted per browser). Phase 5.
- **Info pane (Details / Activity tabs):** "i" icon in preview → sidebar slides in with two
  tabs: **Details** (size, file type, owner, last modified, folder path, who has access,
  labels, custom metadata) and **Activity** (time-stamped edits, shares, comments). Version
  history under the … menu. Source: Torii (2026 walkthrough of Dropbox UI); Dropbox product
  updates Apr 2022 (redesigned details pane).
  **EVIDENCE-BACKED ADDITION** — split HCloud's details pane into **Details + Activity** tabs
  (Activity = sync/upload/share events the app already knows; no invented history). Respects
  prompt section 3 (details pane 320–360 px: "preview thumbnail, metadata (size, source, uploaded
  date, hash), share list, activity") — the spec already lists activity; the addition is only
  the two-tab structure, which keeps the pane scannable. Phase 5.
- **Preview limits (honesty reference):** PDF under 500 MB, DOC(X) under 160 MB, XLS(X)/CSV under 40 MB
  for preview; unsupported/oversized → first page/frame only or download. Source: iTechGuides
  (Dropbox preview limits).
  **EVIDENCE-BACKED ADDITION** — HCloud needs the same *stated* limits: if a file is too large
  to preview (or a type has no preview), say so in the preview surface ("Preview unavailable
  for files over X — Download to view") instead of a blank viewer. Respects `docs/DESIGN.md`
  section 9 (never lie in copy) and prompt section 4.8 ("For unsupported types show a large file-type icon
  + 'Download to view' button, never a dead preview"). Phase 5 — decide the actual limits
  from the streaming implementation, don't invent numbers.
- **Mobile preview:** tap file name to open; **swipe left/right to navigate between files
  within a folder**. Source: Dropbox Help (fetched).
  **ALREADY IN SPEC** — prompt section 5 (phone preview: "swipe left/right between files (Dropbox
  mobile pattern), bottom action bar (Share / Download / …)").

### 2.5 Upload queue

- Dropbox web has no MEGA-style transfer manager; uploads run through the top action bar /
  desktop client, with per-file rows in the client. The web's distinctive upload feature is
  **camera uploads / overnight uploads** (keep app open, dimmed, through the night) — not
  applicable to HCloud web. No deviation proposed here; MEGA (section 3.5) is the upload model.
- **Sync icons:** Dropbox's sync badges (cloud-check uploaded, clock queued, up-arrow with %
  ring uploading, warning failed) are the reference the spec already names.
  **ALREADY IN SPEC** — prompt section 3 ("Per-file badges in the list: cloud-check … Copy
  Dropbox's sync icons").

### 2.6 Share sheet — the one-line row (the single most-copied pattern in the spec)

- **One-line share row:** avatar + name/email + role dropdown (can view / can edit) + copy
  link, per person; "Create then copy link" for anyone-with-link; Settings for viewer info
  and permissions. Sources: MultCloud walkthrough of Dropbox web sharing; `03-DESIGN-SYSTEM.md`
  section 6 ("Dropbox: the one-line share row").
  **ALREADY IN SPEC** — prompt section 4.9 and design-system section 3.7. **EVIDENCE-BACKED ADDITION** —
  the *ordering inside the sheet*: people rows first (named access), link row second
  ("Create then copy link"), settings third. Dropbox's order teaches that named sharing is
  the primary action and link-sharing the secondary one — HCloud's sheet should reflect that
  order rather than leading with the link. Respects prompt section 4.9's contents. Phase 5/6.
- **Link controls:** expiry date + password on links (paid plans in Dropbox's case; the
  *controls* are the point, not the paywall). **See RECOMMENDED DEVIATION D-2026-11-27-C**
  (section 1.6): HCloud ships expiry free and by default.
- **Revoke:** remove a person (X / Remove access) or disable the link; effect is immediate.
  **ALREADY IN SPEC** — prompt section 4.9 ("Revoke").

### 2.7 Empty states

- Dropbox's deleted-files / empty-folder states are plain text + action; no illustration
  system as distinctive as Drive's. No new finding; Drive section 1.7 governs.

### 2.8 Mobile

- **Bottom nav:** Home (badge count) | Files | Photos | Account — plus a **blue + button**
  (centre-right / floating) for Create/Upload. Upload flow: tap `+` → Upload Photos / Upload
  files / Record Audio / Create. Per-file upload rows show "Waiting to upload…" + partial
  progress bar + X to cancel. Sources: Dropbox Help (upload-mobile); Facebook screenshots
  May–Jul 2026 (Home with 9/15 notification badges; blue + button; "Waiting to upload…").
  **ALREADY IN SPEC in structure** — prompt section 5 (bottom nav max 4–5, FAB 56 px bottom-right
  16 px above bottom nav). **EVIDENCE-BACKED ADDITIONS** — (a) the **notification badge on
  Home** (count of what needs attention — for HCloud: failed uploads / sync problems, not a
  fake social count; only show a badge when a real count exists, per `docs/DESIGN.md` section 3
  "Data is the hero"); (b) the **per-file "Waiting to upload…" state** in the queue — a
  named queued state distinct from uploading, which the spec's queue needs (prompt section 4.6
  lists pause/retry/cancel but the queued state deserves its own label). Both respect the
  frozen spec. Phase 4 / Phase 8.
- **Selection on mobile:** long-press starts multi-select; top app bar transforms into
  selection mode (count + actions + ✕). **ALREADY IN SPEC** — prompt section 5 phone row.

---

## 3. MEGA (web + Android)

### 3.1 Shell / sidebar / +New

- **Sidebar order (web, from 2026 screenshots + Help):** Cloud drive → Media → Shared items →
  Device centre → Object storage → Recents → Favourites → Rubbish bin; storage usage at the
  bottom ("0 B of 20 GB used" on free). Source: Facebook screenshot, 1 Nov 2026 (MEGA Drive
  dark theme, Transfers widget open).
  **ALREADY IN SPEC in spirit** — HCloud's Drive-order sidebar is the right choice; MEGA's
  order (Media/Shared/Device centre high) reflects MEGA's chat + device-sync sprawl, not a
  drive's. Do not copy the order. **EVIDENCE-BACKED ADDITION** — MEGA puts **storage usage in
  the sidebar bottom** with a real quota ("X of 20 GB") — HCloud's spec already does this
  with honest "X stored" (no fake total); the addition is only to show the number in the
  sidebar even when there is no quota, which the spec already requires. No change.
- **+New / Upload placement (web):** **Create folder / Upload buttons at the TOP RIGHT** of
  Cloud drive (not sidebar, not top-left). Drag-and-drop anywhere in the browser window.
  Mobile web: `+` button bottom-right. Source: MEGA Help, "How do I add files and folders"
  (updated 3 Nov 2026, fetched via search).
  **ALREADY IN SPEC** — prompt section 3 already puts Upload top-right on desktop / FAB on mobile.
  MEGA is a second vote for the same placement. Note the divergence from Drive (top-left
  `+ New`): both are legitimate; HCloud chose Drive's — keep it, don't flip to MEGA's
  top-right on the basis of one more vote.
- **Layout preferences:** per-folder vs all-folders layout (list/grid applied to one folder
  only or across all folders); subfolder gallery view; hide recent activity; show hidden
  items (blurred); label colour on folders. Source: MEGA settings page.
  **EVIDENCE-BACKED ADDITION** — **per-folder layout memory** (list/grid remembered per
  folder, with a global default) is a genuinely better default than HCloud's single global
  view toggle: an image folder wants grid, a documents folder wants list, and the user should
  not have to re-toggle every time. Respects the persisted-preference pattern (view toggle
  persisted per browser) and prompt section 3's toggle. Phase 3, small: store view per folder id,
  fall back to global. **CONFLICTS WITH SPEC (minor, noted):** prompt section 3 implies one global
  toggle; per-folder memory extends it — record as amendment D-2026-11-27-F (approved in
  principle by this research; Phase 3 owner confirms cost).

### 3.2 Topbar + search

- MEGA web search is present but not a headline feature in any source; the product's
  distinctive search surface is the **transfer-manager search** (section 3.5). No deviation; Drive
  + Box govern search (sections 1.2, 6.2).

### 3.3 List vs grid

- **Grid:** media-first; Media tab is a chronological grid of thumbnails.
  **ALREADY IN SPEC** — grid cards with thumbnails for images/video.
- **Customisable Home (2026):** Home screen sections (Shortcuts, My account, Recents, Viewed
  links, Continue where you left off) each with a toggle + drag handle to reorder; "Choose
  default start screen" (Home / Drive / Media); Reset to default. Source: MEGA Facebook /
  Instagram, 22 Jun 2026.
  **RECOMMENDED DEVIATION — D-2026-11-27-G (customisable Home, Phase 8 polish).** The frozen
  spec has a fixed Home (list is the home view; Recents + search in sidebar). MEGA's evidence
  is that the highest-value home customisation is *tiny*: toggles + reorder + a default-start
  choice, all persisted locally, no server. **Recommendation:** in Phase 8, add a "Customise
  Home" affordance on the Home view only — toggle Recents carousel / storage summary /
  continue-where-you-left-off, drag to reorder, choose default landing view (My Files /
  Recents). This is a *polish* item, explicitly last priority, and must not delay Phases 2–7.
  It breaks the spec's fixed-home assumption — deliberately, because a drive opened 20× a day
  should open on what *this* user opens. Cost is local state only. If Phase 8 is squeezed,
  cut this first.

### 3.4 Preview — MEGA's weakness is HCloud's opportunity

- MEGA's preview is consistently the weakest of the six (design-system section 6: "MEGA's weak preview
  is its biggest weakness — preview is HCloud's first-class surface"). No new MEGA preview
  pattern to adopt. The research confirms the spec's stance: **do the opposite of MEGA** —
  invest in preview (Phase 5) rather than in transfer chrome alone.
  **ALREADY IN SPEC** — design-system section 6.

### 3.5 Upload queue / transfer manager — the best transfer model of the six

- **Transfer manager (MEGA Desktop App v4.7+, blog 22 Sep 2022, updated 2 Oct 2024; fetched
  verbatim):** new left-hand menus + categories — **"All transfers"** overview + **"Media type"**
  categories (files / documents / images / videos / music); every transfer shows status
  (uploading / in queue / completed), **transfer times (ETA per transfer)**; **sort by name,
  size, speed, status, time left**; **pause / cancel / resume individually, by category, or
  all at once** (previously only all-at-once); **drag-and-drop to re-prioritise** (or context
  menu); **search within transfers**; drop a file/folder into the manager to start; adding
  20,000 files to the queue: about 60 s → under 10 s. Source: MEGA blog, "MEGA Desktop App gets a new transfer manager".
  **ALREADY IN SPEC (core)** — prompt section 4.6 (per-file % + bytes + smoothed ETA, pause/retry/
  cancel, two-level progress, named stall reason + Resume). **EVIDENCE-BACKED ADDITIONS**
  (adopt in Phase 4) — (a) **sort the queue** (by name / size / speed / status / time left);
  (b) **pause-all / resume-all / cancel-all** in the widget header, alongside per-file
  controls; (c) **drag-to-reorder = re-prioritise** (queue order is upload order); (d) **"All
  transfers" vs per-type filter** (Uploads / Downloads / Media type) in the widget; (e)
  **search within the queue** when it exceeds about 10 items. All respect prompt section 4.6 (they extend
  the queue, they don't contradict it) and the honest-100% rule. The one MEGA behaviour to
  **not** copy: the web transfer widget is a *separate* bottom-right widget that is also
  reachable from the desktop app's bottom bar — HCloud's single draggable bottom-right widget
  (prompt section 4.6) is the right consolidation.
- **Web transfers widget (2026 screenshot):** bottom-right widget open, "250 active transfers,
  1,270 completed", per-file rows (name + overall progress "253.08 MB / 8.12 GB"), tooltip
  explaining the widget can be moved. Source: Facebook, 1 Nov 2026.
  **EVIDENCE-BACKED ADDITION** — the widget header must show **active + completed counts**
  ("3 uploading · 12 done") and **aggregate bytes** ("253 MB / 8.12 GB" style), not just a
  single progress bar. Respects prompt section 4.6's grand-total requirement. Phase 4.
- **Sync status:** bottom bar shows pending-file count; click status/icon → transfer manager;
  Device Centre (left panel, web) shows per-device overall status; double-click a device for
  per-folder status. Source: MEGA Help (updated 16 Mar 2026).
  **ALREADY IN SPEC** — prompt section 3's single sync pill in the top bar + per-file badges. MEGA's
  Device Centre is the *desktop-sync* concept; HCloud's equivalent is the single sync pill —
  do not build a Device Centre.

### 3.6 Share sheet

- **Three hardening controls (MEGA Help, updated 14 Jul 2026, fetched via search):**
  (1) **separate decryption key** from the link ("send the decryption key separately", under
  Link settings on web); (2) **expiry date** — paid accounts only, must be at least 1 day in future,
  expires at the time the link was created; (3) **password protection** — paid accounts only;
  once the dialog closes the password can't be changed/removed — a new password-protected
  link must be generated (previous link + password stop working). **Revoke:** "Remove link"
  revokes immediately (confirm dialog warns shared users lose access); deleting / moving the
  file to Rubbish bin also disables the link, and restoring does NOT revive it — a new link
  is needed. Source: MEGA Help, "How can I make my links more secure?" and "Why is my shared link not working anymore?"
  **ALREADY IN SPEC (core)** — prompt section 4.9 (expiry + optional password + Revoke).
  **EVIDENCE-BACKED ADDITIONS** — (a) the **"send key separately" idea, adapted**: HCloud's
  honest-limit copy should offer the link and any password through *separate* copy actions
  (Copy link / Copy password separately), so the password is never pasted into the same
  message by accident — a UX control, not a crypto claim; (b) the **delete-disables-link**
  rule: document (and implement) that moving a shared file to Trash disables its link, and
  restoring does not revive it — a new link is required. That is a *behavioural* decision
  Phase 7 must pin in a test, because users will otherwise assume restore = re-share.
  Respects prompt section 4.9 + D8 (no permanent public links). **RECOMMENDED DEVIATION
  D-2026-11-27-C applies here too** (section 1.6): expiry default 30 days, free — MEGA gates it
  behind Pro; HCloud beating MEGA on a free control is a real differentiator.
- **Folder sharing (collaboration):** separate from link-sharing — Full / Read-and-write /
  Read-only permissions for contacts on folders. Source: MEGA collaboration page.
  **EVIDENCE-BACKED ADDITION** — keep the two concepts separate in the UI ("Share link" vs
  "Share folder / invite people") exactly as MEGA does; do not merge them into one dialog
  with a confusing mode switch. Respects prompt section 4.9's one-line row (people) + link row
  (section 2.6 ordering). Phase 5/6.

### 3.7 Empty states

- MEGA File requests empty state: "No file requests." + Create action (video, Aug 2026).
  Plain, no illustration. No new finding beyond section 1.7's copy formula.

### 3.8 Mobile (Android refresh, Mar 2026)

- **Bottom nav (refreshed Android app):** Home | Cloud drive | Media | Menu (4 tabs).
  Quick-access chips at top: Favourites, Videos, Offline files, Chat. Menu tab: profile,
  subscription tier, Contacts, Achievements, Shared items, Chat (badge), Device centre,
  Transfers, Offline files, Rubbish bin, Settings, storage usage ("530.2 MB of 3 TB").
  Source: MEGA Facebook, 19 Mar 2026 ("A faster, cleaner MEGA Android app is here").
  **ALREADY IN SPEC in structure** — prompt section 5 (bottom nav max 4–5 + hamburger drawer for
  the rest). **EVIDENCE-BACKED ADDITION** — the **quick-access chips row** (Favourites /
  Videos / Offline / …) at the top of Home: for HCloud, chips for Starred / Recent / Shared /
  Trash as a one-tap row under the search bar on mobile Home. Respects prompt section 5 (chips are
  not a nav replacement, they're shortcuts) and the 44–48 px touch target rule. Phase 8.
  Note MEGA's 4th tab is "Menu" (a drawer) — HCloud's prompt section 5 already has the hamburger
  drawer; do not add a 5th "Menu" tab *and* a hamburger.

---

## 4. iCloud Drive (web — icloud.com)

### 4.1 Shell / sidebar / +New

- **Sidebar:** Recents / Browse (+ Shared link view, left nav). No `+ New` button as a
  headline control — creation happens through the upload control / Files app; the web app is
  deliberately sparse. Source: Apple Support (fetched verbatim).
  **ALREADY IN SPEC (by contrast)** — HCloud needs a visible `+ New` / Upload (Drive pattern);
  iCloud's sparseness works because iCloud is an OS-synced folder, not a standalone drive.
  Do not copy the missing create button. **EVIDENCE-BACKED ADDITION** — iCloud's **"Shared"**
  left-nav view (all files/folders actively shared, with a search box top-right; TechBytes
  audit, Nov 2026) is the model for HCloud's "Shared with me" view: it should list *shared
  items*, not just be a filter on All files. Respects prompt section 3's nav (Shared with me).
  Phase 2/3.
- **Customisable home (icloud.com):** tile-based customisable home page; quick actions from
  tiles (hover a tile → preview / download / delete without opening). Source: 9to5Mac /
  MacRumors, Sep 2023 (iOS 17 / macOS Sonoma refresh).
  **EVIDENCE-BACKED ADDITION** — **hover quick actions on grid tiles** (preview / download /
  share on hover, without opening the file) — the grid-card equivalent of the list row's
  hover-revealed actions. Respects `03-DESIGN-SYSTEM.md` section 3.2 (grid card) + prompt section 4.2.
  Phase 3. See also D-2026-11-27-G (customisable Home, section 3.3).

### 4.2 Topbar + search

- **Search (2026 — iOS 26.4+):** on-device / trusted-device search on icloud.com: type in the
  search field → suggestions for filenames, folder names, document types from the user's
  iPhone/iPad/Mac; encrypted, no search history kept on Apple servers; requires "Allow Search
  on iCloud.com" (prompt → notification on trusted device → Allow). Source: Apple Support
  (fetched verbatim), "Find and view files and folders in iCloud Drive on iCloud.com".
  **ALREADY IN SPEC (search as primary route)** — prompt section 4.10. **CONFLICTS WITH SPEC
  (privacy model — note, don't copy the mechanism):** iCloud's search *requires a trusted
  device* and keeps no history server-side. HCloud's search is local (Telegram index on
  device) — the *principle* (search locally, keep no server history) is already HCloud's
  architecture; the UI lesson is to **show search suggestions (filenames / folder names /
  document types) as you type**, which prompt section 4.10 already requires ("dropdown of recent
  searches + filters"). No deviation; the Apple page is corroboration that suggestion-first
  search is the 2026 norm.
- **View toggle placement:** top-**left** corner on tablet/computer (grid/list icons); on
  phone, top-right. Sort by: Date / Kind / Name / Size (pop-up menu top-right; hidden in
  Recents). Source: Apple Support (fetched).
  **CONFLICTS WITH SPEC (placement — minor):** prompt section 3 puts the view toggle top-right with
  sort. iCloud puts it top-left. Both work; Drive's top-right is the more common pattern
  across the six (Drive, Dropbox, OneDrive all top-right). **No change** — record the
  iCloud placement as considered-and-rejected, not as an amendment. The *sort options*
  (Date/Kind/Name/Size) match HCloud's sortable headers (Name/Size/Modified/Kind) —
  **ALREADY IN SPEC**.

### 4.3 List vs grid

- **Grid:** icons arranged in a grid. **List:** arranged by name, "other columns show
  additional information". Source: Apple Support.
  **ALREADY IN SPEC** — prompt section 3.
- **Row density:** iCloud list rows are comfortable (about 56–64 px with large icons); no density
  control. No deviation; D-2026-11-27-B (Drive's density) governs.

### 4.4 Preview — Quick Look / spacebar (the pattern the spec already steals)

- **Spacebar Quick Look (Apple Support, fetched verbatim):** "To see a preview of a file on a
  computer, select the file, then press the Space bar." Also available through the options
  menu. On macOS: Space again closes; arrow keys flip between files without closing;
  multiple files + Cmd+Return opens a grid of all previews; markup / rotate / trim inside
  Quick Look. Sources: Apple Support; MacRumors Sep 2023 ("Press the Space bar after
  selecting a file or photo to get a quick preview before opening or downloading it").
  **ALREADY IN SPEC** — `03-DESIGN-SYSTEM.md` section 6 ("iCloud: spacebar Quick Look") and prompt
  sections 4.8/4.14 (Space preview, arrows step, Esc close). **EVIDENCE-BACKED ADDITIONS** —
  (a) **Space toggles** (press again to close) — the spec says Space opens; make it an
  explicit toggle; (b) **arrow keys step through files while Quick Look stays open** —
  already in prompt section 4.8 ("left/right arrows to step through the folder") — confirmed;
  (c) **Get Info** (file type, size, last modified, where stored, who shared it) via an
  info button top-right — this is the iCloud name for the details pane, and it confirms the
  pane's *contents* (type/size/modified/location/sharer). Respects prompt section 3 details pane.
  Phase 5. All three are additions, not deviations.
- **Quick actions from tiles** (section 4.1) also apply to preview entry: hover → preview.
  **ALREADY IN SPEC** via section 4.1.

### 4.5 Upload queue

- iCloud has no upload-queue UI on the web (sync is OS-level, invisible). No finding; MEGA
  section 3.5 governs.

### 4.6 Share sheet

- **Flow (icloud.com):** More button (hover) → Share → who can access: People you choose /
  Anyone with the Link → participant option: **Edit ("Can make changes") or View and
  Download Only ("View only")** → Create Link → Copy Link. No comment-only mode, **no
  expiration date on links**, no approval workflow. Photos links expire after 30 days;
  **Drive links have no time limit** — they stop only when the owner stops sharing, deletes
  the file, or switches to invited-people-only. Revoke: Manage Shared File → remove a
  participant / Stop sharing (link dies immediately even if retained). Sources: Apple Support
  via FattyURL/LinkInSeconds (checked Oct 2026); iCloudCentral; TechBytes audit.
  **ALREADY IN SPEC (core)** — prompt section 4.9 (permissions + expiry + revoke).
  **RECOMMENDED DEVIATION D-2026-11-27-C applies (against iCloud too):** iCloud's *lack* of
  expiry is listed by every auditor as a liability ("Because URLs remain active until an
  administrator takes direct action, users must revisit the web portal manually to prune
  permissions" — TechBytes). HCloud default-expiry (section 1.6) is the fix iCloud never shipped.
  **EVIDENCE-BACKED ADDITION** — iCloud's **two-option permission wording** ("Can make
  changes" / "View only") is plainer than Viewer/Editor jargon; use it as the *visible*
  label in HCloud's role dropdown (with Viewer/Editor as the underlying values if the code
  needs them). Respects `docs/DESIGN.md` section 9 plain-language rule. Phase 5/6.
  **EVIDENCE-BACKED ADDITION** — iCloud's **shared-file badge**: a small "share" icon (person
  silhouette) next to the file name wherever a file is shared. HCloud rows should carry the
  same persistent shared badge (not only in the details pane). Respects prompt section 3 per-file
  badges. Phase 3, trivial.

### 4.7 Empty states

- iCloud's empty states are minimal (bare folder, no illustration). No finding; Drive section 1.7
  governs.

### 4.8 Mobile

- iCloud on mobile is the iOS Files app, not a web bottom nav — not directly comparable to
  HCloud's Capacitor shell. The applicable lesson is Quick Look's **tap-to-preview, Space to
  peek** model (section 4.4), already adopted. No mobile-nav finding from iCloud.

---

## 5. OneDrive (web + mobile)

### 5.1 Shell / sidebar / +New

- **Sidebar order (new OneDrive.com, 2023 overhaul, rolling 2025–2026):** My files → Recent
  → Photos → Shared → Recycle bin; work/school tenants also show For you / Meetings /
  People / Favorites / Shared. Bottom-left: storage remaining. Sources: CloudsPress (OneDrive
  overhaul); M365.FM ("Files, Recent, Shared, Favorites, Recycle Bin"); Winthrop guide.
  **ALREADY IN SPEC in structure** — Drive-order sidebar + storage meter at sidebar bottom
  (prompt section 3). OneDrive's **"For you"** (discovery view: files surfaced by people/meetings/
  recency rather than folders) is the one structural idea HCloud lacks — see section 5.2.
- **+New / Upload placement:** top toolbar: **New / Upload / Share / Sort**; blue button top-left
  of sidebar to create/upload. Sources: M365.FM; Experte OneDrive review.
  **ALREADY IN SPEC** — prompt section 3 (Upload top-right in page header; `+ New` full-width).
- **Coloured folders + shortcuts to shared folders:** "smaller organizational features,
  including colored folders and shortcuts to shared folders in other locations"
  (CloudsPress). **CONFLICTS WITH SPEC (do not adopt).** Coloured folders break the frozen
  file-type tile palette (8 hues, max 14% alpha, hue used for nothing else — `03-DESIGN-SYSTEM.md`
  section 2) and would reintroduce rainbow accents (banned #5). **Amendment proposal
  D-2026-11-27-H (rejected):** no user-chosen folder colours. Shortcuts/pins to shared
  folders are different — see section 5.2's pin proposal, which is allowed.

### 5.2 Topbar + search — discovery views + parameterised search

- **Discovery over folders:** the overhaul's "most visible change is a shift from folder-only
  navigation toward search, people, meetings, recommendations, and AI-assisted work"
  (CloudsPress). Home/For you surfaces files by recency + who shared them.
  **EVIDENCE-BACKED ADDITION** — HCloud's Home should not be *only* the folder list: add a
  **"For you" strip at the top of Home** (recently opened + recently shared with you, max
  about 6 items) above the folder list. This is Drive's Home-suggestions idea (section 1.8) in OneDrive's
  clothing, and it gives the Home tab a reason to exist beyond duplicating My Files.
  Respects prompt section 3 (Home in nav) and section 5 (Home bottom-nav tab). Phase 3, after list/grid.
  **Not** Copilot (see section 5.4).
- **Search:** filters by file type, date modified, shared status; tags; "enhanced search
  capabilities allow for quicker identification". Source: UMA Technology (OneDrive overhaul).
  **ALREADY IN SPEC** — prompt section 4.10 filters (Type, Owner, Date, Location). OneDrive's
  **shared-status filter** (shared with me / shared by me / not shared) is the one filter
  HCloud's list lacks — **EVIDENCE-BACKED ADDITION**, Phase 6, one chip.
- **Views:** **List / Compact list / Tiles** (three views, not two). Tiles show thumbnails;
  image previews only when the image is under 100 MB (about 12,000×8,000 px). Source: CloudsPress.
  **RECOMMENDED DEVIATION — D-2026-11-27-I (three views).** The spec has two views
  (list/grid). OneDrive's third view — **Compact list** — is the same idea as
  D-2026-11-27-B's Compact density, expressed as a *view* rather than a *density setting*.
  **Recommendation:** implement it as the density toggle (D-2026-11-27-B), not as a third
  view button — one control (density) is cleaner than two controls (view + density) that
  overlap. The view toggle stays binary (list/grid); density is the third state, carried in
  the same segmented control group or the sort menu. This resolves the apparent conflict
  between "two views" (spec) and "three views" (OneDrive) without adding chrome. Record as
  amendment; Phase 3 owner to place the control (sort menu is the recommended home).
- **Pins:** "Pin folders to the sidebar and jump back to the last eight you opened"
  (Metis Suite, Drive/OneDrive explorer pattern).
  **EVIDENCE-BACKED ADDITION** — **pinned folders** in the sidebar (user-pinned, max about 5) +
  "last 8 opened" in the Files hover / Home strip. Respects prompt section 3's sidebar (a Pins
  section under nav, above the divider) and the persisted-preference pattern. Phase 3/6,
  local state only. This is the *allowed* form of OneDrive's coloured-folders idea: identity
  through pinning, not colour.

### 5.3 List vs grid

- **List / Compact list / Tiles** — see section 5.2. Row content: name, owner avatar, modified,
  size, shared badge, status badges (who's working on a document, shared, secured).
  **ALREADY IN SPEC** — prompt section 3 columns + per-file badges.
- **Details pane:** "Details" button (upper right) opens a right sidebar: file activity, who
  accessed/edited it, sharing status. If the pane is open, files load *in the pane* rather
  than opening — a known confusion (Microsoft Learn Q&A: "look in the upper-right corner for
  the Details button. Select it to turn off the pane").
  **EVIDENCE-BACKED ADDITION (a warning, not a feature):** the Details pane must **never
  hijack the open action** — single-click selects + shows details; double-click / Open
  *always* opens the preview, pane or no pane. This is a named failure mode from OneDrive's
  own support queue. Respects prompt section 4.8 (double-click opens preview) — pin it in a Phase 5
  test: "with details pane open, double-click still opens preview". Phase 5.

### 5.4 Preview

- OneDrive preview opens Office docs natively; **Copilot** summarises / compares / audio-
  overviews 1–5 selected files (bottom-right Copilot button). Source: CloudsPress.
  **CONFLICTS WITH SPEC (do not adopt Copilot).** Copilot is a paid Microsoft 365 AI
  service; an AI summariser would need a paid LLM pipeline and violates the free-only /
  no-server lines. **Amendment proposal D-2026-11-27-J (rejected):** no AI summary / audio
  overview in preview. The *layout* lesson (a single action button, bottom-right of the
  selection, for the contextual action) is already the floating toolbar (prompt section 4.5).
- **Preview size limit:** image previews only under 100 MB. See section 2.4's stated-limits addition —
  same rule, Phase 5.

### 5.5 Upload queue

- OneDrive web upload: New → Upload; no distinctive queue UI in sources; sync is via the
  desktop client (Pause syncing / Quit, as Drive). No new finding; MEGA section 3.5 governs.
  **Note:** OneDrive mobile upload is `+` → Upload / Create Folder / Scan — same as section 5.8.

### 5.6 Share sheet — hero link + extra links (the most sophisticated model)

- **Hero link + Other links (Microsoft Support, fetched via search):** "Every file or folder
  has one **hero link**, shown under File link settings. **Copy link** copies that link.
  You can create **extra links** for a specific purpose, such as sharing with an expiration
  date or a password. These links appear under **Other links**… Each extra link has its own
  settings, separate from the hero link. **Expiration dates and passwords apply to supported
  extra links, not to the hero link.**" Manage Access: people / groups / links / link usage,
  search + filter the access list; External badge for outsiders; change permission via
  dropdown; remove a person (X); remove an additional link (X + confirm); disable a link
  (… → Disable Link) — access lost immediately. **Block Download** on view-only links.
  Source: Microsoft Support, "Share files and folders in Microsoft OneDrive".
  **ALREADY IN SPEC (core)** — prompt section 4.9 (permissions + expiry + password + revoke).
  **EVIDENCE-BACKED ADDITIONS** — (a) the **hero-link concept**: one canonical link per file
  ("Copy link" always copies *this* one), with extra links listed separately under "Other
  links" — this prevents the classic bug where re-sharing creates a second live link while
  the first is still circulating. Respects prompt section 4.9 + D8. Phase 5/6, and pin in a test:
  "copy link twice returns the same URL until revoked". (b) **Block download** as a
  view-only toggle — a genuinely free control (the server just refuses the download), and
  the honest HCloud version is "View only (no download)" enforced at the share layer.
  Respects prompt section 4.9's permissions dropdown. (c) **External badge** on non-Telegram /
  non-contact recipients in the access list — for HCloud: badge link recipients vs
  Telegram-user recipients, since the honest limit differs by audience (prompt section 4.9).
  All Phase 5/6. **RECOMMENDED DEVIATION D-2026-11-27-C applies:** expiry/password are
  Microsoft 365-subscriber-only in OneDrive; HCloud ships them free and expiry by default
  (section 1.6).
- **Share audience:** Anyone with the link / People in your organization / People with
  existing access / Specific people; Allow Editing on by default (uncheck for view-only).
  **ALREADY IN SPEC** in adapted form (HCloud audiences: anyone with link / Telegram users /
  specific people — the honest-limit copy in prompt section 4.9).

### 5.7 Empty states

- No distinctive OneDrive empty-state pattern in sources. Drive section 1.7 governs.

### 5.8 Mobile

- **Bottom nav:** Home | Files | Shared | Photos | Me (5 tabs; older builds: Files / Photos /
  Recent / Shared / Me). `+` button (Files tab, top-right on iOS / bottom on Android) →
  Upload / Create Folder / Scan. Long-press a file → select mode; top bar shows selection
  options (share / download / …). Me tab: account, storage usage, offline files, Recycle
  bin, settings, sign out. Sources: TechEdvocate (Files/Shared/Photos/Me); Experte
  (Home/Files/Shared/Photos + profile/settings); wikiHow iOS (long-press select mode).
  **ALREADY IN SPEC** — prompt section 5 (bottom nav max 4–5; FAB; long-press multi-select; top
  app bar transforms into selection mode; storage meter in Settings/Me tab). **EVIDENCE-BACKED
  ADDITION** — OneDrive's **Me tab as the home for storage + offline + Recycle bin +
  settings** confirms prompt section 5's "Storage meter: Settings / Me tab; also a slim bar on
  Home". Keep. The 5-tab variant (with Photos) is **not** recommended for HCloud — Photos
  is a separate product surface (OneDrive's photo timeline); HCloud's 4-tab Drive order
  (section 1.8) is the right scope.

---

## 6. Box (web)

### 6.1 Shell / sidebar / +New — the Sep–Oct 2025 modernised web experience

- **Modernised web (Box Support + Community, published 29 Sep 2025; GA early–mid Oct 2025,
  phased rollout):** (1) **collapsible left navigation** (maximise workspace; hover over
  Collections in collapsed state to preview items); (2) **"More" menu** — Canvas,
  Integrations, Synced, Trash now live under More, to keep the layout tidy; (3) **"All Files"
  renamed "Files"**; **hover over Files to instantly preview Recent files** (former Recents
  tab removed from left nav; full Recents page via "Recent Files" in the hover popover);
  (4) **redesigned Recents carousel** in Files view — parent folder beneath each file name +
  **See All** button for one-click access to the full Recents page; (5) subtle visual polish
  (contrast / alignment / readability). Sources: Box Support, "A modernized web experience
  to streamline your workflow"; Box Community, "Coming Soon: A modernized web experience".
  **ALREADY IN SPEC (collapsible nav)** — prompt section 3 (244 px → 72 px rail).
  **EVIDENCE-BACKED ADDITIONS** — (a) **hover-over-Files → Recent-files popover**: hovering
  the Files nav item shows the about 5 most recent files with a "See All Recents" link at the
  bottom (Box Support, "The Basics of Box"). Cheap, high-value — it makes Recents reachable
  in one hover instead of one navigation. Respects prompt section 3's nav (Recents stays in the
  sidebar too; the popover is an accelerator, not a replacement). Phase 2/3. (b) **"More"
  menu**: if the sidebar grows (Settings / Help / Trash / …), group the infrequent items
  under More rather than lengthening the nav — respects prompt section 3's "Settings / Help at the
  very bottom". Phase 2, only if needed; do not invent a More menu for 2 items.
- **Sidebar width:** Box's sidebar is about 240 px class; no precise public figure — do not
  over-claim. The frozen 244 px stands.

### 6.2 Topbar + search — parameterised search (the best search model of the six)

- **Search (Box Support, "Filters and quick search enhancements"):** filter panel on the
  **right-hand side** — filter by keyword, type, date updated, tags, metadata, and more
  (filter button in the search bar); **quick filter options** (most commonly used filters);
  **quick search results categorised by folders and files**. "The Basics of Box": "Box will
  search the titles of your files and folders **as well as the body of your documents**.
  Receive too many results? Simply apply some filters. You can sort by folder, file type,
  date, content type, and owner." Sources: Box Support, "Filters and quick search enhancements";
  Box Support, "The Basics of Box".
  **ALREADY IN SPEC (core)** — prompt section 4.10 (search filters Type/Owner/Date/Location; CmdK
  palette). **EVIDENCE-BACKED ADDITIONS** — (a) **right-hand filter panel** (not a dropdown):
  when a search is active, filters live in a persistent right rail (keyword / type / date /
  owner / location) instead of a popover that closes on every click — the difference between
  filtering once and filtering iteratively. Respects prompt section 4.10's filter set; only the
  *placement* is new. Phase 6. (b) **results categorised Folders / Files** (two groups, folders
  first) — respects prompt section 3's Folders-then-Files sectioning. Phase 6. (c) **quick filters**
  as chips above results (the 3–4 most-used filters, one tap) — respects prompt section 3's filter
  chips. Phase 6.
- **Jump to Folder:** Box lists "Search tool, Jump to Folder and the Recent Files carousel"
  as its three shortcuts. **EVIDENCE-BACKED ADDITION** — CmdK's "jump to folder" action
  (prompt section 4.10 already lists it) should be a *first-class* CmdK result group (Folders),
  not buried under files. Respects prompt section 4.10. Phase 6.

### 6.3 List vs grid

- Box list/grid follows the same pattern as Drive/Dropbox; no distinctive row-height figure
  in sources. The distinctive Box list feature is the **Recents carousel** (section 6.4), not the
  row. No deviation.

### 6.4 Recents — the best Recents model of the six

- **Recents page (Box Docs, updated 3 Sep 2026, fetched via search):** last **1,000 files**
  accessed, most recent first — including files opened in other Box apps / devices. Includes
  previewed, modified (incl. new-version uploads), commented-on, and shared-link-opened
  files. Filter: All Recents vs **Viewed via Shared Link**. "You can preview and share files
  from the Recents page… But you must go to the file's parent folder or the preview screen
  to take other actions (move, download, …)". Source: Box Docs, "Using Recents".
  **ALREADY IN SPEC (Recents view)** — prompt section 3 (Recent in nav).
  **RECOMMENDED DEVIATION — D-2026-11-27-K (Recents carousel + parent-folder context).**
  The frozen spec has Recents as a *nav destination only*. Box's 2025 evidence is that
  Recents earns its keep as a **carousel at the top of the Files view**: each card shows the
  file **plus its parent folder beneath the file name** ("for better context") + a **See All**
  button to the full Recents page. **Recommendation:** in Phase 3, add a horizontal Recents
  carousel (max about 8 items, parent folder under each name, See All → Recents view) at the top
  of My Files / Home, collapsible (arrow to hide/show, per Box). This is the single best
  "find it again fast" control in the research — it answers the most common drive task
  ("where was that file from yesterday?") without a search. It breaks the spec only in that
  the spec never mentions a carousel; it violates no token, motion, or banned-pattern rule
  (a horizontal scroll row of file cards is not "card soup" — it is one row, one purpose).
  Cost: one row + the Recents data the app already has. Also adopt Box's **"Viewed via
  Shared Link" filter** on the Recents page (one chip) and Box's **1,000-item cap** as the
  documented Recents limit (honest, bounded — better than an unbounded list).
  **EVIDENCE-BACKED ADDITION (paired):** Box's rule that Recents supports only preview/share
  (move/download need the parent folder) is a *good* constraint to copy honestly: if an
  action needs the parent folder, the Recents row's menu should say so ("Open parent folder
  to move") rather than offering a dead Move item. Respects `docs/DESIGN.md` section 9 (never lie)
  and prompt section 4.4 (context menu = row actions). Phase 3/5.

### 6.5 Preview / details pane

- Box preview: high-resolution / scrollable previews; preview sidebar with file info;
  comments; version history. The distinctive Box preview feature is **content search inside
  the document** (search the body of documents — section 6.2). No new preview chrome beyond section 2.4
  (Dropbox) and section 1.4 (Drive). **EVIDENCE-BACKED ADDITION** — in-document find (Ctrl+F
  inside PDF/text preview) is the Phase 5 preview feature most likely to be used daily after
  next/previous file; Drive's PDF TOC (section 1.4) + Box's content search converge on the same
  point: the preview is a *reading* surface, not just a viewing surface. Respects prompt
  section 4.8 (preview images/video/audio/PDF/text natively). Phase 5.

### 6.6 Share sheet — the most complete link-settings model

- **Shared Link Settings (Box Support, fetched via search):** Share → Link Settings →
  scope: **People with the link / People in your company / People in this folder**;
  **Link Expiration** ("Disable Shared Link on" + calendar picker) — expired links show a
  **small red clock icon** on the file throughout the interface; **Password protection**
  (at least 8 chars, at least 1 uppercase/number/special; People-with-the-link scope only; cannot combine
  with email-verification/OTP); **Allow Download** toggle; **Custom URL** (custom ending);
  **Remove link** (withdraw access). Collaborator roles (separate from link scope):
  Previewer / Viewer / Editor / Co-Owner, etc. Source: Box Support, "Configuring Individual
  Shared Link Settings"; Box Support, "The Basics of Box".
  **ALREADY IN SPEC (core)** — prompt section 4.9 (permissions + expiry + password + revoke).
  **EVIDENCE-BACKED ADDITIONS** — (a) the **red clock icon on expired/expiring links**
  wherever the file appears — a persistent, glanceable state badge (like iCloud's share
  badge, section 4.6). For HCloud: a clock badge on any file whose link expires within 7 days, and
  a distinct state once expired. Respects prompt section 3 per-file badges. Phase 5/6.
  (b) **Allow Download toggle** — same as OneDrive section 5.6(b); adopt once, here is the second
  vote. (c) **Custom URL: do NOT adopt** — a guessable custom URL path is a security
  footgun (Tufts Box security guidance: "do NOT set a custom URL path, especially one that
  will be easy for other people to guess"). **CONFLICTS WITH SPEC?** No — the spec never
  proposes custom URLs; record as considered-and-rejected. (d) **Password rules stated in
  the UI** (at least 8 chars, mixed) at the point of setting — plain-language, Phase 5/6.
  **RECOMMENDED DEVIATION D-2026-11-27-C applies** (section 1.6): Box's expiry is available but
  optional and admin-gated; HCloud's default-30-day expiry is the better free default.

### 6.7 Empty states

- No distinctive Box empty-state pattern in sources. Drive section 1.7 governs.

### 6.8 Mobile

- Box mobile follows the same bottom-nav + FAB pattern as Drive/Dropbox/OneDrive; no
  distinctive Box-mobile finding in sources. Prompt section 5 governs. One Box-mobile note: Box's
  mobile share flow is Share → Link Settings (same as web) — consistency between web and
  mobile share sheets is the requirement, not a separate mobile sheet. **EVIDENCE-BACKED
  ADDITION** — the share sheet must be the *same component* (bottom sheet on mobile,
  dialog on desktop), not two implementations that drift. Respects prompt section 5 (dialogs →
  bottom sheets on phone) + section 4.9. Phase 5/6.

---

## 7. Cross-cutting findings (all six products + design languages)

### 7.1 What every product agrees on (adopt with confidence)

- **One sidebar, one search, one primary action.** All six: a single left nav, a single
  search field, one dominant Upload/`+ New`. No product ships two sidebars *for a drive*
  (Dropbox's second sidebar is for its non-drive products). The frozen spec's shell is
  the consensus, not a guess.
- **A single flat accent.** Drive blue, Dropbox blue, OneDrive blue, Box blue, iCloud blue,
  MEGA red. **No product uses a gradient as a UI colour.** This is the strongest evidence in
  the file for keeping the frozen gradient rule (logo tile / Upload / FAB only) — expanding
  the gradient would make HCloud look *less* like a real cloud platform, not more. The
  spec's ban is vindicated on evidence, not authority. **No deviation recommended here.**
- **System/native fonts.** San Francisco (Apple), Segoe UI (Microsoft), Roboto (Google),
  Dropbox's Atlas Grotesk is the lone custom face — and even Dropbox renders system-first
  on most surfaces. The frozen "system stack only" rule (CSP forbids webfonts) is the
  consensus. **No deviation.**
- **List is the home view; grid is for media.** Every product defaults to list for
  documents and offers grid for images/video. The frozen "list is the home view" stands.
- **Search is a primary route, not a fallback.** All six put search in the top bar and
  filter it. The frozen "Search is the primary retrieval route" stands.

### 7.2 Motion — where the 150–200 ms ceiling is wrong

- **RECOMMENDED DEVIATION — D-2026-11-27-L (motion ceiling).** The frozen rule is
  "150–200 ms ease-out only. No bounce, no stagger" (`03-DESIGN-SYSTEM.md` section 4), and prompt
  section 6 already flags the tension itself: "on drop the item animates into place (FLIP) 250 ms —
  note: 250 ms exceeds the frozen 200 ms ceiling, so use 200 ms for the drop animation unless
  an amendment is approved". The research supports approving it: (a) a 200 ms FLIP for a
  dragged file travelling across the viewport reads as a *snap*, not a move — the motion
  fails to communicate the action, which is worse than a slightly longer motion;
  (b) every reference design language allows longer durations for *spatial* transitions:
  Material 3 Expressive uses 200–300 ms for container transforms / shared-element
  transitions, Apple's HIG uses about 250–350 ms for sheets and modals, Fluent uses 200–300 ms
  for dialogs; (c) Dropbox's Quick view and Drive's viewer both animate a panel/modal
  transition that is perceptibly longer than a row hover.
  **Recommendation:** keep **150–200 ms for micro-interactions** (hover, press, selection,
  toast, checkbox — everything the user does dozens of times a minute) and allow
  **200–300 ms for spatial transitions only**: drag-drop FLIP (250 ms), preview morph from
  thumbnail (250 ms), modal/sheet enter (250 ms), details-pane slide (250 ms). One rule,
  two budgets, named by *what moves* (a state change vs an object travelling). Exit stays
  150 ms (exits should always feel faster than entrances). `prefers-reduced-motion` still
  zeroes everything. This breaks the frozen ceiling deliberately and narrowly — it does NOT
  authorise stagger, bounce, springs, aurora, or any animation beyond these four named
  transitions. Record as amendment; Phase 4/5/8 owners apply it to the named transitions
  only. Evidence: prompt section 6's own FLIP note; M3E / HIG / Fluent duration ranges (public
  design-language docs — verify the exact numbers at implementation time, they are ranges
  not gospel); the perceptual point that a 200 ms cross-screen FLIP is a snap.
  **What stays banned:** stagger (animating item 30), bounce/springs on serious actions,
  aurora/glow, parallax/tilt/shimmer. No evidence from any of the six products supports
  those in a drive — they are marketing-page motion, not tool motion.

### 7.3 Empty states — illustration, not 3D

- **RECOMMENDED DEVIATION — D-2026-11-27-M (empty-state accent).** Prompt section 4.12 allows
  "one optional contained 3D accent (Spline) … a small floating folder, static fallback image
  if WebGL is unavailable, never auto-playing, never inside the file list" (Phase 8 only).
  The evidence says: **don't.** Drive's empty states use a flat illustration (section 1.7);
  Dropbox/MEGA/Box/iCloud use plain text or a flat illustration; *none* of the six uses a
  3D/WebGL accent in an empty state. A Spline scene is a dependency (Three.js was *removed*
  in Phase 1 for exactly this weight), a WebGL failure mode, a reduced-motion failure mode,
  and a loading state — for a screen whose entire job is to say "nothing here yet, upload
  something". **Recommendation:** four distinct empty states, each with a **flat Lucide-based
  illustration** (large, quiet, single-hue line illustration built from the same icon set —
  no new asset pipeline) + the section 1.7 copy formula + one real action. Delete the Spline
  allowance from the prompt rather than leaving it as a Phase 8 temptation. This breaks
  prompt sections 4.12 / 7 (Spline Phase 8) deliberately, on evidence (zero of six products do it)
  and on cost (a dependency removed in Phase 1 should not return for decoration).
  If Hariom later wants a 3D accent, it is a one-line re-add — but the default should be
  illustration, not WebGL.

### 7.4 Mobile at about 390 px — the consensus pattern

- **Bottom nav, 4 tabs, labels always visible:** Drive Home/Starred/Shared/Files (section 1.8);
  Dropbox Home/Files/Photos/Account (section 2.8); OneDrive Home/Files/Shared/Photos/Me (section 5.8);
  MEGA Home/Cloud drive/Media/Menu (section 3.8). **Consensus: 4 tabs, never 5+ with labels.**
  HCloud's prompt section 5 (Home/Starred/Shared/Files) matches the Drive consensus — keep it.
  **FAB:** every product has a floating `+` / create action, bottom-right, 16 px above the
  bottom nav, 56 px. **Consensus, already in spec.** The M3E 7-item FAB menu is the outlier
  to avoid (section 1.8, D-2026-11-27-D).
- **Cards, not tables:** unanimous — at under 768 px the file table becomes cards (thumbnail/icon
  left, name 2 lines max + size · modified below, … right). Prompt section 5 already requires this;
  current HCloud mobile still squeezes the table (prompt section 1.8) — Phase 8 is the fix.
- **Touch targets:** Apple 44×44 pt, Material 48×48 dp, WCAG 2.2 AA 24×24 px minimum (44 px
  recommended). Prompt section 5 (44–48 px hit area, 8 px spacing, 48 px sheet rows, `dvh`,
  safe-area insets) matches the consensus. **No deviation.** One addition from Dropbox
  mobile: the **upload queue as a persistent mini-bar above the bottom nav** on phones
  (prompt section 5 already has this — "Full-width bottom sheet / persistent mini-bar above bottom
  nav"). Keep.
- **Selection on mobile:** long-press to start, top bar transforms into selection mode
  (count + actions + ✕). Drive, Dropbox, OneDrive all do this. **ALREADY IN SPEC** (prompt section 5).

### 7.5 Other best-in-class references (brief — not full sections)

- **Proton Drive (screenshot, Dec 2025):** `+ New` top-left in sidebar, My files / Computers /
  Photos / Shared / Shared with me / Trash, centred search, list with name/modified/size.
  Corroborates the Drive-order shell; no new pattern. Not adopted as a separate model —
  Proton's differentiator is encryption, not layout.
- **Material 3 Expressive (Google, 2025):** thicker search bar, connected list/grid toggle,
  short bottom bar, FAB menu. Adopted where noted (sections 1.2, 1.3); the per-item containers and
  7-item FAB menu are rejected with reasons (sections 1.2, 1.8).
- **Fluent 2 (Microsoft) / Apple HIG:** duration ranges cited in section 7.2; details-pane
  behaviour (section 5.3 warning). No separate adoption.
- **Linear / Notion (tool UI, not drives):** 32 px rows are the 2026 SaaS benchmark for
  *issue trackers* (Doc-Hub research) — explicitly **not** for consumer file managers
  ("Dropbox 44 px and Google Drive 48–56 px are the 'consumery' tells"). Do not import
  Linear's 32 px density into HCloud; the 44 px Compact (section 1.2) is the floor for a drive.

---

## 8. Conflicts & amendment proposals (dated 27 Nov 2026)

Every item below is a **proposal**, not a silent change. A Phase owner (or Hariom) approves each
by name before it is implemented. "Rejected" means this research recommends *not* adopting it.

| ID | Proposal | Verdict | Rationale (one line) |
|---|---|---|---|
| D-2026-11-27-A | M3E per-item list containers | **Rejected** | Card soup (banned #3); 9to5Google calls it "a bit busy". |
| D-2026-11-27-B | Density toggle: Comfortable 56 px / Compact 44 px | **RECOMMENDED DEVIATION — adopt** | Drive ships 3 densities; Compact is the cheapest pro feel on small laptops. Touch stays 56 px. Phase 3. |
| D-2026-11-27-C | Share links default to 30-day expiry (7/30/90/no-expiry) | **RECOMMENDED DEVIATION — adopt** | Beats Drive/MEGA/Box/OneDrive, all of which gate expiry behind paid plans; serves D8 (no permanent public links). Phase 5/6. |
| D-2026-11-27-D | FAB menu max 4 actions (not M3E's 7) | **Amendment — adopt** | M3E's own guideline is 2–6 actions; 7 is "a really tall interface". Phase 8. |
| D-2026-11-27-E | Dropbox two-sidebar layout | **Rejected** | Second sidebar is for non-drive products; violates quiet precision. |
| D-2026-11-27-F | Per-folder list/grid memory | **Amendment — adopt** | MEGA: image folder wants grid, docs folder wants list. Local state only. Phase 3. |
| D-2026-11-27-G | Customisable Home (toggle/reorder sections, default start view) | **RECOMMENDED DEVIATION — adopt last** | MEGA 2026: tiny, local-only, high daily value. Phase 8 polish only; cut first if squeezed. |
| D-2026-11-27-H | Coloured folders (OneDrive) | **Rejected** | Breaks the 8-hue tile budget; rainbow accents (banned #5). Pinning (section 5.2) is the allowed substitute. |
| D-2026-11-27-I | Three views (List/Compact/Tiles) as one density control | **RECOMMENDED DEVIATION — adopt as density** | OneDrive's third view = D-2026-11-27-B's Compact. One control, not two. Phase 3. |
| D-2026-11-27-J | AI summary / audio overview in preview (OneDrive Copilot) | **Rejected** | Paid AI pipeline; violates free-only / no-server lines. |
| D-2026-11-27-K | Box Recents carousel + parent-folder context on Files view | **RECOMMENDED DEVIATION — adopt** | Best "find it again" control in the research; one row, no banned pattern. Phase 3. |
| D-2026-11-27-L | Motion: 150–200 ms micro, 200–300 ms spatial (FLIP/morph/modal/pane) | **RECOMMENDED DEVIATION — adopt** | 200 ms cross-screen FLIP is a snap; M3E/HIG/Fluent allow 200–300 ms for spatial transitions. Exits stay 150 ms. Phases 4/5/8. |
| D-2026-11-27-M | Flat Lucide illustration for empty states; delete Spline allowance | **RECOMMENDED DEVIATION — adopt** | Zero of six products use WebGL in empty states; Three.js was removed in Phase 1 — don't re-add it for decoration. Phase 7/8. |

**What the research deliberately did NOT overturn** (the spec was right, on evidence):
gradient containment (all six use one flat accent — section 7.1); Lucide-only icons; system fonts;
56 px default rows; 244 px sidebar; cards-not-tables on mobile; two-level upload progress with
pause/retry/cancel (HCloud *exceeds* Drive here — section 1.5); Dropbox one-line share row; iCloud
spacebar Quick Look; the 14 banned anti-patterns as a set (the only ban revisited is the motion
ceiling, D-2026-11-27-L, and the Spline allowance, D-2026-11-27-M — both narrowed, not deleted).

---

## 9. Top 10 prioritised improvements for Phases 2–8

Ordered by (user-visible value) / (cost × risk). Phase mapping uses `10-UI-REDESIGN-PROMPT.md` section 8.

1. **Box Recents carousel on Files/Home — parent folder under each name + See All** (Phase 3).
   D-2026-11-27-K. The single best "find it again" control in the research; one row, data the
   app already has, no banned pattern. Also adopt the "Viewed via Shared Link" Recents filter
   and the 1,000-item cap.
2. **MEGA-style transfer manager: sort the queue, pause-all/resume-all/cancel-all, drag-to-reorder
   = re-prioritise, active+completed counts + aggregate bytes in the widget header** (Phase 4).
   The spec's per-file pause/retry/cancel is the floor; MEGA's sorting + prioritisation is what
   makes a 20-file upload feel controlled. Plus Drive's confirm-on-close dialog.
3. **Drive Dec 2025 PDF left rail — TOC first, thumbnails second — in the preview modal**
   (Phase 5). The highest-value preview upgrade; the spec already names it, this pins the
   order (TOC when present, else thumbnails). Pair with the transcript-search *hook* (hidden
   when no transcript exists) and in-document find (Box).
4. **Share links default to 30-day expiry; hero link + Other links; Block download; expiry
   clock badge** (Phases 5–6). D-2026-11-27-C + OneDrive section 5.6 + Box section 6.6. Beats every
   researched product on a free control, and serves D8 better than optional expiry. Pin with
   tests: same URL on repeat copy until revoked; Trash disables the link; restore does not
   revive it (MEGA section 3.6).
5. **Density toggle — Comfortable 56 px / Compact 44 px** (Phase 3). D-2026-11-27-B /
   D-2026-11-27-I. Drive's most-copied setting, one variable, touch stays 56 px. Place the
   control in the sort menu.
6. **Dropbox Quick view preference + two-tab details pane (Details / Activity) + shared-file
   badge + expiry clock badge on rows** (Phase 5). Quick view (right-half preview, list
   visible) with a persisted per-user toggle; Details/Activity tabs; persistent badges so
   sharing/expiry state is glanceable without opening the pane.
7. **Search that behaves like Box: right-hand filter panel when searching, results grouped
   Folders / Files, quick-filter chips, shared-status filter, CmdK "jump to folder" as a
   first-class group** (Phase 6). The spec's filter set is right; Box's *placement*
   (persistent right rail, not a closing popover) is what makes iterative filtering usable.
8. **Mobile: Drive-order bottom nav (Home/Starred/Shared/Files) + FAB bottom sheet max 4
   actions + quick-access chips on Home + upload mini-bar above the bottom nav** (Phase 8).
   D-2026-11-27-D + MEGA section 3.8 chips. This is the Phase 8 core — cards-not-tables is already
   specified; the nav order + FAB discipline + chips are the additions that make it feel
   finished. Trash moves to the drawer; Sync becomes the top-bar pill only.
9. **Motion: two budgets — 150–200 ms micro, 200–300 ms spatial (FLIP 250 ms, preview morph
   250 ms, modal/sheet + details pane 250 ms, exits 150 ms)** (Phases 4/5/8). D-2026-11-27-L.
   Narrow, named transitions only; stagger/bounce/aurora stay banned; reduced-motion still
   zeroes everything.
10. **Empty states: flat Lucide illustration + "[What's missing] + [how to fix it]" copy +
    one real action; delete the Spline allowance** (Phase 7, polish in 8). D-2026-11-27-M +
    Drive section 1.7 copy formula. Four distinct states as specified; no WebGL dependency returning
    through the back door.

**Explicitly deferred / cut first if a phase is squeezed:** customisable Home
(D-2026-11-27-G, Phase 8 polish); per-folder layout memory if it complicates Phase 3
(D-2026-11-27-F — keep the global toggle as the fallback); transcript search beyond the hook
(needs a transcription pipeline that does not exist).

---

## 10. Sources

All sources below are from search/fetch results on 27 Nov 2026. Pages fetched as
full text are marked [fetched]. Full article URLs were returned by the search tool in this
session; titles + publishers below identify each source — re-fetch by title if a link is needed.

**Google Drive**
- Google Workspace Updates blog, "A more modern interface for viewing PDFs, videos, images, and audio files in Google Drive on the web", 5 Dec 2025 [fetched] — modern viewer: PDF left rail (TOC + thumbnails), new file menu/toolbar/app bar, video transcript search; rollout 5 Dec 2025 / 11 Dec 2025.
- 9to5Google, "Google Drive's redesign might have the most Material 3 Expressive", 27 Aug 2025 — M3E: thicker search app bar, one large container, connected list/grid toggle, FAB menu (Folder/Upload/Scan/Docs/Sheets/Slides), per-item containers "a bit busy".
- NewsBytes, "Google Drive gets Material 3 Expressive: What are the changes?", 17 Aug 2025 — M3E, v2.25.310.0.
- Android Central, "Google Drive update makes navigating PDFs and files effortless" — modern viewer + audio overviews.
- UMA Technology, "Google Drive Ui Update" — sidebar order, density, details pane, search filters.
- MacMyths, "Google Drive UI Refresh Brings Cleaner Navigation for Media" — sidebar/search/views refresh.
- SolveYourTech, "How to Show More Files on the Screen in Google Drive" — Density: Comfortable/Cozy/Compact, Settings → General.
- Google Drive Help, "Keyboard shortcuts for Google Drive on the web" — density cycle Alt+T then Q; grid/list Alt+V then L.
- Google Drive Help, "Share and manage access to files and folders in Google Drive" — sharing: Viewer/Commenter/Editor, Restricted/Anyone with link, Add expiration (Workspace only, max 1 year), 600-email limit.
- LinkInSeconds, "Do Google Drive links expire?" — Drive links never expire unless revoked; expiry is Workspace-only.
- TechnologyDots, "How to Stop Google Drive Upload: Cancel One or All" — web upload panel bottom-right, Cancel per-file/all, no Pause on web, "Cancel upload?" confirm; tested 28 Oct 2026.
- Live2Tech, "Cancel a Google Drive Upload: Web, Phone and Desktop" — same: web = cancel only; desktop = Pause syncing.
- Google Workspace Updates blog, "Google Drive is getting a new look on iOS and Android", 12 Mar 2019 — mobile bottom nav Home/Starred/Shared/Files; Home suggestions feed.
- Android Police, "Google Drive gets a makeover for all those long-suffering tablet users" — tablet left nav rail, collapse button, FAB, Home/Starred/Shared/Files order.

**Dropbox**
- Dropbox Help, "How to use the Dropbox website" — top search, action-bar buttons (Upload/Create/Create folder), left nav (All files/Shared/File requests/…), collapsible sidebar.
- Dropbox Help, "How to preview files in Dropbox" [fetched] — Quick view (right half, list visible) vs full screen; preview preferences; mobile swipe left/right between files.
- Experte, Dropbox review (2026) — two sidebars, search titles-only (not contents).
- MultCloud, "How to Send Files via Dropbox" — one-line share row (can view/can edit, Create then copy link), Settings.
- Dropbox Help, "Upload files to Dropbox on a mobile device" — mobile upload: `+` → Upload Photos/Upload files/Record Audio; "Waiting to upload…" per-file rows.
- Torii, "3 Ways to Find Contract Details in Dropbox in 2026" — Info pane Details/Activity tabs; version history under … menu.
- Doc-Hub UI research, "04-file-table.md" (2026) — row heights: Dropbox about 44 px, Drive 48–56 px; 32 px is a SaaS-issue-tracker benchmark, not a drive benchmark.

**MEGA**
- MEGA Blog, "MEGA Desktop App gets a new transfer manager" [fetched] — transfer manager v4.7: All transfers + Media-type categories, per-transfer ETA, sort by name/size/speed/status/time left, pause/cancel/resume per-file/per-category/all, drag-to-reorder priority, search in transfers, 20,000-file queue 60 s → under 10 s.
- MEGA Help, "How do I add files and folders to my MEGA account?" — web Upload/Create folder top-right; mobile web `+` bottom-right; drag-and-drop.
- MEGA Help, "How can I make my links more secure?" — separate decryption key; expiry (paid, at least 1 day ahead); password (paid, can't change after close — new link required).
- MEGA Help, "Why is my shared link not working anymore?" — deleting/moving to Rubbish bin disables the link; restore does not revive it.
- MEGA Help, "How do I check if my folders are syncing or backing up?" — Device Centre, bottom-bar pending count → transfer manager.
- MEGA collaboration page — folder sharing permissions (Full / Read-and-write / Read-only) vs link sharing.

**iCloud Drive**
- Apple Support, "Find and view files and folders in iCloud Drive on iCloud.com" [fetched] — Space bar Quick Look; Recents/Browse sidebar; grid/list toggle top-left; Sort by Date/Kind/Name/Size; Get Info; trusted-device search (iOS 26.4+) with suggestions, no server history.
- MacRumors, "Apple's iCloud Website Updated With iOS 17 and macOS Sonoma Features", 28 Sep 2023 — list view + spacebar preview + quick actions from tiles.
- TechCrunch, "Apple revamps iCloud.com with more features for drive, mail and notes", 29 Sep 2023 — same refresh.
- LinkInSeconds, "iCloud link expired? How long iCloud links last (30 days)" — iCloud Photos links expire 30 days; Drive links have no time limit; stop when owner stops sharing/deletes/switches audience.
- iCloudCentral, "How to Share Files Through iCloud Drive Effectively" — "Can make changes" / "View only", no comment mode, no expiry, no approval workflow.
- TechBytes, "It's Time to Run an Audit of All the Cloud Storage Links You've Shared" — iCloud Shared left-nav view; no auto-expiry, manual pruning required.

**OneDrive**
- Microsoft Support, "Share files and folders in Microsoft OneDrive" — hero link + Other links; expiry/password on extra links only (Microsoft 365); Manage Access; Block Download; External badge; Disable Link.
- CloudsPress, "Microsoft OneDrive Overhaul: New UI, Copilot Features Explained" — overhaul: My files/Recent/Photos/Shared/Recycle bin; List/Compact list/Tiles; image previews under 100 MB; coloured folders; discovery (For you/Meetings/People) over folders; Copilot summarise/compare/audio overview (1–5 files).
- M365.FM, "OneDrive Interface Explained" — sidebar (Files/Recent/Shared/Favorites/Recycle Bin), top toolbar New/Upload/Share/Sort, Details pane, search above files.
- The Tech Edvocate, "Mastering OneDrive on Mobile" — mobile bottom nav Files/Shared/Photos/Me; `+` → Upload/Create Folder/Scan.
- Experte, OneDrive review — web three areas (sidebar/top bar/main), mobile Home/Files/Shared/Photos + profile/settings.

**Box**
- Box Support, "A modernized web experience to streamline your workflow" — modernised web Sep–Oct 2025: collapsible nav, More menu (Canvas/Integrations/Synced/Trash), Files (ex All Files), hover-Files → Recent files, Recents carousel with parent folder + See All.
- Box Community, "Coming Soon: A modernized web experience to streamline your workflow", 29 Sep 2025 — same, with rollout dates (late Sep opt-in, early–mid Oct GA).
- Box Support, "Filters and quick search enhancements" — right-hand filter panel (keyword/type/date/tags/metadata), quick filters, results categorised folders/files.
- Box Support, "The Basics of Box" — search titles + document body; sort by folder/type/date/content type/owner; Recents carousel; hover Files → See All Recents.
- Box Docs, "Using Recents" (updated 3 Sep 2026) — Recents: last 1,000 files; All Recents vs Viewed via Shared Link; preview/share allowed from Recents, move/download need parent folder.
- Box Support, "Configuring Individual Shared Link Settings" — Link Settings: scope, Link Expiration ("Disable Shared Link on"), red clock icon on expired links, password (at least 8 chars, mixed), Allow Download, custom URL, Remove link.
- UC Berkeley Information Security Office, "Box Collaboration Guidelines" — collaborator roles (Previewer/Viewer/Editor/Co-Owner); shared-link scopes.

**Other**
- MEGA Facebook reel, Android refresh, 19 Mar 2026 — bottom nav Home/Cloud drive/Media/Menu; quick-access chips; Menu tab contents; storage "530.2 MB of 3 TB".
- MEGA Facebook/Instagram reel, Home customisation, 22 Jun 2026 — toggle/reorder home sections; choose default start screen.
- Material 3 Expressive / Apple HIG / Fluent 2 duration ranges (public design-language docs, cited as ranges in section 7.2 — verify exact numbers at implementation time).

---

## 11. Limitations & what Phase owners must still verify live

- No signed-in session was available; no product was clicked through live. Every finding above
  is from vendor documentation or reputable reporting, with the source cited — but vendors
  roll out gradually (Drive M3E and Box modernised web are both phased rollouts; OneDrive shows
  different UIs by account type). Phase owners must confirm each adopted item against the live
  product (or a current screenshot) at build time, and record "NOT VERIFIED live" honestly where
  they cannot — the same honesty rule as `STATE.md` ("Do not claim live behaviour from unit
  tests, a build, or a signed-out browser walkthrough").
- Sidebar widths for Box/MEGA are not published as exact figures; only Drive's 244 px class
  and the shipped 244 px are pinned. Do not over-claim pixel widths for products that don't
  publish them.
- Row-height figures (Drive 48–56 px, Dropbox about 44 px) come from a 2026 third-party UI-research
  doc, not vendor specs — treat them as ranges, which is why D-2026-11-27-B uses 44 px as the
  Compact *value* (matching Dropbox's observed rows) rather than claiming it as a vendor spec.
- Motion-duration ranges for M3E/HIG/Fluent (section 7.2) are cited as ranges from public
  design-language docs; verify the exact numbers when implementing D-2026-11-27-L.
- The "Audio overviews" / Copilot / AI-summary rejections (sections 1.4, 5.4) rest on the free-only /
  no-server lines, which the 27 Nov update kept in force. If that line ever changes, those two
  rejections should be re-opened — they are the only findings in this file gated by cost
  rather than by design evidence.
