# Showcase screenshots — capture + AI enhancement runbook

T2, 30 Nov 2026. Status: **capture BLOCKED, pipeline ready**.
This file is the complete handoff for the signed-in browser pass that
unblocks the Showcase section. Nothing here is a substitute for real
captures: no shot in `public/shots/` exists yet, and no harness render
may be passed off as one (§4).

## 0. Identity tokens (Ink & Pine — the only palette)

- Warm paper `#FAF8F5` (light `--hc-bg`), deep ink `#121110`, pine accent
  `#15803D`. Dark surfaces are `#121110` / `#191612` — the app UI in the
  shots is LIGHT theme, so the UI itself is paper, not dark.
- Type: Fraunces (serif, headlines) + IBM Plex Sans (body) + IBM Plex Mono
  (micro-labels). Never a generic system sans for the band copy.
- Banned everywhere: purple / indigo / lavender, gradients
  (`linear-gradient`), purple icon tiles, emoji, generic AI-hero look.
- The Showcase frame is `max-width: 960px` (`Showcase.css`), so a
  1440px-wide shot displays at ~2/3 scale: band type must be big
  (headline ≥ 34px, subline ≥ 20px in the 1440 canvas) or it turns to
  mush on the landing page. `.hc-shot-img` is `width: 100%; height: auto`
  — the whole PNG shows, nothing is cropped.

## 1. Capture — signed-in browser pass (parent delegation)

Do this in a browser signed in as Hariom (his own browser or the
signed-in cloud session — never a fresh/headless profile, which has no
Telegram session and can only reach the sign-in screen).

1. Open https://hcloud.pages.dev, signed in. Switch to **light theme**
   (theme toggle in the header; default is dark).
2. Viewport **1440×900**, device scale factor 1. Hide devtools.
   Close the onboarding card first if it is showing (it hides the files).
3. Take **viewport-only** captures (not full-page), one per shot, waiting
   for thumbnails / seek bar to settle before each:
   - `home-raw.png` — Home / Recents, scrolled to top.
   - `files-list-raw.png` — Files, **list** view (list/grid toggle).
   - `files-grid-raw.png` — Files, **grid** view.
   - `player-raw.png` — a video open in the player, **seek bar visible**,
     paused mid-video (not at 0:00).
   - `share-dialog-raw.png` — the share dialog open on a file, public-link
     state visible (link + "expires in 30 days" + revoke affordance).
4. Do NOT stage anything: no renamed files, no invented sizes, no fake
   storage meter. Whatever his real files are called is what ships.
   If a view is empty or a thumbnail fails to load, say so — do not
   re-shoot with staged data.
5. Optional 6th: `home-mobile-raw.png` — Home at 390px wide (real phone
   viewport, same signed-in session).
6. Drop the `-raw.png` files into `public/shots/` (provenance: the raw
   capture stays next to the enhanced file forever).

## 2. Enhancement — exact `media.generate_image` prompts

Run one edit call per shot, source = the `-raw.png`, output = the
contract name (`home.png`, …). Load the `media` namespace first.
The treatment is identical for all five; only the band copy changes.

### 2.0 Shared treatment (paste into every prompt)

> Edit this real screenshot of the HCloud app. DO NOT alter, move,
> recolour, redraw, or re-render ANY element of the app UI itself: every
> file name, size, date, number, icon, button and thumbnail must stay
> pixel-identical and readable. Do not add, remove, rename or restyle
> any file, folder, or UI control. Do not add fake files, fake text, or
> fake UI. Light theme, warm paper background #FAF8F5, deep ink #121110,
> one pine-green accent #15803D. No purple, no indigo, no lavender, no
> gradients, no glow, no generic AI-hero look.
>
> ONLY ADD a caption band BELOW the app UI: extend the canvas downward
> by 150px (final image 1440×~1050 for a 1440×900 capture) filled with
> warm paper #FAF8F5, separated from the screenshot by a 2px solid pine
> #15803D rule. Inside the band, left-aligned with 64px side margins:
> a small IBM Plex Mono micro-label in pine #15803D, uppercase,
> letter-spaced (the shot number and view), then a Fraunces serif
> headline in ink #121110, then one line of IBM Plex Sans sub-copy in
> warm grey #57534A. Headline at least 34px, sub-copy at least 20px,
> generous line spacing. The band must look like a printed editorial
> caption, not a UI element — it must be obvious the caption is an
> addition and the app above it is untouched.

