# HCloud design research — Phase 1 audit + Phase 2 identity

Date: 27 Nov 2026. Written before Phase 2 implementation (audit first, then build).
Sources: code read in `src/pages/FilesPage.tsx` (3,637 lines), `src/index.css`
(1,662 lines), `src/components/RowThumb.tsx`, `DetailsPane.tsx`, `Brand.tsx`,
`src/pages/filesView.ts`; live signed-in observations 27 Nov 13:29–13:30 IST
(secondary test account: 2 folders, 11 files, 9.39 GB); web research on
Drive / Dropbox / MEGA / iCloud / OneDrive / Box the same day. Prior work:
`HCLOUD-PEAK-RESEARCH.md` (Top 10 + amendments D-2026-11-27-A…M) and the
frozen design system at `~/workspace/hcloud-rebuild/03-DESIGN-SYSTEM.md`
(read as reference only — the user's 27 Nov override + his 13:31 IST
direction release it for this pass where a better solution exists).

## 1. Why the app reads as AI-generic (the user's 13:31 IST diagnosis)

The current identity is the default palette of every AI template, assembled
without a single deliberate choice:

- **Indigo/purple everywhere.** `#6366F1`/`#4F46E5`/`#818CF8` gradient on the
  logo tile, Upload button and FAB; lavender `#818CF8` at 8–14% alpha for
  selected rows, nav active state, crumbs, selection bar, empty-state icon,
  details tab, storage bar. One hue does every job, so nothing is a decision.
- **Generic system sans at default weights** throughout, with no display
  face, no mono, no tracking or size discipline — the type could be any
  template's.
- **The same outline icon set in pastel rounded squares for every file
  type.** Eight hue-tinted washes (≤14% alpha) with a thin outline glyph —
  the single biggest AI tell. It also hides the real information: a pastel
  wash says "file", not "this kind of file".
- **A generic cloud-upload icon in a purple square** as the logo — the
  template's placeholder mark.
- **Flat white + hairlines + identical 8–12px radii everywhere.** No
  tonal layering (sidebar and main share one surface), no real shadows
  except modal/pane, no spacing rhythm that is visibly deliberate.

## 2. Reference research — what the premium products actually do

Checked 27 Nov 2026 (web search + product pages/docs):

- **Google Drive, Material 3 Expressive (fully rolled out Jan 2026,
  v2.25.497.5).** The file list lives in ONE large rounded container
  slightly darker than the background — tonal layering, not a hairline box
  on the same surface. Side padding increased; search bar thicker with the
  hamburger/profile outside the field; list/grid are one connected button
  group. The per-item-container variant was tried and reverted as "a bit
  busy" — one container, not a container per row. Take: layer the list as
  one tonal container; connect the view toggle.
- **Dropbox.** Sharp black/white brand: solid black primary buttons, black
  wordmark, colour used sparingly. Folder collage thumbnails in grid view
  are real — and controversial: users complain folders become hard to tell
  from files, so Dropbox added folder icons on the tiles. Take: ink as the
  primary action colour; if folders get collages, keep an explicit folder
  mark on them.
- **MEGA.** Owns one colour — red (`#D9272E`) — and uses it for exactly
  one job (brand + primary actions). Everything else is neutral. Take: one
  accent, one job; the rest of the UI is neutral.
- **OneDrive.** Home has a "For you" strip (last 3 edited docs) above
  "Recent", with type/person filters. Take: Home earns its own section
  structure instead of duplicating the root list.
- **iCloud Drive / Box.** Restrained neutrals, real thumbnails where they
  exist, solid folder glyphs, density as a first-class setting. Take:
  thumbnails are the file's own content; glyphs are solid, not pastel
  washes.
- **Linear / Vercel (identity references, not cloud products).** Ink
  near-black base, one accent used sparingly, mono for metadata
  (sizes, dates, hashes), tight tracking on headings, deliberate 1px
  borders and small restrained shadows. Take: the typography discipline
  and the mono-metadata habit — they are what make an interface read as
  "designed" rather than "default".

