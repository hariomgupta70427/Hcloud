# HCloud first-run onboarding — research (29 Nov 2026)

## What the problem is

A new user signs in with Telegram and lands on Home with no introduction:
files/folders and nothing that says what HCloud is, what to do first, or
where the three things that matter live (upload, share a link, lock the
device with a PIN). The empty root state already asks for a first upload,
but only when the account is empty — and it teaches nothing about sharing
or the PIN. The user asked for something on the dashboard — a welcome, a
quick tutorial — that makes the first session feel considered and gets the
user using it immediately.

## What the evidence says

Sources: MintSaaS "How to Onboard New Users" (2027), SkillMD "Onboarding
CRO", AnnounceKit "What is an onboarding checklist?", SitePoint "21-Step
Checklist for Bulletproof Mobile User Onboarding". The four agree on the
shape; the points below are the ones that decide this design.

- **Time-to-value is the metric.** Show the core feature within 60 seconds;
  under 5 minutes from sign-up to first value is "excellent". Every step
  between sign-up and the core action is drop-off. For a drive, the
  canonical activation event is Dropbox's: **upload the first file**.
  HCloud's activation is therefore "first file uploaded", and the welcome
  must put that one tap from the welcome itself, not behind a tour.
- **Do, don't show.** Interactive beats tutorial: doing the thing beats
  learning about the thing. One goal per first session; save advanced
  features for later (progressive disclosure: day 0 core feature only).
- **Checklist pattern, done right:** 3–7 items, ordered by value and
  effort (quick win first), completion detected automatically from product
  events (manual ticking gets ignored and produces false data), every item
  deep-links into the exact screen where the action happens, a progress
  indicator, a clear finish after which the panel is removed, and a
  dismiss option — never trap the user.
- **Empty states are onboarding, not dead ends.** A good empty state
  explains what the area is for and gives one clear primary action.
  HCloud already does this for the empty root; the welcome must complement
  it, not duplicate it.
- **Tours: max 3–5 steps, dismissable at any time, never repeated for
  returning users.** A forced multi-step spotlight tour that blocks the app
  is the failure mode every source warns about (overwhelm, abandonment).
- **Mobile:** welcome the user, one idea per screen, allow skip, allow
  coming back later, show benefits not features, use images over text.

## The design chosen for HCloud

**One in-flow card at the top of Home — a welcome block + a "Get started"
checklist — never a modal, never blocking.**

1. **Welcome block (only while the account is still empty).** "Welcome to
   HCloud" in the Fraunces serif, one line of what it is ("Your Telegram
   is your cloud drive — files live in your own channel, no storage limit,
   no account beyond Telegram"), and a primary **Upload your first file**
   button that opens the file picker in one tap. A "Not now" dismiss.
   Once the first file lands the welcome block collapses away — its job is
   done — and only the checklist remains.
2. **Get started checklist — 3 items, auto-detected, deep-linked:**
   1. *Upload your first file* — done when any file exists in the account.
      Action: open the file picker.
   2. *Share a file with a link* — done when the user has created a public
      share link (the owner's public-share records in localStorage). Action:
      open the first file's details pane, where Share / public link live;
      with no files yet it falls back to the upload picker. The "link" is
      deliberately the public link: it is the only link a new user can send
      to anyone, and it is detectable synchronously and cheaply. Same-
      account Telegram shares are covered by the Shared nav view and
      produce no link.
   3. *Lock this device with a PIN* — done when a lock record exists
      (`hasLockParams`, IndexedDB, no worker). Action: open Settings, whose
      PIN section is the exact screen. The checklist re-checks when
      Settings closes.
   Progress reads "1 of 3 done". All three done → "You're all set" and the
   card is gone for good.
3. **Trash is taught, not checked.** A one-line tip under the checklist:
   deleted files sit in Trash until restored or deleted forever (no
   duration is claimed — the app states none). There is nothing to
   "complete" about Trash, so it is not a checklist item.
4. **First-run detection — sticky eligibility, persisted flag.**
   - Flag `hcloud-onboarding-v1` in localStorage: `unseen` (default) →
     `dismissed` | `done`. Corrupt storage reads as `unseen`; a refused
     write never throws.
   - Eligibility is decided **once, when the drive's totals settle**
     (the Batch 4I rule: all-zero totals are only facts once sync has
     settled — a syncing account reads as empty and would wrongly qualify
     a returning user). Eligible iff the account has 0 files and 0 folders
     at that moment and the flag is `unseen`. Once eligible it stays
     eligible until dismissed or completed, even after the first upload.
   - One session = one MTProto client per device (house rule), so a
     device-scoped flag is effectively per-account. A returning user with
     files never sees the card; a new user signing in on a device whose
     channel already has files also correctly sees nothing — they are not
     new.
   - No name is used in the greeting: the drive page has no profile
     loaded, and fetching `getMe()` for a greeting would add a network
     call for decoration. The welcome is warm without it.

## What was deliberately NOT done

- **No forced modal tour and no spotlight tour.** It blocks the app, gets
  skipped, and is fragile (element positions move). The checklist's deep
  links teach the same three actions by doing them.
- **No sample / demo files.** They would pollute the user's real Telegram
  channel — HCloud's storage IS their channel.
- **No welcome email.** HCloud has no email channel and no account beyond
  Telegram.
- **No manual ticking, no points, no badges.** Completion is detected from
  real state; the reward is the working drive, not a score.
- **No re-entry link after dismissal (v1).** Dismissed means done. The
  empty states and Settings already surface upload, share and PIN for
  anyone who wants them later.
- **No new network calls.** All three completion signals are local:
  the file list, localStorage public-share records, IndexedDB lock record.

## Design-system fit (Ink & Pine)

Warm paper card (`--hc-surface`, `--hc-border`), Fraunces serif title,
IBM Plex Sans body, pine accent (`--hc-accent`) for the done check and the
progress fill only. No lavender/pastel icon tiles, no purple, no emoji,
no generic system-sans defaults. Plain lucide glyphs inline with the
labels, exactly like the existing chips and empty states. Same
`btn-primary` / `btn-sm-ghost` buttons the page already uses. Works on
web, desktop and Android because it is shared React in FilesPage — no
shell-specific code.