### 2.1 Per-shot band copy (append to the shared treatment)

**1 — `home-raw.png` → `home.png`** (caption `Home`)
> Micro-label: `01 — HOME`. Headline: `Your files, at a glance.`
> Sub-copy: `Recents, Starred and Shared — straight from your own Telegram channel.`

**2 — `files-list-raw.png` → `files-list.png`** (caption `Files · List`)
> Micro-label: `02 — FILES · LIST VIEW`. Headline: `Every file, in order.`
> Sub-copy: `Name, size and date. Nothing staged, nothing invented.`

**3 — `files-grid-raw.png` → `files-grid.png`** (caption `Files · Grid`)
> Micro-label: `03 — FILES · GRID VIEW`. Headline: `A drive that looks like a drive.`
> Sub-copy: `Real thumbnails and file-type treatments — not grey placeholders.`

**4 — `player-raw.png` → `player.png`** (caption `Player`)
> Micro-label: `04 — PLAYER`. Headline: `Press play. It plays.`
> Sub-copy: `Video and audio stream with a working seek bar — no download first.`

**5 — `share-dialog-raw.png` → `share-dialog.png`** (caption `Share`)
> Micro-label: `05 — SHARE`. Headline: `A link anyone can open.`
> Sub-copy: `No sign-in needed · expires in 30 days · revocable · 100 MB per file.`

### 2.2 QA checklist (per enhanced shot — all must pass)

- [ ] App UI above the pine rule is pixel-identical to the `-raw.png`
  (diff the two: every file name, size, date and number unchanged).
- [ ] Band is BELOW the UI, 150px, paper `#FAF8F5`, pine rule present,
  headline + sub-copy spelled exactly as §2.1, no typos.
- [ ] No purple / gradient / glow anywhere; no emoji; no new UI elements.
- [ ] Text legible when the PNG is viewed at 960px wide (the landing
  display size): headline and sub-copy both readable, no clipping.
- [ ] File is a PNG under ~600 KB (re-encode if the tool returns a
  bloated file; never upscale the UI to get there).

If the tool redraws or "improves" any part of the UI, discard that
output and re-run the prompt with the shared treatment repeated — do
not hand-fix the UI back into shape.

## 3. The swap — wiring the shots in (after §2 passes QA)

In `src/components/landing/Showcase.tsx`, fill `SHOWCASE_SHOTS`:

```ts
export const SHOWCASE_SHOTS: ShowcaseShot[] = [
    { src: '/shots/home.png', alt: 'HCloud Home view — Recents, Starred and Shared', caption: 'Home' },
    { src: '/shots/files-list.png', alt: 'HCloud Files in list view', caption: 'Files · List' },
    { src: '/shots/files-grid.png', alt: 'HCloud Files in grid view', caption: 'Files · Grid' },
    { src: '/shots/player.png', alt: 'HCloud media player with seek bar', caption: 'Player' },
    { src: '/shots/share-dialog.png', alt: 'HCloud share dialog — public link', caption: 'Share' },
];
```

(Append `{ src: '/shots/home-mobile.png', alt: 'HCloud Home on a phone', caption: 'Home · Mobile' }`
if the 6th shot was taken.)

**Test change required — needs explicit parent approval first.**
Filling the array invalidates two tests in
`src/test/landing-sections.test.tsx` ("SHOWCASE_SHOTS starts empty" and
"renders an honest placeholder"), which exist precisely to catch faked
screenshots. With REAL shots landed, replace them with:

