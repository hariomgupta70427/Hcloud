---
name: hcloud-telegram-tos
description: "HCloud Telegram API Terms compliance gate. Use before branding, authentication, sharing, store submission, privacy copy, AI/features using Telegram data, or release review; checks own app credentials, unaffiliated branding, disclosures, prohibited behavior, and the breach-fix window against live terms."
---

# HCloud Telegram API ToS gate

Open and follow the live terms at `https://core.telegram.org/api/terms` at every release review.
The checklist below comes from the frozen HCloud plan; the live terms win if Telegram changes them.

## Release checklist

- Use HCloud's own registered `api_id` and `api_hash`; do not copy sample credentials.
- Do not use `Telegram` in the app title except a compliant phrase such as `Unofficial Telegram`.
  HCloud's current distinct name avoids this issue.
- Do not use Telegram's official logo or imply affiliation, endorsement, or official status.
- Disclose prominently in both the store listing and in-app introduction that HCloud is a
  third-party client built on Telegram's public API and is not affiliated with Telegram.
- Do not hide read state, tamper with read receipts, or implement deceptive ghost-mode behavior.
- Do not train AI models on Telegram user data or add a feature that does so without a new review.
- Preserve Telegram-required sponsored messages behavior where it applies to channels.
- Respect user privacy, rate limits, deletion requests, and Telegram's control of its service.

## Incident response

The frozen plan records a 10-day window to fix a breach after notice. Verify the current terms,
track the notice date, assign an owner, and prioritize remediation over new feature work. Do not
claim legal compliance from this checklist alone; attach the dated policy evidence to the release.

## Review output

For every item record `pass`, `fail`, `not applicable`, or `not verified`, plus evidence. Any failed
or unverified disclosure, identity, credential, privacy, or deletion item blocks submission. Never
submit or publish without separate explicit human approval.
