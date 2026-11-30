# 09 — Frozen Decisions (HCloud rebuild)

**Status: FROZEN.** Change a decision only by editing this file first (dated amendment
entry, rationale, who approved) — never by editing code and letting the code drift. Every
decision below has a rationale and a record of what was rejected and why, so a future agent
doesn't re-litigate it.

## D1. One shared core, three thin clients

- **Decision:** all file logic lives in `packages/core` (TypeScript). Web, Android
  (Capacitor) and Windows (Tauri) are shells around it. No client re-implements file logic.
- **Rationale:** the current product's regressions came from logic living in one giant
  component and in per-client special cases. One core, one test suite, three shells.
- **Rejected:** three separate apps (triples the regression surface); a Rust core (the
  team's real code is TypeScript and the core is the part that must be understood by the
  weakest model; Rust belongs in a later native phase if the webview path proves insufficient).

## D2. MTProto user client via `@mtcute/web` (web + Capacitor + Tauri webview)

- **Decision:** `@mtcute/web` 0.32.x is the transport for all three clients. TDLib is the
  native fallback only.
- **Rationale:** it is the only maintained browser MTProto library. The Bot API caps at
  50 MB upload / 20 MB download (public endpoint); a local Bot API server is a server.
- **Rejected:** GramJS (archived 2026); teleproto (no browser build — "use a server-side
  bridge", which is a server); Pyrogram (archived 2024); MTKruto (pre-1.0, "not for
  critical projects"); Bot API (limits); a custom MTProto implementation (insane).

## D3. Telegram is the source of truth; the index is derived and rebuildable

- **Decision:** every byte lives as a Telegram message; the local index is derived from the
  oplog + Telegram and must be rebuildable from Telegram alone. The durable key is
  `(chat_id, message_id)`; file references expire and are refreshed, never stored as the key.
- **Rationale:** the current product's central promise was never proven (the §25.5 durability
  gate never ran). The rebuild proves it in P0 or admits it can't.
- **Rejected:** a local database as the source of truth (loses the "access anywhere" property
  and makes sync a lie); `file_id` as the durable key (expires).

## D4. Split-manifest large files (parts ≤ 2 GB)

- **Decision:** every file is stored as parts ≤ 2 GB with an ordered manifest
  (per-part `(chat_id, message_id)`, sizes, hashes, total hash). Files are split into
  **1 GiB logical parts** (the core's locked constant) — so a file between 1 GiB and
  2 GiB is two logical parts (two Telegram documents), not one; the earlier "≤ 2 GB is
  a single-part manifest" wording was wrong and is corrected here (core read
  2026-11-22). One logical part is 2048 protocol parts of 512 KiB, inside the
  4000-part per-document cap on a free account.
- **Rationale:** Telegram's free cap is 2 GB/file (Premium 4 GB). A 3–5 GB file cannot exist
  as one message. This is the plan-changing constraint; everything else follows from it.
- **Rejected:** "upload the whole file and hope" (impossible above 2 GB on free accounts);
  Premium-only large files (excludes the free users the product is pitched at).

## D5. Auth: Telegram login, no Firebase

- **Decision:** QR + phone/code + 2FA (SRP), in-browser. Firebase is deleted — docs, code,
  and config. Session encrypted at rest on every client.