```tsx
it('SHOWCASE_SHOTS holds the 5 real shots', () => {
    expect(SHOWCASE_SHOTS.map((s) => s.src)).toEqual([
        '/shots/home.png',
        '/shots/files-list.png',
        '/shots/files-grid.png',
        '/shots/player.png',
        '/shots/share-dialog.png',
    ]);
});

it('renders the real shots, no placeholder', () => {
    const html = htmlOf(createElement(Showcase));
    expect(html).toMatch(/<img/g);
    expect(html.match(/<img/g)?.length).toBe(5);
    expect(html).not.toMatch(/screenshots are on their way/i);
});
```

Keep the "documents the exact screenshot swap" test as-is (it pins the
filenames in the source comment). Then run the full gate:
`NODE_OPTIONS=--max-old-space-size=2048 npm run verify` (vitest
baseline 1849, 30 Nov 2026 — report the delta), and confirm the landing
renders all five frames in a headless render if rig tooling is up.

## 4. Why capture is BLOCKED headlessly (evidence, 30 Nov 2026)

- **Signed-in state is unreachable.** The Telegram session lives in
  the cloud browser / Hariom's own browser. This VM has no saved
  session, no profile to reuse, and no credential to sign in with
  (and must not be given one — sign-in belongs in his browser).
- **hero-rig (`~/workspace/hero-rig/`)** drives a LOCAL vite server +
  headless Chromium over CDP. It can only render the signed-out
  landing page; it cannot reach a signed-in app state.
- **The probe harness is gone.** The viewer/responsive rounds ran a
  probe vite app (`vite.config.probe.ts` + `probe.html`) that mounted
  the app with SEEDED index data. Both files were deleted before the
  v1.2.2 build (worklog 30 Nov ~04:25 IST) and no copy exists anywhere
  in the workspace (`find` for `probe.html` / `vite.config.probe*`
  returns nothing; `git` is absent — extracted tree, `.git` excluded).
  The drivers (`probe-viewer-driver.sh`) cannot re-run as-is.
- **Existing "real" screenshots are NOT showcase shots.** Inventory:
  - `~/workspace/hcloud-viewer-evidence/shots/` — 15 PNGs, all
    360/390/411×844, dark theme, phone viewports. Files list shows
    seeded data: `College ID Card.pdf`, `Kina Chir.mp3`,
    `Dhindora (2021) Hindi 1080p…`, `photo.jpg`, `Readme.txt`,
    `dankstory-20250421-000…` — the same fixture names used across
    `src/test/*.test.ts(x)` (e.g. `webPlayback.test.ts`,
    `trackD-home-files.test.tsx`). `seedIndexToChannel` in the probe
    stub seeded that index; it is not a live Telegram read.
  - `~/workspace/hcloud-responsive-evidence/shots/` — 40+ PNGs,
    390px wide (780×1688 @2x), dark theme. Home shows the empty state
    (`0 folders · 0 files · 0 B` + onboarding card); Files shows the
    seeded `college` / `Internship` folders + `notes-2026-11-30.txt`.
    Several are pre-fix bug states (clipped header: `My F`).
  - `~/workspace/hero-rig/shots/` — landing/hero frames only, no app UI.
  - `resources/` holds icon/splash art only, no app screenshots.
  - None is 1440px desktop, none is light theme, none shows his real
    files in a signed-in session. Copying any of them into
    `public/shots/` would violate the Showcase honesty contract
    ("No mock-ups, no staged files") and the pinned tests — so none was
    copied, enhanced, or wired in.
- **Filenames.** The task brief suggested `shot-home.png` etc.; the
  code + test contract already pins `home.png`, `files-list.png`,
  `files-grid.png`, `player.png`, `share-dialog.png`. The contract
  names win — renaming would break the pinned test strings for zero
  benefit.

## 5. What T2 delivered (blocked branch)

- `public/shots/README.md` — drop-in spec + status.
- This runbook — capture spec, exact enhancement prompts (§2),
  QA checklist, swap snippet + required test update (§3).
- `Showcase.tsx` — swap comment only: pointers to this runbook and
  the README. `SHOWCASE_SHOTS` stays `[]` (no real shots exist;
  filling it now would ship five broken `<img>` tags and fail the
  pinned "no screenshot is faked" test).
- Gate: `npm run verify` + vitest re-run after the comment-only edit
  — counts in the T2 handover note (baseline vitest 1849).