## 3. The new identity — "Ink & Pine" (decided 27 Nov 2026)

Deliberate choices, each with a reason that is not "the template default":

**Palette — warm paper + deep ink + one pine accent.**
- Light: paper `#FAF8F5` background, white surfaces, warm greys
  (`#E7E2DA` borders, `#191612` ink text, `#6E675E` secondary).
  Dark: deep warm ink `#121110` background, `#1B1815` surfaces.
  Warm neutrals (not cool blue-greys) so the app reads as paper-and-ink,
  not as a SaaS dashboard.
- Primary actions are **solid ink** (Dropbox model: black buttons, not a
  coloured CTA). Upload, FAB, avatar, logo tile, and the wordmark are ink.
  No gradient anywhere — the `--hc-brand-gradient` token is deleted.
- The ONE accent is **pine green**: light `#15803D` / text `#14532D`,
  dark `#4ADE80`. Used only for: active nav, current crumb, selection
  tint, sort-active, "See all" links, sync dot, focus rings. Pine is
  chosen because (a) no cloud product in the reference set owns green as
  its brand accent (Drive/Dropbox/OneDrive/Box/iCloud are all blue, MEGA
  is red, Proton is purple), so it cannot read as a clone; (b) it is
  clearly distinct from danger red and warning amber, so states never
  blur; (c) it carries the "stored / synced / safe" meaning the sync
  line already uses. Accent soft tints are 8–10% pine, never lavender.
- **No purple, indigo, violet, or lavender anywhere** in the shipped UI:
  no indigo buttons, no lavender fills, no pastel icon tiles. The token
  tests pin this (any `#6366F1`/`#4F46E5`/`#818CF8`/lavender value fails
  the build).

**Typography — Fraunces + IBM Plex Sans + IBM Plex Mono.**
- Display/wordmark/headings: **Fraunces** (editorial serif, variable
  font, optical sizing). A serif for a file manager is the opposite of
  the template default, and it is what makes the wordmark and page
  titles feel hand-set rather than generated.
- Body/UI: **IBM Plex Sans** (a designed grotesque with real character,
  not Inter — Inter is the AI-template default and is explicitly banned
  by the old token tests). 400/500/600/700.
- Metadata: **IBM Plex Mono** for sizes, dates, checksums, build stamps
  — the Linear/Vercel habit; numbers and hashes stop looking like body
  copy and start looking like instrument readings.
- All files are **bundled in `public/fonts/`** (Fraunces variable
  67 KB, Plex Sans variable 46 KB, Plex Mono 400/500 15 KB each —
  148 KB total, OFL licensed, downloaded from Google Fonts). No CDN,
  no render-blocking request, no new runtime dependency; the existing
  CSP (`font-src 'self'`) already allows them. Fallback stacks stay
  deliberate (Georgia / system grotesque / `ui-monospace`) so a missing
  file degrades to the same roles, not to defaults.

**File-type treatment — solid deep blocks, one muted palette.**
- Real thumbnails where they exist (images today; video posters and
  folder collages stay as recorded open items — see §5).
- Where there is no thumbnail: a **solid** deep block with a white glyph,
  not a pastel wash with a coloured outline. One restrained palette of
  deep tones: folder ink `#221E19`, image deep slate `#334155`, video
  deep brick `#9F2D20`, audio deep ochre `#92600A`, PDF deep rose
  `#A12030`, doc warm stone `#57534E`, archive warm grey `#6B6560`,
  design deep teal `#0F5E54`. Distinct per type, all muted, none pastel,
  none rainbow. The glyph is white, 19px, with weight — the tile reads
  as a considered object, not a tinted icon button.

**Logomark — a real mark with a reason.**
- Solid ink rounded square (no gradient). Inside it, a white cloud
  whose base is a **pine arrow rising through it**: the cloud is where
  the files live, the arrow is the upload — the two things HCloud is.
  Wordmark "HCloud" in Fraunces 600, tight tracking. The favicon is
  redrawn to match. The old gradient tile and the cloud-plus-arrow
  placeholder are gone.

