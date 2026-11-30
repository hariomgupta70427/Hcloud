# HCloud — deployment notes

HCloud is a **static SPA with no server functions**. There is nothing to
provision, no database to deploy rules to, no relay. The only configuration is
two public Telegram app identifiers.

## 1. Environment variables (the complete list)

Set these in Vercel → Project → Settings → Environment Variables:

| Variable | Why |
|---|---|
| `TELEGRAM_API_ID` | Your app's numeric api_id from [my.telegram.org/apps](https://my.telegram.org/apps) |
| `TELEGRAM_API_HASH` | Its api_hash |

Both are injected into the client bundle by `vite.config.ts` `define` **on
purpose**: browser MTProto cannot work without them, and every third-party
Telegram client ships its own. They are app identifiers, not credentials —
they grant access to no account. See `docs/ARCHITECTURE-V3.md` §14. Do NOT
move them to a secret store; do NOT "fix" their visibility.

Everything else that used to be here is deleted with its subsystem and must be
removed from the hosting provider if still set: `FIREBASE_*` (six values),
`TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `STREAM_TOKEN_SECRET`,
`ADMIN_SECRET`, `UPLOAD_SERVER_URL`, `VITE_UPLOAD_SERVER_URL`, `VITE_API_BASE_URL`.

`npm run build` fails if any of the deleted secrets (or a `VITE_`-prefixed
secret of any kind) reaches `dist/` — that is the guard that makes the list
above enforceable rather than aspirational.

## 2. Vercel setup

1. Import the repo. Framework preset: **Vite** (or "Other" with the values
   below — `vercel.json` carries everything anyway):
   - Build command: `npm run build`
   - Output directory: `dist`
2. Add the two env vars above (all environments).
3. Deploy. `vercel.json` provides:
   - SPA rewrite for all paths except `api/`, `assets/`, `hcloud-stream/`
   - Security headers on every non-API response: a strict CSP
     (`script-src 'self' 'wasm-unsafe-eval'`, `connect-src 'self'
     wss://*.web.telegram.org`, `object-src 'none'`, `frame-ancestors 'none'`),
     `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
     `Referrer-Policy: strict-origin-when-cross-origin`, HST (preload),
     `Permissions-Policy` locking camera/mic/geolocation/payment/usb off,
     COOP `same-origin-allow-popups`.

## 3. Preview / branch deploys

Every branch and PR gets a Vercel preview automatically. The preview runs the
same build, including the secret scan, so a leak fails the deploy, not just
CI.

## 4. Local production-fidelity testing

```bash
npm run build
npm run serve:csp     # serves dist/ with the exact CSP from vercel.json
```

`scripts/serve-with-production-csp.mjs` exists so gate runs (QR login,
streaming, WASM load) execute under the real policy, not a dev approximation.

## 5. Releases of native builds

Android (APK/AAB) and Windows (MSIX/exe) builds are produced by GitHub
Actions workflows on version tags and attached to GitHub Releases; the landing
page's Download section links there. No store backend, no server.
