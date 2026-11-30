---
name: hcloud-spec-freeze
description: "HCloud frozen-spec and contradiction-reporting protocol. Use for every planned or implemented phase, whenever code and docs disagree, when a requested file is outside an allow-list, or when a requirement seems ambiguous; prevents silent spec edits and improvised architecture."
---

# HCloud spec freeze

Treat `Muse/02-ARCHITECTURE.md`, `Muse/09-DECISIONS.md`, the approved phase prompt, and its
file allow-list as frozen inputs. `docs/ARCHITECTURE-V3.md` remains the current repository's
architecture record. Read all applicable sources before declaring a contradiction.

## During implementation

1. Quote the spec section and exact requirement that authorizes each behavior change.
2. Change only files in the active allow-list. If another file is necessary, stop and return the plan.
3. Do not edit frozen specs, decisions, golden files, or snapshots to match new code.
4. Do not resolve silence by inventing a feature. Make the smallest supported change or ask.
5. Keep pre-existing unrelated changes intact; never revert them as a shortcut.

## Contradiction report

Stop and report this exact structure when sources conflict:

- **Conflict:** the behavior that cannot satisfy both sources.
- **Sources:** file paths, section headings, and quoted statements.
- **Code today:** the current behavior and its test coverage.
- **Impact:** data, security, compatibility, and files affected.
- **Options:** minimal choices with a recommendation, if one is justified.
- **Blocked work:** exactly what waits for a human decision.

An amendment requires a dated entry, rationale, and human approver in the decisions document.
Code written before that approval is provisional and must not be presented as compliant.

## Naming discrepancy recorded at setup

`Muse/06-SKILLS.md` section 3 uses shorter names for two custom skills, while its detailed
catalog table uses `hcloud-play-store-release` and `hcloud-telegram-tos`. The installed skill IDs
follow the detailed table. Do not create duplicate aliases merely to hide that documentation drift.