**Craft signals — borders, shadows, rhythm, designed empty states.**
- Tonal layering: sidebar and main are different surfaces (paper vs
  white), the file list is one tonal container slightly darker than the
  page (Drive M3E), not a hairline box on the same surface.
- Borders are considered: 1px hairlines inside lists, a stronger
  `--hc-border-strong` on containers; radii vary by role (rows 8px,
  cards 12px, dialogs 16px, chips pill) instead of one radius everywhere.
- Real restrained shadows: cards lift on hover, dialogs/pane/tray keep
  their modal shadow, rows stay flat.
- Spacing rhythm: 32px content padding, 20–24px section gaps, page-head
  20px — the same numbers in every view, so the layout reads as a grid,
  not as stacked defaults.
- Empty states are designed compositions (larger mark, serif title,
  honest copy, one action that makes sense in that view), not the
  generic centered icon + two lines + wrong button.
- Micro-interactions with purpose only: hover reveals the row checkbox,
  cards lift 1px, buttons press .97, view switch fades 200ms. Motion
  budgets stay 150–300ms.

## 4. Phase 1 audit — what was wrong, per view (live observations)

Overall shell: plain white, ~24px padding, headings ~28px bold dark
navy/slate, only accent indigo, flat, no shadows except modal/pane, no
gradients. Sidebar ~250px (icon rail ~68px at ~1024px), Home/Starred/
Shared/My Files/Trash (badge "1"), indigo logo + wordmark, active item
pale lavender. Storage card: "9.39 GB stored", "13 files", ~6px indigo
bar, legend "Stored / Trash", "nothing in Trash", caption about the
private channel. Top bar: light-grey search ("Search this folder", "/"
chip), List/Grid toggle, "Search" pill, "Density: Comfortable" pill,
gear, moon, indigo circle avatar "H". A tiny "⌘K" chip at the extreme
top-right looks clipped at both widths. Footer: grey hint text + raw
"build unknown · built 2026-11-27T07:20:15.199Z".

Code-read findings (before the live pass): sidebar and main share the
same surface (`--hc-surface`) — one flat slab, 1px border only; the file
list is a bordered box on the same surface (no tonal layering); tiles are
hue-tinted glyphs (8 hues ≤14% alpha), real thumbnails only for images
with a ready stream URL, videos deliberately glyph-only (unbounded
concurrent full-bridge reads — `thumbUrlFor` in `filesView.ts:783`
returns null for non-images); folders are a plain Folder glyph (Dropbox
2×2 collage never built); folders-first ordering exists in `sortEntries`
but there are no "Folders"/"Files" section headers; Home is chips +
168px Recents cards + the root list duplicated; grid cards are rows
re-composed with a 42px tile (not media-first); motion is .15s micro /
.25s spatial only, no row/card enter animation; empty states are a 64px
icon tile + title + detail + one action; Details pane is a fixed 360px
overlay (peak deviation from the docked-column spec); topbar has
breadcrumb (files only), 320px search with "/" chip, segmented
list/grid toggle, "Search ⌘K" button, "Density: Comfortable" button,
settings gear, theme toggle, "H" avatar.

Per-view defects (live, 27 Nov 13:29–13:30 IST):

1. **Home.** "Home" + "2 folders · 11 files · 9.39 GB stored", "Trash
   (1)" pill, green-dot sync line + indigo "Sync now", pale pill warning
   (10 files, no stored checksum) + × dismiss, three quick pills
   Starred/Shared/Trash (1), "Recent" + indigo "See all", horizontal
   strip of ~170×110px cards (white, thin border, ~12px radius, ~16px
   gaps, scrollbar, 8th card cut off), each card ~44px type icon,
   filename ~14px semibold truncated, grey ~12px "My Files · Nov 24,
   2026, 1…" with the time clipped. Strip area feels sparse — lots of
   white space below before the table.
