---
name: hcloud-play-store-release
description: "HCloud Google Play release runbook. Use when preparing, reviewing, or submitting the Capacitor Android AAB, closed testing, target API, signing, Data Safety, privacy/account deletion, content rating, screenshots, store listing, or Telegram disclosure; requires live policy verification and human submission approval."
---

# HCloud Play Store release

Start with `docs/STORE-ANDROID.md`, `android/app/build.gradle`, `capacitor.config.ts`, and the
Android release workflow. Treat store requirements as live external policy, not timeless facts.
At submission time verify every requirement against official Play Console and Play Policy pages.

## Preflight

- Package is `com.hcloud.app`; product name is HCloud and branding is distinct from Telegram.
- The frozen plan targets API 36, an AAB, 64-bit support, and Java 21; verify current Play deadlines.
- Only declared, necessary Android permissions are present. HCloud currently requests INTERNET only.
- Backup and device-transfer exclusions still protect the WebView Telegram auth key.
- Build web assets with `npm run build`, then `npx cap sync android`, then the release AAB.
- Signing material comes from CI secrets or a local protected keystore, never the repository.
- Run the full HCloud gate and an actual signed-AAB installation test.

## Closed test and listing

The frozen release gate requires at least 12 testers for at least 14 continuous days. Confirm the
current Play rule and retain console evidence; do not describe a draft track as completed testing.

Prepare accurate short/full descriptions, screenshots, feature graphic, content rating, app access,
ads declaration, target audience, privacy policy, and Data Safety. The listing and in-app intro must
say HCloud is an unaffiliated third-party client using Telegram's API.

## Data and deletion blockers

- `/privacy` must resolve publicly before submission and match shipped behavior.
- Data Safety must not claim client-side encryption, public sharing, or deletion behavior not shipped.
- Provide account/data deletion in-app and through a working web link, as required by current policy.
- Explain that files and account data are in the user's Telegram account, not an HCloud server.
- Keep same-account sharing and other honest limits visible in listing copy.

Never submit, publish, roll out, or charge without Hariom's explicit approval for that exact action.
Record the AAB hash, version code, policy URLs checked, evidence, and remaining blockers in the handoff.
