# 03 — Design System (HCloud)

**Status: FROZEN.** Sources: `_scratch/research-design.md` (78 sources opened: Drive, MEGA,
Dropbox, pCloud, OneDrive, Box, iCloud, Dribbble/Behance/Uizard/Figma galleries, Fluent /
Material 3 / HIG references). The system is restrained on purpose: HCloud is a utility
people open to find a file, not a product that needs to impress with its chrome.

## 1. Brand rule — the gradient is a logo asset, not a UI colour

The indigo→violet gradient (#6366F1→#8B5CF6) is the #1 AI tell across five independent
sources — and it is HCloud's own palette. **Contain it:** gradient appears only on the logo
tile, the Upload button, and the FAB. All progress bars, selection states, and text use flat
indigo. Violet is never a surface colour and never a text colour. This is the single most
important visual rule in the pack; violating it is what makes a screen look AI-generated.

## 2. Tokens

**One token set. The current product has three competing systems; this file replaces all of
them. Delete the old `--background`/`--primary-foreground`/`--radius` duplicate definitions
and the mockup token set in `designs/` in P2 — do not leave them in the tree.**

### Dark (default)

| Token | Value | Use |
|---|---|---|
| `--hc-bg` | #0B0D10 | App background |
| `--hc-surface` | #12151A | Cards, panels, dialogs |
| `--hc-surface-2` | #181C22 | Hover / raised |
| `--hc-border` | #23282F | Borders, dividers |
| `--hc-text` | #E8EAED | Primary text |
| `--hc-text-2` | #9AA3AD | Secondary text |
| `--hc-text-3` | #6B7280 | Tertiary / metadata |
| `--hc-accent` | #818CF8 | Accent (flat indigo, light) |
| `--hc-accent-strong` | #6366F1 | Primary action fill |
| `--hc-danger` | #F87171 | Destructive |
| `--hc-success` | #34D399 | Success |
| `--hc-warning` | #FBBF24 | Warning |

### Light

| Token | Value | Use |
|---|---|---|
| `--hc-bg` | #F7F8F9 | App background |
| `--hc-surface` | #FFFFFF | Cards, panels, dialogs |
| `--hc-surface-2` | #F0F1F3 | Hover / raised |
| `--hc-border` | #E3E6E9 | Borders, dividers |
| `--hc-text` | #111827 | Primary text |
| `--hc-text-2` | #4B5563 | Secondary text |
| `--hc-text-3` | #9CA3AF | Tertiary / metadata |
| `--hc-accent` | #4F46E5 | Accent (flat indigo) |
| `--hc-accent-strong` | #4338CA | Primary action fill |
| `--hc-danger` | #DC2626 | Destructive |
| `--hc-success` | #059669 | Success |
| `--hc-warning` | #D97706 | Warning |

### File-type tile palette (8 hues, saturation budget)

Eight hues for file-type tiles, each at **≤14% alpha fill on dark / ≤10% on light**,
with a flat icon in the hue. No hue is used for anything else. The current palette's
over-saturated tiles are a defect — the budget is the fix.

### Type

- **System stack only** — the CSP forbids webfonts, and no webfont is loaded. (The current
  `tailwind.config.ts` names Inter, which the design doc forbids; remove it.)
- Scale: 12 / 13 / 14 / 16 / 20 / 24 / 32. File names 14 medium; metadata 12 regular;
  section titles 16 semibold; screen titles 20 semibold.
- Line-height 1.4 for body, 1.2 for titles. Never Inter-700 everywhere.

### Spacing and radius

- **One radius lever:** `--hc-radius: 8px`. Cards 8, dialogs 12, buttons 8, chips 999 (pills).
- Spacing scale 4 / 8 / 12 / 16 / 24 / 32. Row height 56 (list) / 64 (touch targets ≥48dp
  on Android, 44pt on iOS-web).

### Icons

- **Lucide only.** No emoji icons, no custom icon fonts, no mixed sets. One icon per
  action, 18px in rows, 20px in the toolbar, `stroke-width: 2`.

## 3. Component inventory (10 components, each with a spec)

1. **File row** — 56px; tile (40px, hue fill + Lucide glyph) + name (14, truncated) +
   metadata line (size · modified · source chat) + hover-revealed actions (share / rename /
   move / delete) + checkbox on multi-select. Row actions are **always visible on touch**,
   hover-revealed only on fine-pointer desktop.
2. **Grid card** — thumbnail (or tile) + name + metadata; used for images/video folders.
3. **Breadcrumb** — folder path, tap-to-navigate, drag target for move.
4. **Context menu** — same actions as the row; keyboard navigable, focus-trapped.
5. **Upload queue** — per-file row: name, % + bytes + smoothed ETA, per-file pause / retry /
   cancel. Never a bare spinner. A stalled upload shows a named reason + a Resume button.
6. **Preview modal** — media player (video/audio), image, PDF, text; metadata rail on the
   right (size, source, uploaded date, hash); stream-before-download-completes; keyboard
   shortcuts (space, arrows, Esc).
7. **Share sheet** — the Dropbox one-line share row (avatar + role + permissions dropdown +
   copy link), plus expiry + optional password + "revoke". States the honest limit: a link
   works while the sender's device is online (sender-device relay) or for Telegram users.
8. **Storage meter** — "X stored" (never a fake total, never "unlimited"); quota visualisation
   at 80% / 95% only where a real cap exists.
9. **Empty states** — four distinct ones (no files yet / folder empty / trash empty /
   no results), each with a real next action (Upload / Create folder / Clear search).
10. **Skeletons** — exact-dimension skeletons with `aria-busy` + `role="status"`; no
    full-screen logo loader.

## 4. Motion

- 150–200 ms ease-out only. No bounce, no stagger, no aurora/glow animations.
- One transition per interaction. Loading = skeleton, never a spinner that replaces content.
- `prefers-reduced-motion` honoured everywhere (the current product already does this — keep it).

## 5. Screens

- **Web:** 244px sidebar / 64px topbar; list is the home view; Recents + search in the
  sidebar; Upload button top-right; storage meter at the sidebar bottom.
- **Android (Material 3):** bottom nav (Files / Recents / Shared / Settings); dynamic
  colour OFF; edge-to-edge on Android 15; ≥48dp targets; FAB for upload; bottom-sheet
  upload queue (Drive's 2025 pattern: pre-upload screen, docked progress).
- **Windows (Fluent-like Tauri, Mica):** command bar, details pane, drag-out to Explorer,
  sidebar with the same nav as web.

## 6. What to steal (from the research)

- **Drive 2025:** PDF table-of-contents + thumbnails + transcript search; video player with
  transcript; M3 Expressive connected list/grid toggle.
- **Dropbox:** the one-line share row (avatar + role + permissions + copy link); warm
  canvas, single action blue.
- **MEGA's gap (do the opposite):** MEGA's weak preview is its biggest weakness — preview
  is HCloud's first-class surface.
- **iCloud:** spacebar Quick Look; tile-based customisable home.
- **Box:** parameterised search, Recents carousel with parent-folder context.
- **Telegram Saved Messages (the baseline to beat):** no folders, only messages/hashtags/
  pinned index — HCloud's folders + global search + provenance metadata are the product.
- **Upload queue:** per-file % + bytes + smoothed ETA, per-file pause/retry — never a bare
  spinner. **Search is the primary retrieval route**, because the backend has none.

## 7. Banned anti-patterns (14 — any one is a failed review)

Purple-gradient hero · glassmorphism everywhere · card soup · emoji icons · rainbow accents ·
cyberpunk dashboard · 3-card bento rows · side-tab accent border · centred hero + eyebrow pill ·
untouched shadcn defaults · neon glow / aurora · fake substance (faux depth, fake glass) ·
bounce / stagger animations · Inter-700 everywhere.

## 8. Accessibility (keep what the current product already does well)

`aria-*` labelling, `role="alert"`/`alertdialog`, focus-visible outlines, pinch-zoom kept
(WCAG 1.4.4), reduced-motion honoured. Add: real dialogs (focus trap, `aria-modal`), visible
row actions on touch, and plain-language error text (no stage names + URLs).