2. **Files list.** Header ~44px light grey rounded-top bar (Name with
   indigo "^", Size, Modified, Kind, Actions); rows ~56px Comfortable
   (Compact 44px), white, hairlines; ~40px icon tile, filename ~15px
   semibold, Size right-aligned ("443.8 KB", "3.37 GB", "Folder"),
   Modified grey date+time, Kind grey, Actions ALWAYS visible: eye +
   "Open" text, then download (files only), rename, details, star,
   move, trash; hover very light grey; selected pale lavender;
   selection toolbar above the table (pale lavender bar, filename
   indigo semibold, Download / Move to… / Rename / Move to Trash (red)
   / ×). DEFECT: Modified column too narrow — dates truncated
   ("Sep 15, 2026, 03:2…", "Oct 9, 2026, 09:08 …") at both widths.
   Same file "Maqbool 2003 SoftSUB 1080P {@Mega_Bollywood1}.mp4"
   (3.37 GB) appears twice with different dates (Sep 18 and Oct 9) —
   a duplicate worth flagging, never deleted.
3. **Grid.** Tiles ~185–190px × ~190px, white, thin border, ~12px
   radius, ~16px gaps, 8 per row at 1920px; ~44px type icon top-left,
   name 14–15px semibold max 2 lines with mid-word ellipsis, bottom
   line Kind left / Size right, small grey action icons at bottom.
   DEFECT: actions wrap — 5 icons on line 1, Move/Trash spill to line
   2 leaving a gap; on folder tiles the trash icon sits alone on line 2.
   Selected tile: pale lavender fill + indigo border. Photos show real
   thumbnails. Selection toolbar carries over.
4. **Folder "college".** Breadcrumb grey "My Files" pill +
   pale-lavender "college" pill; heading "college", subline "0 folders
   · 2 files · 9.39 GB stored" — the 9.39 GB is the ACCOUNT total, not
   this folder (two PDFs ~0.8 MB) — misleading. Top-right: solid indigo
   "Upload", light-grey "Upload folder", "New folder", "Trash (1)".
   Same sync line + checksum warning. Two PDF tiles, same wrapped
   action icons. Rest of page is a large empty white area.
5. **Starred (empty).** "Starred", subline again "13 files · 2 folders
   · 9.39 GB stored" though 0 starred. "Search starred". Centered
   empty state: ~64px pale-lavender tile with indigo star outline,
   "Nothing starred yet" ~16px, "Tap the star on any file or folder to
   pin it here.", solid indigo "Upload into this folder" — confusing,
   Starred is not a folder. Page below is empty white space.
6. **Shared (empty).** Identical pattern — "Shared", same account-total
   subline with 0 items, "Search shared", people icon, "Nothing shared
   yet", "Copy a share link from a file's preview and it appears here
   until the link expires or is revoked.", same misleading "Upload into
   this folder" button. The two empty views are visually
   indistinguishable except icon + copy.
7. **Details pane** for "College ID Card.pdf": ~310px white panel
   slides from right OVER the list (overlays, not reflows: table
   Size/Modified/Actions columns clipped behind its left edge, "Size"
   header cut off mid-word). Header: pink ~40px PDF icon, filename
   bold ~15px, grey "443.8 KB · File", × top-right. Tabs Details
   (indigo underline) / Activity (grey). Definition list: Type File;
   Size 443.8 KB; Location My Files; Created Oct 9, 2026, 09:08 AM;
   Modified Oct 9, 2026, 09:08 AM; Content hash — "…" (bare ellipsis,
   reads as a bug; the file has no stored checksum — say so honestly).
   Divider, "Share links", "No share links for this file yet.", two
   light-grey pills "Open" (eye) and "Share" (link). Lower ~60% of
   the pane is empty white space. Row behind pane highlighted pale
   lavender.
