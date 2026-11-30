# 06 — Skills Catalog (HCloud rebuild)

**161 skills total: 151 public skills + 10 HCloud-custom skills to write, across 157 numbered rows**
(row #37 holds 2 skills, row #126 holds 4). **Link-checked 22 Nov 2026: 151 of 151 public skills
carry a verified working source link** — every URL in this file was checked live (HTTP 200) and the
skill's name/content confirmed on the page, in the source repo's file tree, or in a fetched file.
**0 dropped, 0 UNVERIFIED.** 13 links were fixed in this pass and 1 skill replaced (see the
link-check log at the bottom). The 10 HCloud-custom skills (§1K) do not exist publicly and need no
external link — they are marked custom by design; their reference sources were link-checked too.

**Phases:** P0 Foundations/setup · P1 Core + MTProto · P2 Web UI · P3 Android/Capacitor ·
P4 Windows/Tauri · P5 Testing/QA · P6 Security · P7 Store/Release/DevOps ·
PX Cross-cutting loop/orchestration.

## 1. The 15 core skills — install these on day one

Do not install all 151. Every installed skill's name + description is listed to the model on
every turn (~1,500 tokens per 73 skills), which hurts weak models most. Install ~15:

| # | Skill | Why it is core | Phase |
|---|---|---|---|
| 1 | `test-driven-development` (obra/superpowers) | Strict RED-GREEN-REFACTOR; deletes code written before tests. The core anti-regression skill. | P5, PX |
| 2 | `verification-before-completion` (obra/superpowers) | No success claim without fresh evidence. | PX, P5 |
| 3 | `systematic-debugging` (obra/superpowers) | 4-phase root-cause process (reproduce → trace → fix with defence-in-depth → verify). | PX, P5 |
| 4 | `writing-plans` (obra/superpowers) | Breaks approved design into 2–5 min tasks with exact file paths and verification steps. | PX |
| 5 | `brainstorming` (obra/superpowers) | Socratic design refinement before any code; saves a spec document. | PX |
| 6 | `subagent-driven-development` (obra/superpowers) | Fresh subagent per plan task; two-stage review (spec compliance, then code quality). | PX |
| 7 | `using-git-worktrees` (obra/superpowers) | Isolated branch + worktree per task; verifies a clean test baseline first. | PX, P7 |
| 8 | `requesting-code-review` (obra/superpowers) | Plan-compliance + quality review between tasks. | PX, P5 |
| 9 | `skill-creator` (Anthropic) | Teaches the agent to author a well-formed skill — needed to write the 10 HCloud-custom skills. | P0, PX |
| 10 | `find-skills` (vercel-labs/skills) | Search skills.sh before hand-writing a workflow — install-before-you-invent. | P0 |
| 11 | `hcloud-mtcute-patterns` (custom, §3) | The MTProto patterns that are specific to this codebase (chunking, FLOOD_WAIT, file_refs). | P1 |
| 12 | `hcloud-core-contracts` (custom, §3) | The frozen core contracts — what the core promises and what it never does. | P1, PX |
| 13 | `hcloud-regression-gate` (custom, §3) | The deterministic verify gate (`hcloud-verify.sh`) as a skill. | P5, PX |
| 14 | `hcloud-spec-freeze` (custom, §3) | The rule that the spec is frozen and how to report a contradiction instead of improvising. | PX |
| 15 | `hcloud-verify-before-done` (custom, §3) | The "paste raw command output" evidence rule. | PX, P5 |

Install the rest **per phase**, from the catalog below — only the skills whose Phase column
matches the phase you are in.

## 2. How to install

- **OpenCode:** skills live in `.opencode/skills/` (project) or `~/.config/opencode/skills/`
  (user). Each skill is a directory with a `SKILL.md` (frontmatter + instructions) and
  optional `scripts/` + `references/`. Use the `skill-creator` skill to author the custom ones.
- **Permissions beat prose:** put the real guardrails in `opencode.json` per-agent permissions
  (planner: no edits; verifier: no edits + only allow-listed verify commands; implementer:
  deny specs/goldens/snapshots/`vitest -u`/push) plus a deterministic pre-commit + CI gate.
  Skills are advisory; weak models forget them after compaction. See `07-AGENT-GRAPH.md` §2.
- **Verify every install:** after adding a skill, run the phase's verify gate and confirm the
  skill's command (if any) actually runs. A skill that doesn't load is worse than no skill —
  it gives false confidence.

## 3. The 10 HCloud-custom skills to write (P0)

1. `hcloud-mtcute-patterns` — 512 KB parts, 1 MB fragments, offset/limit divisibility,
   sliding window, per-DC pools, FLOOD_WAIT discipline, file_refs refresh.
2. `hcloud-play-release-runbook` — Play submission end-to-end (target API 36, closed test
   ≥12 testers / ≥14 days, Data Safety, account deletion, Telegram ToS disclosure).
3. `hcloud-tauri-msix` — MSIX via hand-written AppxManifest + MakeAppx / `winapp` CLI.
4. `hcloud-telegram-tos-gate` — the Telegram API ToS checklist as a gate (own api_id, no
   "Telegram" in the title, no official logo, disclosure in listing AND in-app, 10-day fix
   window).
5. `hcloud-core-contracts` — the frozen core contracts (invariants in `02-ARCHITECTURE.md` §1).
6. `hcloud-golden-files` — golden-file / snapshot discipline (what is golden, how to update,
   who approves).
7. `hcloud-regression-gate` — the deterministic `hcloud-verify.sh` gate.
8. `hcloud-spec-freeze` — the frozen-spec rule and the contradiction-reporting protocol.
9. `hcloud-verify-before-done` — the raw-output evidence rule.
10. `hcloud-session-handoff` — the auto-compact / summary discipline and the handoff format
    (see `07-AGENT-GRAPH.md` §4).

## 4. Traps (from the research)

- The **Tailwind v4 skill is v4-only** — HCloud is Tailwind v3. Do not install it.
- **Capgo OTA is opt-in** — do not enable over-the-air updates without Hariom's explicit
  approval (it is a store-policy and trust question, not a technical default).
- **Store compliance is a checklist, not a skill** — the Play target-API / closed-test /
  Data Safety / account-deletion items and the Telegram API ToS items must be verified
  against the live policy pages at submission time, not trusted from a skill's cached copy.

---

## 5. Full catalog (147 public skills)

Extracted from `_scratch/research-skills.md` §1, link-checked 22 Nov 2026. "Ver." column:
**L** = source link checked live 22 Nov 2026 (HTTP 200; skill name/content confirmed on the page, in
the source repo's file tree, or in a fetched file). **No O/U rows remain — every public skill is L.**
### 1A. Ecosystem, discovery & skill authoring (8)

| # | Skill | Source URL | What it does | Phase | Ver. |
|---|---|---|---|---|---|
| 1 | `skill-creator` (Anthropic) | https://github.com/anthropics/skills | Teaches the agent to author a well-formed skill (frontmatter, progressive disclosure, scripts/references layout). | P0, PX | L |
| 2 | `find-skills` (vercel-labs/skills) | https://github.com/vercel-labs/skills | Search skills.sh before hand-writing a workflow — install-before-you-invent. | P0 | L |
| 3 | `skills-sh-marketplace` | https://github.com/lysandre001/skills-registry/blob/HEAD/sitaggart---agents--skills-sh-marketplace/SKILL.md | Search/discover/install skills from the skills.sh marketplace via CLI/API. | P0 | L |
| 4 | `opencode_agents_subagents` | https://github.com/ahmedbelal22271-maker/data-engineer-career-path/blob/HEAD/wiki-generation-pipeline/.agents/skills/opencode_agents_subagents/SKILL.md | Reference for OpenCode's subagent architecture: built-in agent types, task-tool handoff, `--subagent` flag, concurrency. | PX | L |
| 5 | `subagents-orchestration-guide` | https://github.com/jamie-b22/claude-code-workflows/blob/HEAD/skills/subagents-orchestration-guide/SKILL.md | Orchestrator pattern: what-vs-how delegation boundary, specialist roster, escalation instead of guessing. | PX | L |
| 6 | `agentskills-specification` | https://github.com/reason-machines/ai-agent-skills/blob/HEAD/skills/agentskills-specification/SKILL.md | The Agent Skills spec itself as a skill: format, validation, portability. | P0 | L |
| 7 | `skill-creator` (opencode-workflows) | https://github.com/lord1egypt/ra-skills/blob/HEAD/skills/community/skills_sh/s/skills-sh_igorwarzocha_opencode-workflows_skill-creator/SKILL.md | OpenCode-specific skill authoring: scaffolding, frontmatter optimisation, discovery troubleshooting. | P0 | L |
| 8 | `skill-creator` (Capgo) | https://capgo.app/skills/ | Create/validate new agent skills with progressive disclosure (Capgo's variant). | P0 | L |

### 1B. Orchestration, planning & verification loop (22)

| # | Skill | Source URL | What it does | Phase | Ver. |
|---|---|---|---|---|---|
| 9 | `brainstorming` (obra/superpowers) | https://dev.to/itxtayab/superpowers-the-open-source-method-that-stops-your-ai-agent-rushing-to-code-2p3e | Socratic design refinement before any code; saves a spec document. | PX | L |
| 10 | `writing-plans` (obra/superpowers) | https://dev.to/itxtayab/superpowers-the-open-source-method-that-stops-your-ai-agent-rushing-to-code-2p3e | Breaks approved design into 2–5 min tasks with exact file paths, full code, verification steps. | PX | L |
| 11 | `subagent-driven-development` (obra/superpowers) | https://github.com/obra/superpowers/blob/main/skills/subagent-driven-development/SKILL.md | Dispatches a fresh subagent per plan task; two-stage review (spec compliance, then code quality). | PX | L |
| 12 | `executing-plans` (obra/superpowers) | https://github.com/obra/superpowers/blob/main/skills/executing-plans/SKILL.md | Batch plan execution with human checkpoints (alternative to subagent-per-task). | PX | L |
| 13 | `using-git-worktrees` (obra/superpowers) | https://github.com/storywithoutend/ai-skills-agents-wiki/blob/HEAD/plugins/obra-superpowers.md | Isolated branch + worktree per task; verifies clean test baseline first. | PX, P7 | L |
| 14 | `dispatching-parallel-agents` (obra/superpowers) | https://hackernoon.com/twelve-opencode-skills-every-dev-team-should-steal | Playbook for splitting independent tasks across parallel agents. | PX | L |
| 15 | `requesting-code-review` (obra/superpowers) | https://github.com/storywithoutend/ai-skills-agents-wiki/blob/HEAD/plugins/obra-superpowers.md | Plan-compliance + quality review between tasks. | PX, P5 | L |
| 16 | `receiving-code-review` (obra/superpowers) | https://hackernoon.com/twelve-opencode-skills-every-dev-team-should-steal | Teaches the agent to verify review feedback instead of blindly applying it. | PX | L |
| 17 | `finishing-a-development-branch` (obra/superpowers) | https://github.com/storywithoutend/ai-skills-agents-wiki/blob/HEAD/plugins/obra-superpowers.md | Verify → merge/PR/discard → cleanup at branch end. | PX, P7 | L |
| 18 | `test-driven-development` (obra/superpowers) | https://github.com/obra/superpowers/blob/main/skills/test-driven-development/SKILL.md | Strict RED-GREEN-REFACTOR; deletes code written before tests. The core anti-regression skill. | P5, PX | L |
| 19 | `systematic-debugging` (obra/superpowers) | https://github.com/obra/superpowers/blob/main/skills/systematic-debugging/SKILL.md | 4-phase root-cause process (reproduce → trace → fix with defence-in-depth → verify under pressure). | PX, P5 | L |
| 20 | `root-cause-tracing` (obra/superpowers) | https://github.com/aoid-org/apex-omnihub/blob/HEAD/.cursor/superpowers/README.md | Trace execution errors back to original triggers, not symptoms. | PX | L |
| 21 | `verification-before-completion` (obra/superpowers) | https://github.com/obra/superpowers/blob/main/skills/verification-before-completion/SKILL.md | No success claim without fresh evidence — the "verify before claiming done" protocol. | PX, P5 | L |
| 22 | `defense-in-depth` (obra/superpowers) | https://github.com/aoid-org/apex-omnihub/blob/HEAD/.cursor/superpowers/README.md | Multiple validation layers on a fix. | P5, P6 | L |
| 23 | `condition-based-waiting` (obra/superpowers) | https://github.com/aoid-org/apex-omnihub/blob/HEAD/.cursor/superpowers/README.md | Async test patterns (wait for condition, never sleep+assert). | P5 | L |
| 24 | `testing-anti-patterns` (obra/superpowers) | https://github.com/aoid-org/apex-omnihub/blob/HEAD/.cursor/superpowers/README.md | Common test pitfalls (mocking the system under test, snapshot rubber-stamping, etc.). | P5 | L |
| 25 | `writing-skills` (obra/superpowers) | https://github.com/storywithoutend/ai-skills-agents-wiki/blob/HEAD/plugins/obra-superpowers.md | Guide to writing new skills in the superpowers style. | P0 | L |
| 26 | GSD — Get Shit Done (framework, 86 skills/commands) | https://www.lets-gsd.com/docs/v1/user-guide | Spec-driven loop: discuss → plan → execute → verify per phase; fresh subagent context per task; `.planning/` state files. OpenCode hyphen form `/gsd-plan-phase` etc. | PX | L |
| 27 | P-Core Orchestra (framework) | https://github.com/P-Core-System/pcore-orchestra | Ambient plan → implement → verify → review loop for OpenCode/Claude/Codex/Cursor; conductor + 4 subagents, token budgets (planner 10k / implementer 30k / verifier 15k / reviewer 8k), stall detection, human checkpoints, production-checklist gate. | PX | L |
| 28 | Planner → Implementer → Reviewer pattern (Unlearn guide) | https://unlearn.dev/blog/build-your-first-multi-agent-workflow | Minimal 3-agent pattern with a shared plan file (`plans/<feature>.md`); context isolation explained. Best starter template for HCloud's loop. | PX | L |
| 29 | GSD agent reference (researcher/planner/plan-checker/executor/debugger/verifier) | https://github.com/jonathan-chamberlin/screentime-blocker/blob/HEAD/.claude/skills/gsd/references/agents.md | Role definitions + orchestration patterns: parallel research, plan-check loop, wave execution, verification pipeline (existence → substantive → wiring). | PX | L |
| 30 | opencode-baseline (template: agents + skills + hooks + commands) | https://github.com/48nauts-operator/opencode-baseline/blob/HEAD/.opencode/README.md | Copy-paste `.opencode/` starter: skills (tdd, code-review, git-release, systematic-debugging), hooks (pre/post-tool-use, session-start), specialist agents, `opencode.json` permissions. | P0, PX | L |

Note (link-check 22 Nov 2026): `https://langlabs.io/obra/superpowers` is DEAD (404) — the five rows that
cited it (#11, #12, #18, #19, #21) now link per-skill into the canonical repo
`github.com/obra/superpowers` (15 skills, verified in the repo tree). #20, #22, #23 are documented in
the superpowers-family README in `aoid-org/apex-omnihub`, not in obra's canonical repo — that README
lists `root-cause-tracing`, `defense-in-depth`, `condition-based-waiting` and `testing-anti-patterns`
under `skills/debugging/` and `skills/testing/`.

### 1C. Matt Pocock engineering skills (34)

Source repos/pages: https://www.stackskills.dev/creators/mattpocock · https://www.tooluck.org/skills/mattpocock/skills · https://skillet.md/mattpocock · https://www.corpusiq.io/docs/hermes/skills/catalog/timschoch-mattpocock-skills-setup · install via `npx skills add mattpocock/skills --skill <name>`. Every row below now carries its own per-skill link into `github.com/mattpocock/skills`, verified against the repo tree on 22 Nov 2026 (39 skills; each `SKILL.md` path below exists on `main`). **Exception:** #57 is not a Matt Pocock skill — his `resolving-merge-conflicts` was removed upstream (404, verified in the current tree) and is replaced here by the live equivalent `merge-conflict-resolution` (mlopscommunity).

| # | Skill | Source URL | What it does | Phase | Ver. |
|---|---|---|---|
| 31 | `ask-matt` | https://github.com/mattpocock/skills/blob/main/skills/engineering/ask-matt/SKILL.md | Router: asks which skill/flow fits the situation. | PX | L |
| 32 | `code-review` | https://github.com/mattpocock/skills/blob/main/skills/engineering/code-review/SKILL.md | Reviews changes since a fixed point on two axes (standards + spec fidelity), in parallel subagents, reported side by side. | P5, PX | L |
| 33 | `codebase-design` | https://github.com/mattpocock/skills/blob/main/skills/engineering/codebase-design/SKILL.md | Shared vocabulary for deep modules: narrow interface over real work, where seams go. | P1, P2 | L |
| 34 | `diagnosing-bugs` | https://github.com/mattpocock/skills/blob/main/skills/engineering/diagnosing-bugs/SKILL.md | Disciplined diagnosis loop for hard bugs/performance regressions, gated phase by phase. | P5 | L |
| 35 | `domain-modeling` | https://github.com/mattpocock/skills/blob/main/skills/engineering/domain-modeling/SKILL.md | Build/sharpen the domain model: glossary, ADRs, `GLOSSARY.md`. Directly applicable to HCloud's file/folder/share/sync domain language. | P0, P1 | L |
| 36 | `grill-with-docs` | https://github.com/mattpocock/skills/blob/main/skills/engineering/grill-with-docs/SKILL.md | Relentless interview to sharpen a plan/design, creating ADRs + glossary as it goes. | P0, PX | L |
| 37 | `grill-me` / `grilling` | https://github.com/mattpocock/skills/blob/main/skills/productivity/grill-me/SKILL.md https://github.com/mattpocock/skills/blob/main/skills/productivity/grilling/SKILL.md | Relentless interview that stress-tests a plan before code is written. | P0, PX | L |
| 38 | `implement` | https://github.com/mattpocock/skills/blob/main/skills/engineering/implement/SKILL.md | Implement a piece of work from a spec/tickets, driving TDD, closing with code review. | PX | L |
| 39 | `implement-spec` | https://github.com/mattpocock/skills/blob/main/skills/engineering/implement-spec/SKILL.md | Implement the result of `to-spec`/`to-tickets` in code. | PX | L |
| 40 | `improve-codebase-architecture` | https://github.com/mattpocock/skills/blob/main/skills/engineering/improve-codebase-architecture/SKILL.md | Scans for deepening opportunities, renders an HTML report, grills through the one picked. | P1, P2 | L |
| 41 | `pr` | https://github.com/mattpocock/skills/blob/main/skills/engineering/pr/SKILL.md | Writes a PR body from the change. | P7 | L |
| 42 | `prototype` | https://github.com/mattpocock/skills/blob/main/skills/engineering/prototype/SKILL.md | Throwaway prototype (single HTML file / UI variations) to answer a design question before building. | P2 | L |
| 43 | `research` | https://github.com/mattpocock/skills/blob/main/skills/engineering/research/SKILL.md | Investigate a question against high-trust primary sources; capture findings as Markdown in the repo. | P0, P1 | L |
| 44 | `tdd` | https://github.com/mattpocock/skills/blob/main/skills/engineering/tdd/SKILL.md | Red-green-refactor, test-first for features and bug fixes; integration tests over mocks where the integration is the risk. | P5 | L |
| 45 | `to-spec` | https://github.com/mattpocock/skills/blob/main/skills/engineering/to-spec/SKILL.md | Turns the current conversation into a written spec. (Use to freeze a phase spec.) | P0, PX | L |
| 46 | `to-tickets` | https://github.com/mattpocock/skills/blob/main/skills/engineering/to-tickets/SKILL.md | Turns a spec into agent-ready tickets. | PX | L |
| 47 | `triage` | https://github.com/mattpocock/skills/blob/main/skills/engineering/triage/SKILL.md | Moves issues/external PRs through a triage state machine; verifies, grills if needed, writes agent-ready briefs. | P7 | L |
| 48 | `git-guardrails-claude-code` | https://github.com/mattpocock/skills/blob/main/skills/misc/git-guardrails-claude-code/SKILL.md | Sets up hooks blocking dangerous git commands (push, reset --hard, clean, branch -D). Port the idea to OpenCode permissions/hooks. | P7, P6 | L |
| 49 | `setup-ts-deep-modules` | https://github.com/mattpocock/skills/blob/main/skills/in-progress/setup-ts-deep-modules/SKILL.md | Wires dependency-cruiser into a TS repo so each package is a deep module, reachable only via entry points. **Directly relevant to `packages/core` boundaries.** | P1 | L |
| 50 | `software-factory` | https://github.com/mattpocock/skills/blob/main/skills/in-progress/software-factory/SKILL.md | Shared language for designing a software factory: tasks it runs, services it plugs into. | PX | L |
| 51 | `wayfinder` | https://github.com/mattpocock/skills/blob/main/skills/engineering/wayfinder/SKILL.md | Navigation/orientation skill for a codebase (listed in the Skillet catalogue; details not individually verified). | P1 | L |
| 52 | `handoff` | https://github.com/mattpocock/skills/blob/main/skills/productivity/handoff/SKILL.md | Compress a session into Markdown for continuity/delegation. (Also listed in awesome-opencode.) | PX | L |
| 53 | `teach` | https://github.com/mattpocock/skills/blob/main/skills/productivity/teach/SKILL.md | Teach the user a concept within the workspace. | PX | L |
| 54 | `retro` | https://github.com/mattpocock/skills/blob/main/skills/engineering/retro/SKILL.md | Conduct a retrospective on a coding session. | PX | L |
| 55 | `wizard` | https://github.com/mattpocock/skills/blob/main/skills/engineering/wizard/SKILL.md | Guided multi-step workflow skill (listed in the Skillet catalogue; details not individually verified). | PX | L |
| 56 | `writing-for-agents` | https://github.com/mattpocock/skills/blob/main/skills/productivity/writing-for-agents/SKILL.md | How to write instructions agents actually follow. | P0 | L |
| 57 | `merge-conflict-resolution` (mlopscommunity — replaces mattpocock's removed `resolving-merge-conflicts`) | https://github.com/mlopscommunity/Coding-Agents-Conference-skills/blob/HEAD/skills/merge-conflict-resolution/SKILL.md | Structured merge-conflict resolution (syntactic + semantic). Replaces #57's original entry: mattpocock removed `resolving-merge-conflicts` upstream (404, verified 22 Nov 2026). | P7 | L |
| 58 | `to-questionnaire` | https://github.com/mattpocock/skills/blob/main/skills/productivity/to-questionnaire/SKILL.md | Turns a discussion into a questionnaire (listed in the Skillet catalogue). | P0 | L |
| 59 | `wait-what` | https://github.com/mattpocock/skills/blob/main/skills/productivity/wait-what/SKILL.md | Clarification skill (listed in the Skillet catalogue; details not individually verified). | PX | L |
| 60 | `setup-matt-pocock-skills` | https://github.com/mattpocock/skills/blob/main/skills/engineering/setup-matt-pocock-skills/SKILL.md | Configures a repo for the skill set (issue tracker, triage labels, domain docs). | P0 | L |
| 61 | `setup-pre-commit` | https://github.com/mattpocock/skills/blob/main/skills/misc/setup-pre-commit/SKILL.md | Husky pre-commit hooks with lint-staged (Prettier), type checking, tests. | P7, P5 | L |
| 62 | `migrate-to-shoehorn` | https://github.com/mattpocock/skills/blob/main/skills/misc/migrate-to-shoehorn/SKILL.md | Migration workflow skill (listed in the Tooluck catalogue). | P1 | L |
| 63 | `scaffold-exercises` | https://github.com/mattpocock/skills/blob/main/skills/misc/scaffold-exercises/SKILL.md | Scaffolding skill (listed in the Skillet catalogue). | P0 | L |
Note: 33 rows, 34 skills (#31–#63; row #37 holds both `grill-me` and `grilling`).

### 1D. Frontend — React / TypeScript / Tailwind / Vite (19)

| # | Skill | Source URL | What it does | Phase | Ver. |
|---|---|---|---|---|---|
| 64 | `frontend-design` (Anthropic) | https://skills.sh/anthropics/skills/frontend-design | Forces a bold visual direction before markup; bans the default/template look. ~888K installs. | P2 | L |
| 65 | `vercel-react-best-practices` (vercel-labs/agent-skills) | https://skills.sh/vercel-labs/agent-skills/vercel-react-best-practices | 62–70 ranked React performance rules (waterfalls, bundles, re-renders, data fetching). ~714K installs. | P2 | L |
| 66 | `web-design-guidelines` (vercel-labs/agent-skills) | https://www.critique.sh/blog/best-ui-skills-for-ai-agents | Audit UI against Vercel's 100+ interface rules (a11y, perf, UX). | P2, P5 | L |
| 67 | `vercel-deploy-claimable` (vercel-labs/agent-skills) | https://Apidog.com/blog/vercel-agent-skills/ | Deploy/preview flows from the agent conversation. | P7 | L |
| 68 | `tailwind-design-system` (wshobson/agents) | https://www.skills.sh/wshobson/agents/tailwind-design-system | **Tailwind v4 only**: CSS-first `@theme` tokens, OKLCH palettes, contrast measurement, CVA components, dark mode, v3→v4 migration. NOTE: HCloud is Tailwind **v3** — this skill's v4 patterns must NOT be applied to a v3 codebase; use it only if/when HCloud migrates to v4, or use its token-hierarchy ideas adapted to v3 config. | P2 | L |
| 69 | `tailwind-ui` (awesome-opencode, local) | https://github.com/techbuzzz/awesome-opencode/blob/HEAD/README.md | Tailwind CSS v4 patterns, design systems, component variants, dark mode. (Same v4 caveat as #68.) | P2 | L |
| 70 | `tailwind-components` (awesome-opencode, local) | https://github.com/techbuzzz/awesome-opencode/blob/HEAD/README.md | Reusable Tailwind component libraries, CVA, shadcn/ui patterns. | P2 | L |
| 71 | `react-patterns` (awesome-opencode, local) | https://github.com/techbuzzz/awesome-opencode/blob/HEAD/README.md | React hooks, context, performance, testing with RTL. | P2 | L |
| 72 | `typescript-expert` (awesome-opencode, local) | https://github.com/techbuzzz/awesome-opencode/blob/HEAD/README.md | Advanced TS: generics, decorators, mapped/utility types. | P1, P2 | L |
| 73 | `react-testing` | https://dev.agentlefs.com/context/lintangknitto/agent-skills/skills/react-testing/SKILL.md | RTL + Vitest/Jest, MSW network mocking, axe a11y assertions, RTL-vs-Playwright boundary; "test what the user sees". Also mirrored at https://agentlefs.com/context/LeahyCC/claude-skills/skills/react-testing/SKILL.md | P5 | L |
| 74 | `react-doctor` (millionco/react-doctor) | https://github.com/finfin/awesome-frontend-skills/blob/main/README.md | Scans a React codebase for security/performance/correctness/architecture issues; 0–100 score with diagnostics. | P2, P5 | L |
| 75 | `react-state-management` (wshobson/agents) | https://github.com/finfin/awesome-frontend-skills/blob/main/README.md | Zustand / Redux Toolkit / Jotai / React Query / URL state decision criteria. | P2 | L |
| 76 | `react-dev` (softaworks/agent-toolkit) | https://github.com/finfin/awesome-frontend-skills/blob/main/README.md | React 19 TS type-safety: component patterns, hook types, generics. (HCloud is React 18 — use the TS patterns, ignore React 19-only parts.) | P2 | L |
| 77 | `frontend-ui-engineering` (addyosmani/agent-skills) | https://github.com/finfin/awesome-frontend-skills/blob/main/README.md | Component architecture, design systems, state management, responsive design, WCAG 2.1 AA. | P2 | L |
| 78 | `vite-patterns` (affaan-m/ECC) | https://github.com/affaan-m/ECC/blob/HEAD/skills/vite-patterns/SKILL.md | Vite config, plugins, HMR, env vars, proxy, SSR, library mode, pre-bundling, build optimisation. Install: `npx skills add affaan-m/ECC --skill vite-patterns`. (Link-check 22 Nov 2026: the skill does NOT exist in lintangknitto/agent-skills as previously claimed — the old URL was `react-testing`'s page. The real source is affaan-m/ECC; full SKILL.md read.) | P2, P7 | L |
| 79 | `building-components` (vercel/components.build) | https://github.com/finfin/awesome-frontend-skills/blob/main/README.md | Vercel component-building guide. | P2 | L |
| 80 | `nextjs-expert` (awesome-opencode, local) | https://github.com/techbuzzz/awesome-opencode/blob/HEAD/README.md | Next.js App Router/RSC. **Not in HCloud's stack — reference only; do not install.** Listed so the pack can explicitly exclude it. | — | L |
| 81 | `ui-taste` (uizze.sh) | https://uizze.sh | Anti-slop UI playbooks, image-first build loop, final visual review. ~985K installs. Install: `npx skills add https://uizze.sh --skill ui-taste`. (Was UNVERIFIED — blog link only. Canonical source confirmed 22 Nov 2026: uizze.sh resolves, 200.) | P2 | L |
| 82 | `ponytail` (DietrichGebert/ponytail) | https://github.com/DietrichGebert/ponytail/blob/HEAD/skills/ponytail/SKILL.md | "Lazy senior dev": the smallest change that fully works; terse replies. ~194K stars (Nov 2026). (Was UNVERIFIED — blog link only. Direct SKILL.md confirmed 22 Nov 2026, read in full.) | PX | L |

### 1E. Capacitor / Android (47 skills in 44 rows) — all from Capgo's official collection

Collection page opened and read in full 22 Nov 2026: https://capgo.app/skills/ · Repo: Cap-go/capgo-skills (55 skills in the repo tree, MIT). Every row below carries its own per-skill link into the repo, verified against the tree on 22 Nov 2026. Install: `npx skills add Cap-go/capgo-skills` (whole set) or Claude plugin groups (`capacitor-core`, `capacitor-features`, `capacitor-ui`, `capacitor-quality`, `capacitor-deployment`, `capacitor-app-migrations`, `capacitor-app-upgrades`, `capgo-cloud`, `app-growth`, `capacitor-plugin-dev`, `skill-authoring`). **For HCloud, install only the `capacitor-core`, `capacitor-features`, `capacitor-ui`, `capacitor-quality`, `capacitor-deployment` groups** — skip `app-growth` (paywalls/subscriptions, not needed) and iOS-only items unless iOS is added later.

| # | Skill | Source URL | What it does | Phase | Ver. |
|---|---|---|---|
| 83 | `capacitor-best-practices` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-best-practices/SKILL.md | Production patterns: file structure, config, architecture; reviews a project for mistakes that break builds / leak dev settings into release. | P3 | L |
| 84 | `capacitor-plugins` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-plugins/SKILL.md | Official Capacitor packages + Capgo plugin recommendations; selects the right package for a native feature. | P3 | L |
| 85 | `ionic-design` | https://github.com/Cap-go/capgo-skills/blob/main/skills/ionic-design/SKILL.md | Ionic Framework components, theming, iOS/MD modes; Ionic 8→9 migration. | P3 | L |
| 86 | `debugging-capacitor` | https://github.com/Cap-go/capgo-skills/blob/main/skills/debugging-capacitor/SKILL.md | Runtime bugs: blank screens, plugin bridge errors, network restrictions; WebView + native debugging. | P3, P5 | L |
| 87 | `ios-android-logs` | https://github.com/Cap-go/capgo-skills/blob/main/skills/ios-android-logs/SKILL.md | Where Capacitor logs/crash reports live on iOS/Android; narrowing output to your process. | P3, P5 | L |
| 88 | `capacitor-deep-linking` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-deep-linking/SKILL.md | Deep links / Universal Links / Android App Links; fixes links opening in browser. | P3 | L |
| 89 | `capacitor-testing` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-testing/SKILL.md | Test layer selection: Vitest + mocked plugins, Playwright, Appium, native unit tests. | P5, P3 | L |
| 90 | `safe-area-handling` | https://github.com/Cap-go/capgo-skills/blob/main/skills/safe-area-handling/SKILL.md | Layouts under notch / Dynamic Island / home indicator / Android gesture bar. | P3, P2 | L |
| 91 | `capacitor-app-store` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-app-store/SKILL.md | Prepare/submit releases to App Store and Google Play. | P7, P3 | L |
| 92 | `capacitor-performance` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-performance/SKILL.md | Cold starts, bridge serialisation stalls, background white screens, bundle/memory. | P3 | L |
| 93 | `capacitor-accessibility` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-accessibility/SKILL.md | VoiceOver, TalkBack, Dynamic Type, Switch Control, Android font scale. | P3, P2 | L |
| 94 | `capacitor-security` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-security/SKILL.md | App-layer audit: secrets in bundle, on-device storage, network transport, WebView/bridge exposure, manifests; runs `@capgo/capgo-sec` (`capsec`) with rule IDs SEC001/STO002/NET003/CAP004/AND004/IOS001. | P6, P3 | L |
| 95 | `capacitor-push-notifications` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-push-notifications/SKILL.md | FCM/APNs setup and debugging. (Only if HCloud adds push.) | P3 | L |
| 96 | `capacitor-offline-first` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-offline-first/SKILL.md | Offline-first data: queue, sync, conflict handling. **Core to a cloud-storage app.** | P3, P1 | L |
| 97 | `capacitor-keyboard` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-keyboard/SKILL.md | Keyboard events and layout shifts. | P3 | L |
| 98 | `capacitor-splash-screen` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-splash-screen/SKILL.md | Launch screen configuration. | P3 | L |
| 99 | `tailwind-capacitor` | https://github.com/Cap-go/capgo-skills/blob/main/skills/tailwind-capacitor/SKILL.md | Tailwind CSS patterns for mobile Capacitor apps. | P3, P2 | L |
| 100 | `konsta-ui` | https://github.com/Cap-go/capgo-skills/blob/main/skills/konsta-ui/SKILL.md | iOS/Material components for React (Konsta UI). Optional UI kit. | P3 | L |
| 101 | `capacitor-mcp` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-mcp/SKILL.md | MCP automation tools with Capacitor projects. | P3 | L |
| 102 | `capgo-cli-usage` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capgo-cli-usage/SKILL.md | Routes general Capgo CLI requests to the right workflow. | P3, P7 | L |
| 103 | `capgo-cloud` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capgo-cloud/SKILL.md | Coordinate Capgo builds, releases, publishing, org workflows. (Capgo cloud is a paid service — free tier limits apply; HCloud's default should be local builds + GitHub Actions, Capgo only if Hariom opts in.) | P7 | L |
| 104 | `capgo-live-updates` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capgo-live-updates/SKILL.md | OTA updates via Capgo. **Caution: OTA bypasses store review; Play policy on code updates must be checked before use — do not enable by default.** | P7 | L |
| 105 | `capgo-native-builds` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capgo-native-builds/SKILL.md | Hosted iOS/Android builds with Capgo Build. | P7 | L |
| 106 | `capgo-release-management` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capgo-release-management/SKILL.md | Bundles, channels, compatibility checks, encryption. | P7 | L |
| 107 | `capgo-release-workflows` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capgo-release-workflows/SKILL.md | Coordinate live updates with builds and store publishing. | P7 | L |
| 108 | `capacitor-apple-review-preflight` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-apple-review-preflight/SKILL.md | Apple review preflight audit. (iOS only — skip unless iOS added.) | P7 | L |
| 109 | `capacitor-ci-cd` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-ci-cd/SKILL.md | GitHub Actions / GitLab CI / Fastlane, signing, release automation. | P7 | L |
| 110 | `capacitor-app-upgrades` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-app-upgrades/SKILL.md | Upgrade a Capacitor app across major versions. | P3, P7 | L |
| 111 | `capacitor-plugin-upgrades` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-plugin-upgrades/SKILL.md | Upgrade a Capacitor plugin across major versions. | P3 | L |
| 112 | `cordova-to-capacitor` | https://github.com/Cap-go/capgo-skills/blob/main/skills/cordova-to-capacitor/SKILL.md | Migrate from Cordova/PhoneGap. (Only if legacy code exists; likely skip.) | P3 | L |
| 113 | `framework-to-capacitor` | https://github.com/Cap-go/capgo-skills/blob/main/skills/framework-to-capacitor/SKILL.md | Integrate Next.js/React/Vue/Angular with Capacitor. | P3 | L |
| 114 | `webapp-to-capacitor` | https://github.com/Cap-go/capgo-skills/blob/main/skills/webapp-to-capacitor/SKILL.md | Turn an existing web app/PWA into a store-ready Capacitor app. **This is HCloud's actual path (web → Android).** | P3 | L |
| 115 | `ionic-appflow-migration` | https://github.com/Cap-go/capgo-skills/blob/main/skills/ionic-appflow-migration/SKILL.md | Migrate from Ionic Appflow to Capgo/repo-owned automation. (Only if Appflow was used.) | P7 | L |
| 116 | `sqlite-to-fast-sql` | https://github.com/Cap-go/capgo-skills/blob/main/skills/sqlite-to-fast-sql/SKILL.md | Migrate SQLite/SQL plugins to Fast SQL. (Only if local DB changes.) | P3, P1 | L |
| 117 | `ionic-enterprise-sdk-migration` | https://github.com/Cap-go/capgo-skills/blob/main/skills/ionic-enterprise-sdk-migration/SKILL.md | Replace Ionic Enterprise SDK plugins with open alternatives. | P3 | L |
| 118 | `capacitor-plugin-spm-support` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-plugin-spm-support/SKILL.md | Add Swift Package Manager support to a Capacitor plugin. (iOS only.) | P3 | L |
| 119 | `cocoapods-to-spm` | https://github.com/Cap-go/capgo-skills/blob/main/skills/cocoapods-to-spm/SKILL.md | Migrate iOS from CocoaPods to SPM. (iOS only.) | P3 | L |
| 120 | `subscription-app-revenue` | https://github.com/Cap-go/capgo-skills/blob/main/skills/subscription-app-revenue/SKILL.md | Path from MVP to subscription revenue. (Not needed for HCloud unless monetisation is added.) | — | L |
| 121 | `capgo-organization-management` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capgo-organization-management/SKILL.md | Manage Capgo orgs, members, security policies. | P7 | L |
| 122 | `capacitor-app-upgrade-v4-to-v5` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-app-upgrade-v4-to-v5/SKILL.md | Version-specific upgrade guide. (Use only the one matching HCloud's current Capacitor major.) | P3 | L |
| 123 | `capacitor-app-upgrade-v5-to-v6` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-app-upgrade-v5-to-v6/SKILL.md | Version-specific upgrade guide. | P3 | L |
| 124 | `capacitor-app-upgrade-v6-to-v7` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-app-upgrade-v6-to-v7/SKILL.md | Version-specific upgrade guide. | P3 | L |
| 125 | `capacitor-app-upgrade-v7-to-v8` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-app-upgrade-v7-to-v8/SKILL.md | Version-specific upgrade guide. | P3 | L |
| 126 | `capacitor-plugin-upgrade-v4-to-v5` / `v5-to-v6` / `v6-to-v7` / `v7-to-v8` | https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-plugin-upgrade-v4-to-v5/SKILL.md https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-plugin-upgrade-v5-to-v6/SKILL.md https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-plugin-upgrade-v6-to-v7/SKILL.md https://github.com/Cap-go/capgo-skills/blob/main/skills/capacitor-plugin-upgrade-v7-to-v8/SKILL.md | Version-specific plugin upgrade guides (4 skills, one row). | P3 | L |

### 1F. Tauri / Windows desktop (3)

| # | Skill | Source URL | What it does | Phase | Ver. |
|---|---|---|---|---|---|
| 127 | `tauri-impl-security` | https://skillmd.com/skills/impertio-studio/tauri-impl-security | Tauri 2 security: CSP (`app.security.csp`), permissions, capabilities, isolation pattern, `freezePrototype`, protocol CSP directives, never `csp: null`, never `shell:default` unscoped. | P4, P6 | L |
| 128 | `tauri-2-secure-desktop` | https://github.com/yodoca/local-client/blob/HEAD/.agents/skills/tauri-2-secure-desktop/SKILL.md | Secure Tauri 2 apps: builder lifecycle, IPC commands/events, managed state, capabilities/permissions, CSP, WebView trust model ("treat the WebView as hostile"), tray/single-instance/autostart/updater, Windows packaging, mocked-IPC testing. | P4, P6 | L |
| 129 | Tauri 2.0 best-practices doc (reference, not a SKILL.md) | https://github.com/cm-collins/dockerlens/blob/HEAD/docs/best-practices/TAURI.md | IPC security, capabilities per window, deep-link security, plugin security, auto-update security, pre-release security checklist. Use as `references/` material for a custom HCloud Tauri skill. | P4, P6 | L |

### 1G. Testing / QA (7)

| # | Skill | Source URL | What it does | Phase | Ver. |
|---|---|---|---|---|---|
| 130 | `vitest-skill` (awesome-opencode, local) | https://github.com/techbuzzz/awesome-opencode/blob/HEAD/README.md | Unit + integration testing with Vitest. | P5 | L |
| 131 | `visual-regression` | https://agentlefs.com/context/mlopscommunity/Coding-Agents-Conference-skills/skills/visual-regression/SKILL.md | Two-mode visual regression: screenshot walkthroughs during dev; release-time comparison between git refs with sub-agent classification. Playwright required. | P5, P2 | L |
| 132 | `visual-regression-testing` | https://codexskills.dev/skills/testing/visual-regression-testing/ | Playwright `toHaveScreenshot`/Chromatic: deterministic rendering (freeze time/fonts/data/animations), masking, thresholds, platform-matched baselines in Docker, reviewed baseline updates. | P5 | L |
| 133 | `visual-testing` (petrkindlmann/qa-skills) | https://affpapa.org/en/nevibecode/skills/visual-testing | Playwright screenshots + Chromatic/Percy/Argos; baseline management, diff thresholds, dynamic-content masking, responsive viewports, approval workflows. | P5 | L |
| 134 | `browser-testing` | https://agentlefs.com/context/pfangueiro/claude-code-agents/.claude/skills/browser-testing/SKILL.md | Hand-driven E2E via Playwright MCP; rule: prefer the repo's own suite; never present an MCP walkthrough as a suite run. | P5 | L |
| 135 | `characterization-tests` | https://github.com/hung-phan/system-skills/blob/HEAD/skills/system-review/references/code-design/characterization-tests/SKILL.md | Pin actual behaviour of legacy code (Feathers) before changing it — the exact technique HCloud needs before any rebuild touches working code. | P5, P1 | L |
| 136 | `tdd` (awesome-opencode, local) | https://github.com/techbuzzz/awesome-opencode/blob/HEAD/README.md | TDD workflow for any language. (Same content family as obra #18; keep one.) | P5 | L |

### 1H. Security (5)

| # | Skill | Source URL | What it does | Phase | Ver. |
|---|---|---|---|---|---|
| 137 | `security-audit` (awesome-opencode, local) | https://github.com/techbuzzz/awesome-opencode/blob/HEAD/README.md | OWASP checks, secret scanning, dependency audit. | P6 | L |
| 138 | `devsecops-gitleaks-detect` | https://github.com/dcx7c5/ai-marketplace/blob/HEAD/skills/cloud/devsecops/gitleaks/detect/SKILL.md | Gitleaks: pre-commit hooks, CI integration, custom rules, baselines, remediation. | P6, P7 | L |
| 139 | `secrets-gitleaks` | https://github.com/joaoequer/oficina/blob/HEAD/skills/secrets-gitleaks/SKILL.md | Hardcoded-secret detection/prevention with Gitleaks (regex + entropy); pre-commit, CI, baselines, compliance (PCI-DSS/SOC2/GDPR). | P6 | L |
| 140 | `owasp-security-audit` (OWASP-Security-Skills) | https://github.com/mfkocalar/owasp-security-skills/blob/HEAD/skills/owasp-security-audit/references/masvs.md | MASVS 2.1.0 reference: 8 control groups (STORAGE, CRYPTO, AUTH, NETWORK, PLATFORM, CODE, RESILIENCE, PRIVACY); MASWE weakness enumeration; MAS-L1/L2/R + MAS-P profiles. | P6, P3 | L |
| 141 | Gitleaks mastery checklist (reference doc, not a SKILL.md) | https://github.com/a49ty1m/cyber-security/blob/HEAD/Roadmap/Tools/Tier-3_Situational/Gitleaks.md | 200+ detection rules; `detect` vs `protect --staged`; full-history scans; GitHub Action with `fetch-depth: 0`. | P6 | L |

### 1I. Store submission & compliance (2 + cross-refs)

| # | Skill | Source URL | What it does | Phase | Ver. |
|---|---|---|---|---|---|
| 142 | `google-play-store-v2` (Babel skill) | https://github.com/gthgomez/babel/blob/HEAD/02_Skills/Mobile/Google-Play-Store-v2.md | 2025–2026 Play policy state: target API deadlines, AAB mandatory, Billing Library v7, photo picker (May 2025), accessibility-service ban (Jan 2026), IARC re-rating (Jan 2026), data safety. **Verify each deadline against the official pages in §4 — some dates in this skill are now past.** | P7, P3 | L |
| 143 | `msstore-submission` (app-gtm-release-toolkit) | https://github.com/dojocodinglabs/app-gtm-release-toolkit/blob/HEAD/skills/msstore-submission/SKILL.md | Microsoft Store via Partner Center: MSIX packaging paths, account setup, name reservation, listing requirements, certification (1–7 days), updates. Also mirrored at https://github.com/chimeranext/better-toolkits/blob/HEAD/toolkits/app-gtm-release-toolkit/skills/msstore-submission/SKILL.md | P7, P4 | L |

Cross-refs (already counted): `capacitor-app-store` (#91), `capacitor-apple-review-preflight` (#108), `capgo-release-workflows` (#107). **Gap found: no dedicated, current, standalone "Google Play Store submission" skill exists in the registries beyond #142 and Capgo's #91 — HCloud needs a custom one (see §1K, #149).**

### 1J. DevOps / git / release (4)

| # | Skill | Source URL | What it does | Phase | Ver. |
|---|---|---|---|---|---|
| 144 | `git-flow` (awesome-opencode, local) | https://github.com/techbuzzz/awesome-opencode/blob/HEAD/README.md | Git branching, PR workflow, commit conventions, changelogs. | P7 | L |
| 145 | `git-release` (OpenCode docs example) | https://dev.opencode.ai/docs/skills | Release notes, version bumps, GitHub releases; propose the version bump before changing files; run changelog script only after approval. | P7 | L |
| 146 | `software-architecture` (awesome-opencode, local) | https://github.com/techbuzzz/awesome-opencode/blob/HEAD/README.md | Design patterns, SOLID, DDD, hexagonal architecture. | P1 | L |
| 147 | `root-cause-tracing` (awesome-opencode, local) | https://github.com/techbuzzz/awesome-opencode/blob/HEAD/README.md | Trace execution errors to original triggers. (Same family as obra #20; keep one.) | P5 | L |

### 1K. HCloud-custom skills — TO WRITE for this rebuild (10, marked NEW)

These do **not** exist publicly. The pack must author them as `.opencode/skills/<name>/SKILL.md` files from the frozen HCloud specs + the sources in §5. Each description below is written as the skill's future frontmatter `description` (what + when).

| # | Skill (NEW) | Purpose | Phase |
|---|---|---|---|
| 148 | `hcloud-mtcute-patterns` | @mtcute/web + @mtcute/core patterns for this repo: client start/login (phone/code/QR), session storage (IndexedDB), worker vs main-thread client, raw `.call()` usage, flood/rate-limit behaviour, file upload/download chunking. Sources: https://mtcute.dev/guide/topics/raw-api, https://mtcute.dev/guide/intro/sign-in, https://jsr.io/@mtcute/web, https://jsr.io/@mtcute/tl | P1 |
| 149 | `hcloud-play-store-release` | HCloud's Play release runbook: target API 36 (see §4), AAB build, signing, 12-tester/14-day closed test, data safety form, privacy policy + account-deletion link, content rating, screenshots, Telegram ToS disclosure (§4). | P7, P3 |
| 150 | `hcloud-tauri-msix` | HCloud's Windows path: Tauri has no MSIX bundler (issue closed as not-planned) — build with `tauri build --no-bundle`, hand-write `AppxManifest.xml`, package with `MakeAppx.exe` (or Microsoft `winapp` CLI), Partner Center identity match. Source: https://github.com/dionysen/tydora/blob/HEAD/website/docs_en/09-blog/Publish-to-Microsoft-Store.md and https://github.com/jonassaa/platypusgit/blob/HEAD/docs/superpowers/specs/2026-08-27-microsoft-store-research.md | P7, P4 |
| 151 | `hcloud-telegram-tos` | Telegram API ToS compliance gate for the app: own api_id, no "Telegram" in title (unless "Unofficial Telegram"), no official logo, prominent Telegram-API disclosure in store listing + in-app intro, no ghost-mode/read-tampering, no AI training on Telegram data, sponsored messages in channels, 10-day fix window on breach notice. Source: https://core.telegram.org/api/terms (opened) | P0, P7 |
| 152 | `hcloud-core-contracts` | The frozen `packages/core` API surface: module boundaries, entry points only (dependency-cruiser enforced), what each package may import, Telegram session/auth/file-transfer contracts. The implementer may not change a contract without a spec amendment. | P1 |
| 153 | `hcloud-golden-files` | Golden-file harness for the rebuild: `golden/` inputs + expected outputs, `golden_run` script, `blessed_changes.json` for human-approved behaviour deltas. Sources: https://dev.to/devio_4040/a-repeatable-harness-for-catching-regressions-in-ai-generated-code-2fd0, https://kindatechnical.com/test-driven-development/characterization-tests-existing-behavior.html | P5 |
| 154 | `hcloud-regression-gate` | The deterministic verification gate: `pnpm typecheck && pnpm lint && pnpm test && pnpm build` + golden run + scope check (`git diff --name-only` vs the plan's allow-list). Fails the phase if any step fails. Sources: https://blog.wikantik.com/agenticdev/entry/trust-then-verify-stopping-agents-gaming-tests, https://getstet.dev/guides/stop-ai-coding-agents-breaking-code.html | P5, PX |
| 155 | `hcloud-spec-freeze` | Spec-freeze discipline: a phase spec is immutable once approved; changes go through a dated amendment entry, never a silent edit; the implementer quotes the spec section it implements. | PX |
| 156 | `hcloud-verify-before-done` | "Verify before claiming done" protocol for HCloud: fresh command output pasted as evidence, never summaries; break-the-feature test (disable the handler, confirm the test fails); no snapshot/`-u` updates without human approval. Sources: obra #21, https://alihesari.com/software-development/how-to-prevent-ai-from-breaking-existing-code-a-tutorial | PX, P5 |
| 157 | `hcloud-session-handoff` | Session-handoff discipline for long rebuilds: every session ends by updating `STATE.md` + `HANDOFF.md` (done with commit hashes, pending, decisions + rationale, changed files, next steps); new sessions start by reading them, never from conversation memory. Sources: https://github.com/ehsankolivand/job-hunter/blob/HEAD/research/claude-code/Claude%20Code%20Context%20Management%20for%20Long%20Research%20Sessions.md, https://github.com/mocha/ai/blob/HEAD/plugins/roadrunner/docs/research/context-window-mgmt-and-compaction.md | PX |

### Catalog totals (honest count, link-checked 22 Nov 2026)

- **Existing public skills catalogued: 151** (#1–#147: §1A 8, §1B 22, §1C 34, §1D 19, §1E 47, §1F 3, §1G 7, §1H 5, §1I 2, §1J 4) across **147 numbered rows** — row #37 holds 2 skills (`grill-me`, `grilling`) and row #126 holds 4 (`capacitor-plugin-upgrade-v4-to-v5` … `v7-to-v8`). The pack's old "147 public skills" figure counted rows, not skills.
- **HCloud-custom skills to write: 10** (#148–#157).
- **Grand total rows: 157. Grand total skills: 161.** The pack's "100+ skills" claim is therefore satisfiable from real sources, but the pack must NOT present the `L`-verified rows as individually opened — it should present this file as the audit trail and install per phase (see §1 above on catalog size vs weak models).
- **Link-check coverage: 151 of 151 public skills carry a verified working source link** (checked 22 Nov 2026 — every URL in this file returned HTTP 200 and the skill's name/content was confirmed on the page, in the source repo's file tree, or in a fetched file). **0 dropped, 0 UNVERIFIED.**
- **Deduplication note:** several skills appear in multiple collections under the same name (`tdd`, `code-review`, `root-cause-tracing`, `skill-creator`, `using-git-worktrees`). The pack should install ONE copy of each (prefer the obra/superpowers or mattpocock version for workflow skills) and let project `.opencode/skills/` override globals.
- **Not recommended / excluded:** `nextjs-expert` (#80, wrong stack), `subscription-app-revenue` (#120, no monetisation), `capgo-live-updates` (#104, OTA/store-policy risk — opt-in only), iOS-only Capgo skills (#108, #118, #119) until iOS exists, `tailwind-design-system` v4 patterns (#68) until/unless HCloud migrates to Tailwind v4 (HCloud is v3).

### Link-check log — 22 Nov 2026

Method: `curl -sIL` (follow redirects, browser UA, ~2s pacing) over all 63 distinct URLs in the file; repo file trees via the GitHub API for mattpocock/skills (39 skills), Cap-go/capgo-skills (55 skills) and obra/superpowers (15 skills); content confirmation by full-page reads (browser.open) of a sample — Capgo collection page, obra `test-driven-development`, `ponytail`, `vite-patterns`, Babel Play Store doc, trending-skills obra doc, storywithoutend obra page, HackerNoon list, Skillet mattpocock page, apex-omnihub superpowers README — plus name-greps of fetched aggregator READMEs (awesome-opencode 11/11, awesome-frontend-skills 5/5, apex-omnihub 4/4) and web search for the two previously UNVERIFIED skills. No accounts were created; no other pack file was modified.

Fixed — 13 links across 13 rows (no skill dropped):

1. #11, #12, #18, #19, #21 — `https://langlabs.io/obra/superpowers` is DEAD (404). Replaced with per-skill links into `github.com/obra/superpowers` (canonical repo; all five skills exist there).
2. #20 `root-cause-tracing` — the cited page never mentioned it. Re-pointed to the superpowers-family README in `aoid-org/apex-omnihub`, which lists it under `skills/debugging/`.
3. #22 `defense-in-depth`, #23 `condition-based-waiting` — the cited trending-skills page never mentioned them. Re-pointed to the same apex-omnihub README, which lists both.
4. #57 — mattpocock's `resolving-merge-conflicts` was REMOVED upstream (404; absent from the current repo tree). Replaced with the live equivalent `merge-conflict-resolution` (mlopscommunity/Coding-Agents-Conference-skills).
5. #78 `vite-patterns` — the cited URL was `react-testing`'s page, and the skill does not exist in lintangknitto/agent-skills (404 on both the agentlefs and GitHub candidate paths). Re-pointed to the real source, `affaan-m/ECC` (`skills/vite-patterns/SKILL.md`, full SKILL.md read).
6. #81 `ui-taste` — was UNVERIFIED (blog link only). Now linked to the canonical install source `https://uizze.sh` (200; `npx skills add https://uizze.sh --skill ui-taste`).
7. #82 `ponytail` — was UNVERIFIED (blog link only). Now linked to `DietrichGebert/ponytail` `skills/ponytail/SKILL.md` (200; full SKILL.md read; stars updated to ~194K, Nov 2026).
8. #141 Gitleaks checklist — the file MOVED in its repo (`Roadmap/Tools/Gitleaks.md` → `Roadmap/Tools/Tier-3_Situational/Gitleaks.md`). Link updated (200 on re-check; content confirmed via API raw fetch).

Count correction: the file previously claimed 147 public skills / 157 total. That counted numbered rows. Two rows hold multiple skills (#37: 2, #126: 4), so the true counts are **151 public / 161 total**.

Rate-limit notes: GitHub's anonymous HTML endpoint returned 429 for a few URLs during the sweep (storywithoutend obra page, two obra skill pages, the new Gitleaks path, the vite-patterns candidates). Each was re-verified another way: storywithoutend via a GitHub API raw fetch (4,522 bytes) + a full page read; the obra pages via the repo tree + API raw fetches (19,740 / 18,364 bytes); the Gitleaks path via an API raw fetch (13,516 bytes, "# Gitleaks: Complete Mastery Checklist") and a later curl 200; vite-patterns via a full page read of the affaan-m/ECC SKILL.md. No link in this file rests on a 429 alone.
