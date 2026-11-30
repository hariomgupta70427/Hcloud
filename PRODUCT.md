# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

The web app is the source of truth. Android (Capacitor 8) and Windows (Tauri v2)
wrap the same web build; they do not introduce separate design languages.

## Users

[Confirmed from owner brief] The primary user is the product owner and people like
them: technically comfortable enough to link an existing personal cloud account,
but expecting a calm, premium drive interface rather than a developer tool. Their
job is to upload, organise, preview, share and recover files without thinking
about infrastructure.

## Product Purpose

[Confirmed] HCloud is a personal cloud drive with no servers of its own. It uses
the user's own Telegram account as both identity and storage, spoken to directly
from the browser over MTProto (mtcute). Success means the user can treat files as
theirs, see honest sync state, and keep working across web, Android and Windows.

## Positioning

[Confirmed] The mechanism is the position: there is no HCloud account system and
no HCloud-owned storage backend. The sign-in secret and session stay on the
device. Files stream in 1 GiB logical parts, each posted as its own document, so
there is no per-file size limit to claim and no "unlimited" storage claim to make.

## Operating Context

[Confirmed] Routes open straight into `/app`; there is no landing page. Core
flows: QR or phone/2FA sign-in, browse folders, upload files/folders, preview
media, download/share, move/rename/trash, inspect sync state, recover interrupted
uploads. Native shells use safe-area insets and secure origins so WebCrypto and
workers continue to work.

## Capabilities and Constraints

[Confirmed]

- Telegram MTProto from the browser through mtcute; sessions never leave the device.
- No `VITE_` secrets; no backend we own; no GPL/AGPL dependencies.
- 1 GiB logical upload parts (`LOGICAL_PART_SIZE`); honest copy only: never say
  "unlimited", never state a per-file size limit.
- Brand is HCloud everywhere; the underlying network is named only in 1-2
  explanatory places, enforced by tests.
- Web + Capacitor Android + Tauri v2 Windows share one React tree.
- Decisions stay in pure `*View.ts` modules; TSX renders and chooses nothing.
- Existing test/copy guards must keep passing; no commits or pushes without an
  explicit owner request; HEAD `ac1d0b2` stays untouched.

## Brand Commitments

[Confirmed] Wordmark `HCloud` (capital H and C). Logo is the existing rounded
gradient tile with a cloud + up arrow, rendered by `LogoMark`. Voice: precise,
quiet, premium, never hype. Owner's standing rule: "look like a 10,000-dollar
product, and never lie in the copy." No emoji as icons.

## Evidence on Hand

[Confirmed from repo] Earlier stages A-E are green: typecheck/tests/lint/build,
licence and secret checks, Android Capacitor build, Windows Tauri `cargo check`
and debug installer. Owner rejected the incumbent UI as "-10/10" and asked for
an end-to-end premium replacement. No live Telegram reproduction of the
`IMG_0455.mp4` upload failure has been completed; the failure message and Retry
path are preserved in code. `docs/SESSION-LOG.md` is the milestone record.

No testimonials, customer logos, pricing, speed guarantees or storage claims
exist; future work must not fabricate them.

## Product Principles

1. The user's storage and session are theirs; we never proxy or inspect them.
2. Honest state beats reassuring fiction: sync, upload and share copy must match
   what actually happened.
3. The file list is the product; chrome recedes so content stays the hero.
4. One visual system across web, Android and Windows; native shells do not fork styles.
5. Every state a user can reach — loading, error, interrupted, empty, offline —
   gets a real designed treatment.

## Accessibility & Inclusion

[Confirmed from design system] Both dark and light themes are first-class,
contrast is measured, focus rings are visible, zoom stays enabled, icon-only
buttons carry labels, motion honours `prefers-reduced-motion`, and touch targets
stay comfortable on mobile/native.