8. **Settings modal** ~440px wide, white, ~16px radius, soft shadow,
   page dimmed. "Settings" bold ~16px + ×. Amber warning box: "Your
   Telegram session is stored unencrypted on this device…" (PIN
   encryption not built yet). Hard-drive row "9.39 GB stored · 13
   files". "Sign out" heading + copy, two full-width light-grey pills
   "Sign out" and "Sign out and erase this device's data" (red).
   Footer: "Erasing also clears this browser's HCloud preferences and
   caches. Use it on a shared device." Settings has nothing else — no
   appearance, density, sync, account, or storage options.

Cross-cutting: (a) Modified dates truncated; (b) view headers show
account-wide totals inside folders and empty Starred/Shared — scope
counts to the current view; (c) storage bar looks full with no quota —
restate it honestly (composition, not capacity) or remove the bar; (d)
grid-tile actions wrap; (e) ⌘K chip clipped at window edge; (f)
Details pane overlays and clips the table — make it reflow/push; (g)
"Content hash …" bare ellipsis; (h) raw "build unknown · built …"
string visible in footer; (i) "Upload into this folder" on
Starred/Shared empty states is misleading. Plus the flat/sparse feel:
large empty white areas in folder/empty views and below Recents,
Details pane half empty — fill with purposeful content or tighten the
layout, never filler for its own sake.

## 5. Phase 2 plan (identity first, then the nine defects)

Identity (this pass): re-tokenise `--hc-*` to Ink & Pine (§3); bundle the
three font families; rewrite the logomark + favicon; solid deep file-type
tiles; tonal layering (sidebar paper, main white, list one tonal
container); varied radii, restrained shadows, 32px rhythm; designed
empty states; mono metadata. Delete `--hc-brand-gradient` and every
indigo/lavender value; token tests re-pinned to the new values (the
user's 27 Nov direction explicitly releases the frozen spec for this
pass — re-pinning, not weakening).

Defects: (a) Modified column 132px → 168px + full date in `title`;
(b) page meta scoped to the current view — add view-scoped bytes to
`selectView` (`displayView.bytes`), Home keeps the account line;
(c) storage bar removed, replaced by a two-row composition breakdown
(Stored / Trash with values, no bar, no "full" reading); (d) grid
min 176px → 216px, action buttons 26px → 24px, `flex-wrap: nowrap`,
so all 7 actions fit on one line (7 × 24px + gaps = 180px ≤ 188px of
content width — the arithmetic is the fix, not the wish); (e) the ⌘K chip inside the Search
button becomes a static inline chip (`.hc-kbd-inline`) — the absolute
`.hc-search-kbd` stays only inside the positioned search field;
(f) when the Details pane is open, `.hc-app.has-details .hc-main`
takes `margin-right: 360px` (desktop only, 250ms transition) so the
table reflows instead of being clipped; (g) no checksum → "Not
available" with the honest reason; (h) build stamp leaves the page
footer and moves to Settings ("About this build" — the verifiability
reason it was added is preserved, the debug text is not on the page);
(i) Starred/Shared empty states get "Browse My Files" instead of
"Upload into this folder".

Sparse areas: Home gets a section header over the root list ("All
files") so Recents → list reads as sections, not a gap; folder views
get a view-scoped meta line (counts + the folder's own bytes); the
Details pane gets a large preview hero for images and a Download action
so its lower half is useful; empty states get the composed treatment
from §3. The duplicate "Maqbool…" file is flagged to the user, never
deleted.

Still open after this pass (not built here): video posters (capped,
lazy — decision D in the peak research: unbounded concurrent
full-bridge reads); folder collage thumbnails (decision C — Dropbox
shows they confuse folders with files, so they need the folder mark
kept); PDF TOC rail + transcript search; drag-to-reorder in the tray;
running-upload cancel needs a transport AbortSignal; session
encryption at rest (Critical #1 in the security audit); sharing is
same-account-only by design (R2 public shares are a parallel track —
do not touch share-dialog/share-flow files until the parent says the
R2 work is merged); `FilesPage.tsx` remains a ~3,600-line component.