- **Core-read note (2026-11-22):** the session-encryption half of this decision is
  still unbuilt, not current state. The session lives in mtcute's own IndexedDB store,
  unencrypted, and the app's own account-state module states PIN-derived encryption of
  the session is "Stage 2.2" — planned, not done. File content is likewise plaintext
  today (the manifest's encryption field is literally null). Nothing here changes the
  decision; it only pins the starting point: encryption is a build, not a keep.
- **Rationale:** Firebase was the old auth; it is deleted in the code and load-bearing in
  the docs. Keeping both is how the contradiction happened. Telegram login is the only auth
  that fits "no server + user's own account".
- **Rejected:** Firebase (deleted, and a server dependency); a custom username/password
  backend (a server, a schema, and the exact thing that failed before); OAuth via a third
  party (a server and a dependency).

## D6. No server of Hariom's

- **Decision:** no VPS, no backend he operates, no database he hosts. Static hosting
  (Cloudflare Pages) and an optional metadata cache (R2/D1) only; the app works if they
  disappear. The four honest breaks (push, public links, shared search index, server
  thumbnails) are cut from v1, not faked.
- **Rationale:** "no server" is the product's defining constraint and its cost model. Every
  previous attempt smuggled a server back in and then couldn't maintain it.
- **Rejected:** a Node/FastAPI backend (a server to run, secure, and pay for); Supabase
  (a backend, and its free-tier numbers are UNVERIFIED); Turso (its free tier is no longer
  listed on its live pricing page); Vercel Hobby as the platform (limits/ToS UNVERIFIED,
  and Cloudflare Pages is the plan).

## D7. Android = Capacitor 8; Windows = Tauri 2

- **Decision:** Android is Capacitor 8 (the decision doc mandates it). Windows is Tauri 2.
- **Rationale:** Capacitor reuses the web core in a WebView with native plugins (picker,
  share sheet, background upload). Tauri does the same on Windows with a smaller footprint.
- **Rejected:** Tauri for Android (the synopsis claims it; the decision doc forbids it);
  a native Kotlin Android app (a second codebase, a second regression surface);
  Flutter (a rewrite of the whole UI in a third stack for no product reason).

## D8. Sharing is Telegram-native + sender-device relay in v1

- **Decision:** share into a Telegram chat/channel the recipient can access; the recipient
  opens it in HCloud with their own account. Plus expiring, optionally password-protected
  links served from the sender's own device while it is online. No permanent public links.
- **Rationale:** the current share is same-account-only by design — the #1 audit finding.
  Permanent public links need a server; claiming them is how the synopsis overstated the
  product. The v1 design is honest about what "no server" can do.
- **Rejected:** public anonymous links (need a server); a Worker + R2 relay as the sharing
  mechanism (10 GB of R2 is not a file-sharing service; it is an optional later-phase relay).

## D9. Client-side encryption: per-file, passphrase-derived, decided by the seek test

- **Decision:** per-file encryption (AES-256-GCM per-part vs AES-CTR seekable — settled by
  the P5 seek test, because CTR preserves byte-range seeking). Key derived from the
  passphrase (Argon2id), never leaves the device. Filename encrypted in the manifest.
- **Rationale:** the store listing currently claims "encrypted at rest" for a product whose
  client-side encryption is unshipped. Encryption ships in P6, and the listing changes only
  when it does.
- **Rejected:** claiming Telegram's server-side storage as "encrypted at rest" (it is not
  the user's encryption); storing the key on a server (a server); encrypting the whole file
  as one GCM blob (breaks seeking).

## D10. Design: one token set, contained gradient, Lucide only, system fonts

- **Decision:** the single token set in `03-DESIGN-SYSTEM.md` §2 replaces all three current
  systems. The indigo→violet gradient appears only on the logo tile, the Upload button, and
  the FAB. Lucide icons only. System font stack only (CSP forbids webfonts). 150–200 ms
  ease-out motion only.
- **Rationale:** the gradient is the #1 AI tell and it is HCloud's own palette; containing it
  is the cheapest premium upgrade. Three token systems made the visuals uneditable.
- **Rejected:** a purple-gradient hero and the 14 banned anti-patterns in
  `03-DESIGN-SYSTEM.md` §7; Inter (the design doc forbids it and the CSP forbids webfonts);
  a second token system for any client.

## D11. Tests first, one phase at a time, verify before done

- **Decision:** the loop in `07-AGENT-GRAPH.md` (planner → plan checker → RED → GREEN →
  verifier → reviewer → handoff), the 12 regression rules in `05-SUPER-PROMPTS.md`, the
  deterministic `hcloud-verify.sh` gate, and the guardrail tests in `04-PLAN.md` are part of
  the product, not process decoration. NOTHING advances until the previous phase's exit
  criteria pass.
- **Rationale:** this is the mechanism that stops the next 100 attempts from making it worse.
  The model was never the main problem; the absence of this loop was.
- **Rejected:** "move fast and fix it later" (that is what the last 100 attempts did);
  weakening a check to go green (a failed gate is a finding, not a reason to lower the bar).

## D12. Store compliance is a phase, not a hope

- **Decision:** Play (target API 36; closed test ≥12 testers / ≥14 days; Data Safety that
  matches reality; account deletion in-app AND via a web link; Telegram API ToS disclosure
  in listing AND in-app) and Microsoft Store (MSIX via hand-written AppxManifest) are
  P3/P4/P7 exit criteria, verified against the live policy pages at submission time.
- **Rationale:** the audit found Data Safety answers that overclaim and a missing `/privacy`
  route — both are hard submission blockers. A Telegram-client app lives or dies on ToS
  compliance (own api_id, no "Telegram" in the title, no official logo, 10-day fix window).
- **Rejected:** submitting with the current Data Safety answers; treating store policy as
  something to "sort out later".

## Amendment log

| Date | Decision | Change | Approved by |
|---|---|---|---|
| 2026-11-22 | — | Initial freeze (this file). | — |
| 2026-11-25 | D10 / stack | **APPROVED 2026-11-25.** The UI rebuild installs only the minimal dependency set: shadcn/ui primitives as needed per phase, `sonner`, `dnd-kit`, `cmdk`, and `motion` (one motion library). KokonutUI, Vaul, Virtuoso, TanStack Table, Magic UI, React Bits, three.js and Spline are **not** approved; the phases hand-roll those surfaces on Tailwind 3 + Lucide. No other component library, icon set, or webfont. | Hariom (2026-11-25) |
| 2026-11-25 | D10 motion | **APPROVED 2026-11-25.** The frozen motion rule stands unchanged: 150–200 ms ease-out only, one transition per interaction, no stagger, no bounce, no aurora/glow. The brief's 20–50 ms stagger, 250 ms FLIP and 300 ms preview morph are **rejected**; the drop animation uses 200 ms and the preview uses the same 200 ms ceiling. `prefers-reduced-motion` still forces instant state with the final state complete. | Hariom (2026-11-25) |
| 2026-11-25 | D10 / §7 | **APPROVED 2026-11-25.** The uncommitted 2026-11-25 UI round is reverted where it violates the frozen spec: delete `AuroraCanvas` and uninstall `three`/`@types/three`; remove the row stagger; retime every animation to 150–200 ms ease-out; replace the gradient storage segment and avatar chip with flat indigo. Spec-compatible features stay: list/grid toggle, sortable headers with Kind, storage bar/legend, toasts (static, no long progress animation), trash confirmation modal. Phase 1 allow-list is widened to `src/pages/SignInPage.tsx`, `src/pages/SharePage.tsx`, `src/components/Brand.tsx`, `src/components/AuroraCanvas.tsx`, `src/pages/FilesPage.tsx`, `designs/**` and `package.json`/`package-lock.json` for this removal and the pruning. | Hariom (2026-11-25) |
