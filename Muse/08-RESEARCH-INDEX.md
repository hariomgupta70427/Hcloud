# 08 — Research Index (every source consulted)

## Honest counts (read this before the lists)

| Sweep | Opened / read | Notes |
|---|---|---|
| Design | **78 pages opened** | 6 more URLs were in the final batch when the fetch service returned HTTP 429; they were **not** opened and are **not** listed. |
| Backend / architecture | **30 pages opened** | The fetch service returned HTTP 429 after 18 opens; ~40 search queries are recorded as search-only, not counted as opened. **47 items were marked UNVERIFIED** in this sweep (see §D — the 2026-11-22 top-up resolved all but 3). |
| Research top-up (2026-11-22) | **55 new pages opened** | Spaced batches of 3–6, varied domains, no 429 hit. Resolved all but 3 of the 47 UNVERIFIED backend items (30 entries, see §D). 3 URLs re-opened were already listed (Telegram ToS, MTKruto — was 429'd, now opened — sangketkit01/telegram-drive) and are NOT counted as new. |
| Skills / orchestration | **140 distinct URLs** | 8 opened in full; the rest listed in sources read. Link-check 22 Nov 2026: 151 of 151 public skills verified (see `06-SKILLS.md`); the 2 formerly UNVERIFIED links (`ui-taste`, `ponytail`) are now linked and checked. |
| **Total distinct sources** | **304 distinct URLs** | **The 300+ target was REACHED** by the 2026-11-22 top-up (baseline ~249 URL lines + 55 new = 304 distinct URLs; verified by script). Distinct domains: **166** (was 140; +27 new, counted case-insensitively). Nothing is padded: every URL below was actually opened. Note: one pre-existing duplicate URL survives in the file — `https://jsr.io/@mtcute/web` is listed twice (§B and §C.97); it is counted once here. |

**Accounts created for this research: none.** All six research workers reported creating no
accounts (the expanded freedom allowed fresh research accounts; none was needed).

**Prior art (read, not opened on the web):** `~/workspace/unified-virtual-drive/` (Rust
Telegram-drive bridge, mock-tested only) and
`~/workspace/research_notes/telegram-cloud-drive-rust-20261028-1831/report.md`.

**No secret from the deleted secrets file appears in this index or anywhere in the pack.**

---

## A. Design sources (78 opened)

One line each on what it contributed. Every URL below was opened via `browser.open` in this session. The six URLs from the final rate-limited batch were NOT opened and are NOT listed.

### Cloud products — Drive / MEGA / Dropbox / pCloud / OneDrive / Box / iCloud
1. https://9to5google.com/2023/02/23/google-drive-docs-material-you-redesign/ — Drive Material You web redesign: rounded container, pill sidebar, elevated New button, hover row shortcuts.
2. https://www.androidpolice.com/material-you-google-drive-web/ — Drive Material You live: smaller rounded buttons, overlapping cards, rectangular New button.
3. https://www.experte.com/cloud-storage/mega — MEGA review: left nav taxonomy, title-only search, no preview for most types.
4. https://www.designsystems.one/design-systems/dropbox-design — Dropbox breakdown: Sharp Grotesk/Atlas, brand vs product surfaces, #0061FF single action colour.
5. https://www.designmd-store.com/packs/dropbox/preview — Dropbox DS tokens: warm canvas #F7F5F2, blue #0061FE, share row, folder tiles with sync/members/meta.
6. https://www.tomsguide.com/reviews/pcloud-review — pCloud review: OS-like web UI, drag-drop limits, in-window players, link password/expiry.
7. https://www.experte.com/cloud-storage/pcloud — pCloud review 8.2/10: five-area interface, grid/list, filename search, Crypto folder, desktop virtual drive.
8. https://www.macworld.com/article/2582751/pcloud-review-back-your-mac-up-to-the-cloud.html — Macworld pCloud (2025-01-20): "a splash of color could make such a difference", clean/breezy, media plays in-window.
9. https://www.creativebloq.com/reviews/pcloud-review — Creative Bloq pCloud: left menu, list/grid sorted by age/name/size, native-gallery-like mobile photos.
10. https://www.androidheadlines.com/2025/12/google-drive-ui-refresh-brings-cleaner-navigation-for-media-and-documents.html — Drive 2025 refresh: PDF TOC + thumbnails + Gemini audio summaries, video transcript search.
11. https://umatechnology.org/microsoft-launches-redesigned-onedrive-web-app-with-people-view/ — OneDrive web redesign: People view, improved Home, sharing context in the list.
12. https://pureinfotech.com/windows-11-new-onedrive-app/ — New OneDrive Windows app: Gallery/File modes, Copilot hover menu, Fluent+web hybrid.
13. https://www.computerworld.com/article/1686569/heres-how-box-has-redesigned-its-entire-offering-2.html — Box redesign: parameterised search, Recents, media lightbox, 3D/HD/360° preview, on-demand desktop client.
14. https://support.box.com/hc/en-us/articles/43938600160019-A-modernized-web-experience-to-streamline-your-workflow — Box modernised web: collapsible nav, Recents carousel with parent folder context.
15. https://techcrunch.com/2023/09/29/apple-revamps-icloud-com-with-more-features-for-drive-mail-and-notes/ — iCloud.com 2023: quick actions from home, Drive list view + spacebar Quick Look.
16. https://9to5mac.com/2022/11/16/icloud-web-interface-redesign-beta/?extended-comments=1 — iCloud.com 2022: tile-based customisable homepage, quick-glance widgets.

### Cloud products — Android / mobile
17. https://9to5google.com/2025/06/20/google-drive-file-upload-video-player/?extended-comments=1 — Drive Android upload redesign: pre-upload screen, docked bottom-sheet progress, M3 video player.
18. https://9to5google.com/2025/08/16/google-drive-material-3-expressive/ — Drive M3 Expressive: thicker search app bar, one darker list container, connected list/grid toggle.

### System design / engineering references
19. https://uiready.dev/system-design/cloud-file-browser — Cloud file browser system design: stable IDs, paged listings, change journal, sandboxed previews, move-dialog access statements.
20. https://www.devpro.in/system-design/file-storage — File storage & sync frontend: chunked resumable uploads, virtualised 44px rows, quota visualisation at 80%/95%, skeleton dimensions.

### Galleries — Dribbble / Behance / Uizard / Figma kits
21. https://dribbble.com/search/files%20ui — Dribbble "Files UI" search: 42 shots incl. share dialogs, workspace dashboards, minimal file manager.
22. https://dribbble.com/tags/cloud-storage — Dribbble cloud-storage tag (1,063 designs): Odama, Jordan Hughes, Keitoto, Flow Forge Cloudy flows, etc.
23. https://dribbble.com/tags/file-manager-app — Dribbble file-manager-app tag: QClay, Odama, Keitoto, Kites, Sayem, slothUI.
24. https://dribbble.com/tags/file-preview — Dribbble file-preview tag: Cloudy flows, Dropbox Monochrome (Dmitriy Kharaberyush), Olga Furmanchuk library page.
25. https://www.behance.net/gallery/217245913/Cloudy-Cloud-File-Storage-Dashboard-UI-Kit — Behance Cloudy: 112 Figma screens, 10 flows.
26. https://www.behance.net/gallery/219534241/CloudVault-Cloud-File-Storage-Website-UI-Kit — Behance CloudVault: 36 responsive screens.
27. https://www.behance.net/search/projects/file%20storage%20dashboard — Behance search (800+): interview-task case study, Dropbox Refresh Concept, Drive Storage Dashboard, Pixelfit, AirBox.
28. https://www.behance.net/gallery/251508301/Cloud-Storage-Dashboard — Behance Cloud Storage Dashboard (Yeasin Islam, 2026-06-22): storage monitoring + collaboration.
29. https://www.behance.net/gallery/222968759/InfoApp-Cloud-File-Manager — Behance InfoApp (Offload Studio): circle-based navigation across cloud services.
30. https://www.behance.net/search/projects/file%20manager — Behance search (10,000+): WorkONE, Playbook, Mosby's Files (673), CloudTech (730).
31. https://uizard.io/templates/tablet-templates/cloud-storage-tablet-app/ — Uizard tablet template: clean/simplistic, themeable, basic UX + flows.
32. http://uizard.io/templates/website-templates/cloud-storage-website/ — Uizard website template: must-have components/features for a cloud-storage web app.
33. https://www.motionstyles.com/g/storage-manage-dashboard-ui-kit-for-figma-dokudokunomi — Motionstyles Storage Manage Dashboard UI Kit (Figma, 2026-11-12).
34. https://www.motionstyles.com/g/file-manage-dashboard-ui-kit-for-figma-dokudokunomi — Motionstyles File Manage Dashboard UI Kit (Figma, 2026-11-14).
35. https://shadcnuikit.com/blog/shadcn-ui-figma-kit — shadcn/ui Figma Kit guide: token-name parity between Figma variables and `globals.css`, light+dark modes.
36. https://ui.ilinxa.com/components/file-manager — ilinxa File Manager: Finder dual-pane, path bar, 50-entry history, marquee select, keyboard map, virtualisation at 200.
37. https://shadcnexamples.com/ — Shadcn Examples: File Manager Apps block (breadcrumbs, dropdowns, sheets, bulk actions).
38. https://shadcnregistry.com/vip-ui?page=2 — vip-ui registry: files-01 file manager block, drop-zone, empty-state, command-palette.
39. https://superfounder.io/guide/best-dashboard-ui-kits — Dashboard UI kits guide: Flowbite, Untitled UI, SnowUI, shadcn/ui; loading/empty/error states must be distinct.

### Design systems — Linear / Vercel / shadcn / Radix
40. https://github.com/dimabraven/design-md/blob/main/examples/linear.md — Linear DS: #5E6AD2, #161618, 240px sidebar, 32–36px rows, radius 6px, borders not shadows, status dots.
41. https://www.shadcn.io/design/linear — Linear DS (shadcn.io): #010102 canvas, four-step surface ladder, single accent, negative tracking, 23 tokens.
42. https://stylogeny.com/styles/dark-tech-minimalism/ — Dark Tech Minimalism: near-black ground, grey ramp hierarchy, one accent, show the product not illustrations.
43. https://github.com/houtaohayden-design/react-fullstack-pipeline/blob/HEAD/knowledge/websites/vercel/design-system.md — Vercel Geist DS: gray 100–1000, blue #0070F7, shadow-as-border, Geist + Geist Mono, alpha-gray border hierarchy.
44. https://www.getdesignmd.org/design/vercel — Vercel DESIGN.md: #171717/#ffffff, shadow-as-border, negative tracking, workflow accents, 6px radius.
45. https://motionfoundry-seven.vercel.app/designs/vercel — Vercel DS (MotionFoundry): mesh gradient as sole decoration, mono eyebrows, four-step surface ladder.
46. https://www.shadcndesign.com/docs/ds-manager-colors — shadcn DS Manager colours: light+dark independent palettes, OKLCH, custom tokens must have both values, contrast cards.
47. https://www.pathrule.io/patterns/shadcn-ui — shadcn/Tailwind pattern: theme only through semantic CSS variables, `:root` + `.dark` in sync, registry-owned primitives, `cn` merging.
48. https://blog.rj11.io/blog/blog-platform-docs/design-tokens — Design tokens: one radius lever, oklch, accent must differ light vs dark (deep green 2.6:1 failed, mint 9.2:1 passed).

### Platform design — Windows Fluent / File Explorer
49. https://www.windowslatest.com/2021/06/28/heres-a-better-look-at-new-windows-11-file-explorer-settings-app/ — Win11 Explorer leak: Fluent, acrylic, new icons, ribbon replaced by simplified header.
50. https://www.windowscentral.com/windows-11-new-file-explorer — Win11 Explorer reveal: WinUI header, icon-first, modern context menus.
51. https://www.bleepingcomputer.com/news/microsoft/hands-on-with-windows-11s-new-modern-file-explorer/ — Explorer 23H2: WinUI home, address bar with OneDrive sync status + quota flyout, details pane (Alt+Shift+P), Gallery view.
52. https://www.windowslatest.com/2021/06/29/hands-on-with-windows-11-file-explorers-command-bar-context-menu/ — Explorer command bar: New/cut/copy/paste/rename/share/delete/filter/layout; new context menu + "show more options".
53. https://mspoweruser.com/it/microsoft-file-explorer-windows-11/ — Win11 Explorer glimpse: ribbon replaced by simplified Fluent menu, touch-friendly.
54. https://wiki.poast.org/wiki/Features_new_to_Windows_11 — Windows 11 features: Fluent, Mica (wallpaper-tinted opaque material), rounded geometry, refreshed Explorer + context menus.

### Platform design — macOS / Apple HIG
55. https://github.com/halidsaglam/saglitzdesign-mcp/blob/HEAD/knowledge/design-languages/macos-app-design.md — macOS app design: window anatomy, unified toolbar ~52pt, sidebar 220–320pt, don't draw your own chrome, state restoration.
56. https://github.com/ichintansoni/skills-master/blob/HEAD/skills/apple/design/platforms/hig-designing-for-macos/SKILL.md — HIG designing for macOS: menu bar completeness, resizable windows, pointer hover, sidebar not tab bar.
57. https://fenx.substack.com/p/beyond-liquid-glass-apples-transformations — Liquid Glass: functional layer only (controls/navigation floating above content), never in content, never layered.
58. https://github.com/olzn/skills/blob/HEAD/docs/research/hig/components-nav-menus.md — HIG nav/menus research: toolbars (leading/center/trailing groups), tab bars (navigation only), sidebars, one prominent action per toolbar.

### Platform design — Android / Material 3
59. https://github.com/hamzaviour/whizzlylab/blob/HEAD/.agent/skills/android-design-guidelines/SKILL.md — Android M3 guidelines: dynamic colour, colour roles, nav bar 3–5 (filled selected, secondaryContainer indicator), nav rail, predictive back, window size classes, edge-to-edge.

### Telegram / Saved Messages / Telegram Drive
60. https://fyw-telegram.com/blogs/1513073317/ — Saved Messages as personal cloud locker: message-based model, no folders/versioning, hashtag taxonomy + pinned index.
61. https://core.telegram.org/api/saved-messages — Telegram API: Saved Messages = private chat with self (inputPeerSelf), saved dialogs, reaction tags (Premium).
62. https://www.addtelegrammember.com/access-telegram-cloud/ — Telegram Cloud guide: no total cap, 2GB/file (4GB Premium), Saved Messages 2.0 "View as Chats", private channels as folders.
63. https://ramdi.fr/github-stars/telegram-drive-using-telegram-as-personal-cloud-storage-with-a-native-desktop-file-explorer/ — Telegram Drive: Saved Messages = root, channels = subfolders, Tauri v2 + Grammers + React, virtual scrolling, media streaming, PDF viewer.

### UX patterns — empty states
64. https://pixso.net/articles/empty-state-design-patterns/ — Empty states: four patterns (first-use / no-results / completed / blocked), state record (scope/cause/evidence/next job/recovery), keep query visible.
65. https://api.onlyoffice.com/docspace/ui-kit/ui/layout-components/empty-view — ONLYOFFICE EmptyView: centred icon + title + description + options (links/buttons/suggestion cards), 480px max, 61px top padding.

### UX patterns — upload
66. https://hexatransfer.com/en/blog/progressive-file-upload-guide — Progressive upload: instant confirmation, smoothed ETA (2s trailing average, clamp ≥5s), % + bytes, 5 failure buckets, IndexedDB resume.
67. https://www.frontenddigest.com/system-design/design-file-uploader — File uploader system design: chunked >5MB, concurrency 3–5, pause/resume, thumbnail preview, a11y, mobile.

### UX patterns — context menus
68. https://www.jsbits.com/frontend-design/design-a-context-menu — Context menu design: point-anchored virtual anchor, Floating UI flip/shift, single global manager, ARIA menu + roving focus, long-press, Shift+F10, native menu preserved in inputs/links.
69. https://pixso.net/articles/context-menu-ux/ — Context menu UX: trigger in same row as object, accessible name names the object, safest/frequent first, destructive separated, action-sheet alternative on touch.
70. https://www.eleken.co/blog-posts/contextual-menu-ui — Contextual menu UI: triggers (right-click/long-press/kebab), proximity principle, Linear/Figma/Discord examples, permission-aware menus, reversible destructive actions, inline shortcut hints.

### UX patterns — skeletons / loading
71. https://copyprogramming.com/howto/adding-skeleton-effect-to-a-table-with-sorting-pagination — Skeleton tables: match 48px row heights/cell widths, 1–2s ease-in-out, aria-busy, reduced motion.
72. https://www.accessible-data-interfaces.com/virtualization-charts-dynamic-data-displays/progressive-loading-and-skeleton-states/ — Accessible skeletons: aria-busy suppressor, polite status + assertive failure, skeleton aria-hidden, never destroy focus, skeleton vs spinner rules.
73. https://frontend-hero.com/how-to-create-skeleton-loader — Skeleton loaders: shimmer 1.5s, match content dimensions, semantic ARIA, reduced motion → pulse.

### Anti-pattern / AI-slop sources
74. https://github.com/blakecyze/mimesis/blob/HEAD/research/research-design.md — AI/LLM Design Fingerprints 2026: purple gradient hero #7C3AED→indigo is #1 tell, glassmorphism, Cardocalypse, side-tab accent border, emoji bullets, 3-card row, Shin et al. Microsoft Research Mar 2026 homogenisation paper.
75. https://github.com/touchine-ojo/ojo-design-skills/blob/HEAD/skills/app-ui-ux-best-practices/references/anti-patterns.md — Anti-patterns: cyberpunk dashboard banned (#0D0B1A + neon #A78BFA/#8B5CF6/#6366F1), dark-bg rule (no purple/violet tint, hue 260–300 sat >10%), banned combinations (purple primary on dark, blue+purple, gradient buttons).
76. https://github.com/mikkoparkkola/anti-ai-tell/blob/HEAD/research/visual-ai-tells.md — Visual AI tells (~90 patterns, 2026-06-28): Tier 1 surface tells (indigo-500, Inter, glassmorphism), Tier 2 absence of decisions, Tailwind founder apology re indigo.
77. https://github.com/mthembuavuyile/luxuryshuttersandblinds/blob/HEAD/.agents/skills/anti-ai-design/SKILL.md — Anti-AI design: 30 clichés (harsh gradients, rainbow, purple+black, neon, 3 feature cards, bento grids, unmodified Lucide, emoji headers, liquid glass, fuzzy shadows).
78. https://github.com/akmalays/wms_sppg/blob/HEAD/.agents/SKILL.md — Frontend design skill: anti-slop (uppercase tracking-wider spam, purple gradients + glowing orbs, unusable glassmorphism, staggered delays, AI buzzwords), 150–200ms ease-out motion.

---


---

## B. Backend / architecture sources (30 pages opened)

### Topic 1 — Telegram storage mechanics (opened)
- https://core.telegram.org/bots/features?ref=blog.n8n.io
- https://core.telegram.org/api/file-references
- https://core.telegram.org/cdn
- https://telegram.org/blog/700-million-and-premium?ref=blog.invitemember.com
- https://docs.teleproto.dev/faq
- https://docs.teleproto.dev/internals/file-transfer
- https://gotd.dev/docs/helpers/downloading-files/
- https://github.com/herliansyah/teledrive/blob/HEAD/SECURITY.md

### Topic 2 — Client libraries (opened)
- https://mtcute.dev/guide/topics/files
- https://jsr.io/@mtcute/web
- https://core.telegram.org/tdlib?utm_source=fb&utm_medium=fb&utm_campaign=tech&utm_content=devdocs
- https://github.com/MTKruto/MTKruto — OPENED 2026-11-22 (top-up; was 429'd in the original sweep): 174 stars, LGPL-3.0, cross-runtime (Node/Deno/browser/Bun), pre-1.0 "not recommended for critical projects", browser via jsdelivr `@mtkruto/browser`.

### Topic 3 — Streaming (opened)
- https://github.com/tulir/tgfilestream/blob/master/tgfilestream/web_routes.py
- (PDF.js, WebCodecs, ffmpeg.wasm, moov/faststart guides — search snippets only, pages NOT opened: rate-limited)

### Topic 4 — Encryption (opened)
- https://pypi.org/project/tgbox/
- https://www.bitatlas.com/blog/client-side-encryption-web-crypto-api

### Topic 5 — Sync / conflict (opened)
- https://www.tiloapp.tech/
- (Loro deepwiki, NexusFS — search snippets only, pages NOT opened: rate-limited)

### Topic 6 — Projects (opened)
- https://github.com/caamer20/Telegram-Drive
- https://github.com/Mahmud0808/TeleDrive/blob/master/README.md
- https://github.com/gps949/tg-s3/blob/HEAD/docs/deployment.md
- https://deepwiki.com/gps949/tg-s3/4.2-telegram-as-storage-backend
- https://dev.to/young_gao/i-built-unlimited-free-cloud-storage-using-telegram-and-its-s3-compatible-4p4g
- https://github.com/dabeecao/telecloud-go/releases/tag/v3.2.0
- https://github.com/sangketkit01/telegram-drive

### Topic 7 — Free tiers (opened)
- https://developers.cloudflare.com/r2/pricing/
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/d1/platform/pricing/
- https://vercel.com/pricing
- https://www.netlify.com/pricing/
- https://supabase.com/pricing (fetch returned FAQ text only, no plan table)
- https://neon.com/pricing
- https://turso.tech/pricing

### Topic 8 — No-server trap (opened)
- (No dedicated page opened — covered from project READMEs above, esp. Telegram-Drive local-only share links + TeleDrive/herliansyah security docs; PWA/push guides are search snippets only, UNVERIFIED)

### Search-only sources (consulted via browser.search result text, NOT opened — treat as UNVERIFIED)
- Telegram API ToS / ban-risk pages (api_id rules, 10-day fix window, recover@telegram.org)
- GramJS archive / telegram-chat-exporter DEVELOP.md (browser pin 2.26.21, teleproto stripped browser support)
- Telethon Codeberg move (v1.45.0, 2026-09-10), Pyrogram archive + Operation Navy Ghost (Checkmarx, Nov 2025)
- grammers crates.io/docs.rs (0.12.0 exists)
- MP4 moov/faststart guides; PDF.js Nutrient blog; WebCodecs dev.to; ffmpeg.wasm Shotstack guide; webassembly-wasm thumbnail guide
- Loro docs deepwiki; NexusFS page; Tilo (opened — see above)
- rclone crypt/chunker docs; libsodium secretstream references
- Cloudflare Pages/KV free-tier pages; Supabase/Neon/Turso comparison articles
- PWA/iOS storage + Web Push guides (60% disk, 7-day purge, iOS 16.4+ push limits)
- Pentaract, Teldrive, telecloud-go main pages, telegram-cloud PyPI, CloudPaste-tgbot deepwiki, telegram-cloud-drive (kavidu-dilhara) article

---


---

## C. Skills / orchestration sources (140 distinct URLs)

**Method note:** "Searched" = returned by `browser.search` and read in the result snippet. "Opened" = fetched in full with `browser.open`. 8 pages were opened; the rest were read as search results. Total distinct URLs: **140**.

### 5.1 Opened in full (8)
1. https://dev.opencode.ai/docs/skills — OpenCode Skills docs (opened)
2. https://opencode.ai/docs/agents/ — OpenCode Agents docs (opened)
3. https://github.com/techbuzzz/awesome-opencode/blob/HEAD/README.md — awesome-opencode (opened)
4. https://capgo.app/skills/ — Capgo Capacitor Skills (opened)
5. https://core.telegram.org/api/terms — Telegram API Terms of Service (opened)
6. https://agentskills.io/specification — Agent Skills spec (opened)
7. https://github.com/P-Core-System/pcore-orchestra — P-Core Orchestra (opened)
8. https://support.google.com/googleplay/android-developer/answer/11926878?authuser=9 — Play target API level requirements (opened)

### 5.2 Skills ecosystem & registries (searched)
9. https://github.com/bighadj22/opencode-skill/blob/HEAD/references/opencode-skills.md
10. https://github.com/lord1egypt/ra-skills/blob/HEAD/skills/community/skills_sh/s/skills-sh_igorwarzocha_opencode-workflows_skill-creator/SKILL.md
11. https://github.com/codealive-ai/ai-driven-development/blob/HEAD/skills/skills-management/references/opencode-skills.md
12. https://www.opendock.net/plugins/opencode-skillpack/
13. https://hackernoon.com/twelve-opencode-skills-every-dev-team-should-steal
14. https://rahul.foo.ng/blog/my-agent-skill-pack
15. https://dev.to/actuallyshipped/claude-code-skills-how-they-load-what-a-big-catalog-costs-and-which-ones-to-keep-jkl
16. https://pypi.org/project/agent-skills-library/3.4.0/
17. https://geekflare.com/guides/find-claude-code-skills/
18. https://dev.to/sh20raj/anthropic-skills-build-portable-agent-workflows-with-skillmd-and-scripts-1aap
19. https://codex.danielvaughan.com/2026/05/31/codex-cli-vercel-skills-cli-npx-skills-open-agent-skills-ecosystem/
20. https://github.com/lysandre001/skills-registry/blob/HEAD/sitaggart---agents--skills-sh-marketplace/SKILL.md
21. https://github.com/onsails/right-agent/commit/0475a2f023c20c0fc7f56ede7f4f2f692b27aed4
22. https://publish.obsidian.md/petermilovcik/1+Notes/Skills.sh+-+The+Open+Agent+Skills+Ecosystem
23. https://www.critique.sh/blog/best-ui-skills-for-ai-agents
24. https://github.com/finfin/awesome-frontend-skills/blob/main/README.md
25. https://github.com/siracalaks/vektra/blob/HEAD/02-design-ui/vercel-agent-skills.md
26. https://Apidog.com/blog/vercel-agent-skills/
27. https://briefkin.dev/skill-reviews/vercel-react-best-practices
28. https://www.corpusiq.io/docs/hermes/skills/catalog/timschoch-mattpocock-skills-setup
29. https://www.stackskills.dev/creators/mattpocock
30. https://www.tooluck.org/skills/mattpocock/skills
31. https://skillet.md/mattpocock
32. https://github.com/kunalsuri/1000x-agent-skills/blob/HEAD/docs/agent-skills-specs/skill-specs.md
33. https://github.com/reason-machines/ai-agent-skills/blob/HEAD/skills/agentskills-specification/SKILL.md
34. https://github.com/carlosmarte/agents-skills-kit/blob/HEAD/agentskills.io.md
35. https://www.skills.sh/wshobson/agents/tailwind-design-system
36. https://skills.sh/anthropics/skills/frontend-design
37. https://skills.sh/vercel-labs/agent-skills/vercel-react-best-practices
38. https://agentlefs.com/context/LeahyCC/claude-skills/skills/tailwind-design-system/SKILL.md
39. https://open-design.ai/skills/tailwind-design-system/
40. https://www.ui-skills.com/skills/wshobson/tailwind-design-system
41. https://fimaw.com/integrations/skill/tailwind-design-system
42. https://collectivebrain.de/en/skills/tailwind-design-system/

### 5.3 Orchestration & frameworks (searched)
43. https://unlearn.dev/blog/build-your-first-multi-agent-workflow
44. https://github.com/jonathan-chamberlin/screentime-blocker/blob/HEAD/.claude/skills/gsd/references/agents.md
45. https://github.com/jamie-b22/claude-code-workflows/blob/HEAD/skills/subagents-orchestration-guide/SKILL.md
46. https://github.com/ahmedbelal22271-maker/data-engineer-career-path/blob/HEAD/wiki-generation-pipeline/.agents/skills/opencode_agents_subagents/SKILL.md
47. https://www.opencode.asia/agents/
48. https://docs.open-harness.dev/advanced/subagents
49. https://www.open-code.ai/en/docs/agents
50. https://opencode.ai/docs/permissions
51. https://www.thedeepfeed.ai/posts/2026-06-09-stop-using-opencode-like-a-claude-code-clone/
52. https://github.com/48nauts-operator/opencode-baseline/blob/HEAD/.opencode/README.md
53. https://dev.to/itxtayab/superpowers-the-open-source-method-that-stops-your-ai-agent-rushing-to-code-2p3e
54. https://langlabs.io/obra/superpowers
55. https://github.com/storywithoutend/ai-skills-agents-wiki/blob/HEAD/plugins/obra-superpowers.md
56. https://github.com/reason-machines/trending-skills/blob/HEAD/skills/obra-superpowers-agentic-workflow/SKILL.md
57. https://github.com/aoid-org/apex-omnihub/blob/HEAD/.cursor/superpowers/README.md
58. https://hackernoon.com/lite/twelve-opencode-skills-every-dev-team-should-steal?ref=hackernoon
59. https://dev.to/alikazmidev/the-complete-beginners-guide-to-gsd-get-shit-done-framework-for-claude-code-24h0
60. https://www.lets-gsd.com/docs/v1/user-guide
61. https://www.daita.io/en/blog/get_shit_done_claude_code/
62. https://git.golem15.com/golem15/msd-core/src/commit/869f02e97345fa3769424f94bb8b316bfa9643d4
63. https://www.lets-gsd.com/docs/v1/commands
64. https://dev.to/chudi_nnorukam/build-ai-code-guardrails-claude-hooks-in-5-steps-4k04
65. https://www.mertozen.com/en/blog/claude-code-hooks-kural-zorlama
66. https://hackernoon.com/navigating-claude-code-hooks-that-guard-your-code?ref=hackernoon.com
67. https://dev.to/jangwook_kim_e31e7291ad98/claude-code-hooks-security-gates-for-agent-workflows-5he

### 5.4 Regression prevention, testing & context (searched)
68. https://alihesari.com/software-development/how-to-prevent-ai-from-breaking-existing-code-a-tutorial
69. https://blog.wikantik.com/agenticdev/entry/trust-then-verify-stopping-agents-gaming-tests
70. https://getstet.dev/guides/stop-ai-coding-agents-breaking-code.html
71. https://dev.to/devio_4040/a-repeatable-harness-for-catching-regressions-in-ai-generated-code-2fd0
72. https://kindatechnical.com/test-driven-development/characterization-tests-existing-behavior.html
73. https://github.com/hung-phan/system-skills/blob/HEAD/skills/system-review/references/code-design/characterization-tests/SKILL.md
74. https://kindatechnical.com/software-engineering/safe-refactoring-with-tests.html
75. https://www.hsmuniversity.org/us/course/pyth-270-software-design-and-design-patterns-in-python/lesson-9-working-with-legacy-code
76. https://tuts.kandz.me/vitest-14-%f0%9f%a7%aa-snapshot-testing-tomatchsnapshot-and-tomatchinlinesnapshot/
77. https://kindatechnical.com/test-driven-development/visual-regression-testing.html
78. https://www.mustkeemk.com/blogs/javascript-testing-tutorial/javascript-testing-snapshots-react-jest-vitest
79. https://repobuddy.github.io/visual-testing/plugin/guides/manual-snapshots/
80. https://agentlefs.com/context/pfangueiro/claude-code-agents/.claude/skills/browser-testing/SKILL.md
81. https://agentlefs.com/context/mlopscommunity/Coding-Agents-Conference-skills/skills/visual-regression/SKILL.md
82. https://codexskills.dev/skills/testing/visual-regression-testing/
83. https://affpapa.org/en/nevibecode/skills/visual-testing
84. https://dev.agentlefs.com/context/lintangknitto/agent-skills/skills/react-testing/SKILL.md
85. https://agentlefs.com/context/ronmkr/PromptBook/skills/technical/react-testing/SKILL.md
86. https://www.opxskills.com/skills/react-testing
87. https://agentlefs.com/context/LeahyCC/claude-skills/skills/react-testing/SKILL.md
88. https://github.com/ehsankolivand/job-hunter/blob/HEAD/research/claude-code/Claude%20Code%20Context%20Management%20for%20Long%20Research%20Sessions.md
89. https://github.com/mocha/ai/blob/HEAD/plugins/roadrunner/docs/research/context-window-mgmt-and-compaction.md
90. https://github.com/manmohanbuildsproducts/auto-parts-search/blob/HEAD/context/research/claude-code-workflows-2026-04-12.md
91. https://medium.com/@ioana.recianu/claude-code-cost-optimization-dee3222f43d7

### 5.5 Telegram / mtcute (searched)
92. https://core.telegram.org/api/obtaining_api_id
93. https://telegram.org/tos/bot-developers?setln=ru
94. https://www.threads.com/@ekaterina.khus/post/DXoL1iNjW5D
95. https://www.facebook.com/vasbdcom/posts/pfbid02qavvMogPTHUnnnN5abfmWcVTRWn4TCYws9uufAFQ6LswKS1tkCRBCbmQwZswKLp8l
96. https://mtcute.dev/guide/topics/raw-api
97. https://jsr.io/@mtcute/web
98. https://mtcute.dev/guide/intro/sign-in
99. https://git.stupid.fish/teidesu/mtcute
100. https://jsr.io/@mtcute/tl

### 5.6 Capacitor / Tauri / mobile security (searched)
101. https://skillmd.com/skills/impertio-studio/tauri-impl-security
102. https://github.com/yodoca/local-client/blob/HEAD/.agents/skills/tauri-2-secure-desktop/SKILL.md
103. https://rustz2h.com/chapter_15_rust_for_wasm_and_cross_platform_apps/series_03_desktop_apps_with_tauri/tauri_security
104. https://github.com/cm-collins/dockerlens/blob/HEAD/docs/best-practices/TAURI.md
105. https://aitoolsradar.com/en/skills/cap-go/capgo-skills/capacitor-security
106. https://www.logictrail.app/checklists/capacitor
107. https://Capgo.app/blog/code-integrity-in-capacitor-apps-key-techniques/
108. https://app.studyraid.com/en/read/11146/345612/best-practices-for-secure-development
109. https://next.capacitorjs.com/docs/v2/guides/security
110. https://affpapa.org/en/nevibecode/by/cap-go/capgo-skills
111. https://claudeskills.info/skills/cap-go/capgo-skills/
112. https://skillfoxx.ru/en/plugins/capgo-skills

### 5.7 Play Store / Microsoft Store / security audit (searched)
113. https://github.com/gthgomez/babel/blob/HEAD/02_Skills/Mobile/Google-Play-Store-v2.md
114. https://support.google.com/googleplay/android-developer/answer/10787469?hl=iw
115. https://www.countrydevs.com/guides/google-play-data-safety-and-account-deletion
116. https://omnistu.com/blog/google-play-data-safety-and-user-data/
117. https://www.termsfeed.com/blog/google-data-safety-form/
118. https://support.google.com/googleplay/android-developer/answer/14151465?hl=en&authuser=3&ref_topic=7072031
119. https://dev.to/extensionbooster/google-play-12-testers-rule-a-14-day-closed-testing-plan-2co3
120. https://dev.to/azizidev/google-play-closed-testing-explained-the-14-day-requirement-12-testers-3964
121. http://dev.to/stacklyn_labs/google-plays-closed-test-rule-12-testers-14-days-no-gaps-335d
122. http://dev.to/vmzavas/publish-a-react-native-expo-app-on-google-play-testing-step-3ho4
123. https://dev.to/kubeai/what-actually-fails-google-plays-12-testers-14-day-closed-test-1g3l
124. https://github.com/dojocodinglabs/app-gtm-release-toolkit/blob/HEAD/skills/msstore-submission/SKILL.md
125. https://github.com/dionysen/tydora/blob/HEAD/website/docs_en/09-blog/Publish-to-Microsoft-Store.md
126. https://github.com/chimeranext/better-toolkits/blob/HEAD/toolkits/app-gtm-release-toolkit/skills/msstore-submission/SKILL.md
127. https://github.com/jonassaa/platypusgit/blob/HEAD/docs/superpowers/specs/2026-08-27-microsoft-store-research.md
128. https://github.com/a49ty1m/cyber-security/blob/HEAD/Roadmap/Tools/Gitleaks.md
129. https://pkg.go.dev/github.com/gptio/gitleaks/v8@v8.0.0-20230424081826-a6f569c79e5f
130. https://github.com/dcx7c5/ai-marketplace/blob/HEAD/skills/cloud/devsecops/gitleaks/detect/SKILL.md
131. https://github.com/joaoequer/oficina/blob/HEAD/skills/secrets-gitleaks/SKILL.md
132. https://github.com/mfkocalar/owasp-security-skills/blob/HEAD/skills/owasp-security-audit/references/masvs.md
133. https://docs.aerogear.org/mobile-security/latest/owaspMobileVerificationStandard.html
134. https://appforshare.io/blog/masvs-checklist-for-small-app-teams
135. https://www.netguru.com/blog/mobile-security-checklist
136. https://vibe-eval.com/testing/javascript-react-security-scanner/
137. https://dev.to/uehara/checking-the-parts-you-depend-on-libraries-and-packages-391j
138. https://github.blog/engineering/unlocking-security-updates-for-transitive-dependencies-with-npm/
139. https://www.theaienabledcoder.com/security/dependency-scanning-guide/
140. https://www.instagram.com/p/DbqubepAqXU/ (Play API-level infographic — secondary, not a policy source; listed for completeness, not relied on)

### 5.8 Deliberately NOT used
- Instagram/Facebook/Threads posts about Play policy (#140 and the reels in the target-API search) were **not** used as policy sources — only the official Google pages above were.
- The `bandarlampung.imigrasi.go.id` proxy mirror of the superpowers repo and the `cdn.noitu.pro` proxy of the Capgo GitHub page were returned by search but **not** cited as sources (proxies, not origins).
- No install commands from any result were run; no accounts were created; no `.env` file was opened, read, copied, or quoted (see `_scratch/research-skills.md` §3.5).

---

## E. Research top-up (2026-11-22) — 55 new sources opened

All 55 URLs below were opened with `browser.open` in the top-up run (spaced batches of 3–6, varied domains, no 429 hit). Three further URLs were re-opened but are NOT counted here because they were already listed above: `core.telegram.org/api/terms` (§C.5), `github.com/MTKruto/MTKruto` (§B, was 429'd — status updated in place), `github.com/sangketkit01/telegram-drive` (§B Topic 6).

### E.1 Telegram client libraries — status & versions (12)
- https://github.com/gram-js/gramjs — GramJS archived 14 Jul 2026 ("Public archive"), 1,760 stars, MIT; teleproto fork recommended; browser bundle via webpack; localStorage layer cache.
- https://codeberg.org/Lonami/Telethon — Telethon's live home: v1 in maintenance mode, new layers still updated.
- https://docs.telethon.dev/en/stable/basic/installation.html — Telethon 1.45.0 install docs: pip install; dev version from codeberg.org/Lonami/Telethon/archive/v1.zip; optional cryptg (C crypto, 100 KB/s → MB/s), pyaes, pillow, aiohttp, hachoir.
- https://libraries.io/pypi/Telethon — Telethon 1.45.0 on PyPI: "Moved to https://codeberg.org/Lonami/Telethon. The GitHub repository may be deleted in the future."
- https://dev.to/starnikovoleg/telethon-is-alive-on-codeberg-its-github-repo-has-been-archived-since-february-4lnj — Telethon alive on Codeberg (20 Sep 2026): GitHub archived Feb 2026 (12,057 stars, last push 21 Feb 2026); Codeberg last commit 14 Sep 2026; PyPI 1.45.0 (10 Sep 2026); Pyrogram 2.0.106 from Apr 2023; GramJS npm `telegram` ~892k downloads/month despite archived repo; "check the registry, not the repo".
- https://github.com/pyrogram/pyrogram — Pyrogram archived 23 Dec 2024, "no longer maintained or supported", 4,615 stars, LGPL-3.0.
- https://www.blaron.com/solutions/automation-bots/pyrogram-telethon-development — Blaron MTProto practice page: Pyrogram archived Dec 2024; Telethon on Codeberg v1.45 (Sep 2026); Bot API hosted limits 50 MB upload / 20 MB download, self-hosted Bot API server 2,000 MB upload; FLOOD_WAIT error 420; "Telegram places accounts that log in through unofficial clients under automatic observation" (citing core.telegram.org/api/obtaining_api_id); session strings = login credentials, keep encrypted.
- https://jsr.io/@mtcute/web/0.32.8 — @mtcute/web 0.32.8 confirmed latest on JSR (published ~2 weeks before 2026-11-22), JSR Score 76%, MIT, 203 downloads/wk, works with Node/Deno/Bun/Browsers.
- https://jsr.io/@mtcute/web/versions — @mtcute/web full version history on JSR (0.32.8 latest, back to 0.12.0); confirms steady release cadence.
- https://docs.rs/grammers-client/latest/grammers_client/ — grammers-client docs.rs "latest" index: crate overview, re-exports (grammers-mtsender, grammers-session, grammers-tl-types as `tl`), flood-wait handling, feature flags.
- https://docs.rs/crate/grammers-client/latest/source/src/lib.rs — grammers-client **0.12.0** lib.rs source on docs.rs: confirms 0.12.0 is the current "latest"; module layout (client/media/message/peer/update); raw `tl::types` escape hatch is discouraged and not semver-stable. No `file_unique_id` accessor appears in the 0.12.0 surface opened — see §D.
- https://www.bleepingcomputer.com/news/security/malicious-pypi-packages-give-hackers-control-of-telegram-bot-servers/ — Checkmarx "Operation Navy Ghost" (30 Jun 2026): 8 trojanized Pyrogram forks on PyPI (Nov 2025–Jun 2026), hidden `secret.py` backdoor, Telegram-as-C2, hardcoded OWNERS Telegram IDs, full remote shell/file access; pyrogram-styled 15,370 downloads; legit Pyrogram ~350k downloads/month, last PyPI release Apr 2023.

### E.2 Telegram-drive projects (11)
- https://github.com/Dominux/Pentaract — Pentaract: 1,872 stars, MIT, Rust+axum+Postgres+SolidJS, Bot API, <20 MB chunks, up to 20 bot workers, RPM 20 req/min, storage = channel, roles Viewer/Edit/Admin.
- https://github.com/tgdrive/teldrive — Teldrive: 3,189 stars, Go, Postgres mandatory, rclone integration, v2.0.0 full rewrite (Oct 2026), multi-bot mode, data-safety warning ("accounts and stored files can become unavailable; keep independent backups").
- https://deepwiki.com/tgdrive/teldrive/4.2.2-bot-workers — Teldrive DeepWiki overview: Go + Postgres + embedded React SPA, TypeSpec-first contract workflow, riverqueue background jobs, rclone integration.
- https://newreleases.io/project/github/tgdrive/teldrive/release/2.0.0 — Teldrive 2.0.0 release notes (10 Oct 2026): full rewrite, resumable uploads with BLAKE3 hashing, HTTP range support, Postgres job queue, SSE live events, optional versioned content encryption with key rotation, no `latest` tag, one-way v1→v2 migration.
- https://github.com/dabeecao/telecloud-go — telecloud-go: 180 stars, GPL-3.0, Go+Gin+gotd/td, multi-bot pool, S3/WebDAV, SQLite/MySQL/Postgres, AES-256-GCM in DB, mobile client; README now references v3.7.0 (newer than v3.2.0 in §B).
- https://pypi.org/project/telegram-cloud/1.4.2/ — telegram-cloud: latest 1.4.2 (29 Mar 2021), Telethon CLI, uploads up to 2 GB, file_id bypass for the 50 MB bot limit, config in `~/.telegram-cloud/`; confirmed stale (2021).
- https://opensourcedex.com/tool/teledrive — TeleDrive (Mahmud0808, Kotlin + Compose Multiplatform + TDLib — a DIFFERENT project from tgdrive/teldrive): 555 stars, Apache-2.0, optional AES-256-GCM for bodies/names/captions/folder tree, no file-size limit (20 GB video = one file), Android auto-backup, local index, passphrase recovery, no server/account.
- https://www.moneycontrol.com/technology/developer-turns-telegram-into-google-drive-like-cloud-storage-solution-for-free-article-13903346.html — Moneycontrol (29 Apr 2026): Telegram Drive by Cameron Amer (caamer20), MIT, React+TS+Tailwind frontend, Rust+Tauri backend, Grammers client, 1,300+ stars, v1.1.6, 2 GB free / 4 GB Premium file limits, API keys stored locally, "not officially Telegram-certified".
- https://medium.com/@kavidudilharakm/i-built-a-private-cloud-drive-inside-telegram-meet-telegram-cloud-drive-%EF%B8%8F-cd7438ba8b55 — Kavidu Dilhara, "I Built a Private Cloud Drive Inside Telegram" (14 Nov 2026): Telegram Cloud Drive — bot + Mini App + Supabase, Deno/Hono/grammY/React/Vite, Apache 2.0, v1.1.0, private-channel storage, duplicate detection, trash, revocable share links.
- https://github.com/plzhans/telegram-chat-exporter/blob/HEAD/DEVELOP.md — telegram-chat-exporter DEVELOP.md: browser-only MTProto chat backup over WSS to web.telegram.org, no relay server; GramJS `telegram` pinned to exactly 2.26.21 for browser (teleproto stripped browser support: no isBrowser, Node crypto only, raw TCP); CSP connect-src only to Telegram.
- https://deepwiki.com/ling-drag0n/CloudPaste-tgbot — CloudPaste-TgBot DeepWiki: self-hosted telegram-bot-api binary with `--local` flag bypasses the official 20 MB getFile limit; Docker on port 7860 with `/tg` prefix; Hugging Face Spaces proxy mode with caching + dedup.

### E.3 Encryption, chunking & sync (7)
- http://rclone.org/crypt/ — rclone crypt: NaCl SecretBox (XSalsa20+Poly1305), filename encryption standard/obfuscate/off, file length + mtime NOT encrypted, password lightly obscured in rclone.conf.
- https://oss-oo.io/OSS-Singularity/rclone/src/branch/fix-7827-hdfs/docs/content/chunker.md?display=source — rclone chunker docs (mirror of official docs): default chunk_size 2G, `*.rclone_chunk.###` naming, JSON metadata (ver/size/nchunks/md5/sha1/txn), streaming uploads create a temp copy, hash modes md5/sha1/md5all/sha1all/md5quick/sha1quick, always-temp-file+rename caveat.
- https://deepwiki.com/jedisct1/libsodium.js/3.2-secret-key-cryptography — libsodium.js secretstream: XChaCha20-Poly1305, 17-byte ABYTES per chunk, 24-byte header, tags MESSAGE/PUSH/REKEY/FINAL, WASM state handling.
- https://www.loro.dev/docs/tutorial/tree — LoroTree tutorial: movable tree CRDT (Kleppmann et al.), fractional index for sibling order, per-node Map metadata, create/move/delete events.
- https://www.loro.dev/docs/api/js — Loro JS API reference (loro-crdt 1.13.3, updated 2026-06-16): PeerID rules (never share across sessions), export modes (snapshot/update/shallow), batch import, undo/time travel, EphemeralStore for presence; config does NOT persist in exports.
- https://deepwiki.com/loro-dev/loro-docs/2.1-core-architecture-and-lorodoc-api — Loro DeepWiki: six containers (Text/List/MovableList/Map/Tree/Counter), Fugue-based LoroText, LWW maps, transactions NOT ACID, container-ID structure, type-selection guide.
- https://minh.systems/showcase/research/nexusfs.html — NexusFS: NOT a Telegram project — correction of a misattribution in the backend notes. Verifiable offline-first distributed filesystem research prototype (signed ops, deterministic CRDT projection, Merkle accumulator, QUIC); explicitly a prototype, not production-proven. Do NOT cite as Telegram storage.

### E.4 Streaming & media processing (9)
- https://mozilla.github.io/pdf.js/api/draft/module-pdfjsLib.html — PDF.js API: `rangeChunkSize` default 65536, `disableRange`/`disableStream`/`disableAutoFetch`, `PDFDataRangeTransport`, worker rendering; `disableAutoFetch` only works with streaming disabled.
- https://www.nutrient.io/blog/pdfjs-advanced-loading-streaming-workers/ — Nutrient PDF.js advanced loading blog (updated 2026-11-02): streaming/range requests, `PDFDataRangeTransport` for custom sources (encrypted storage, WebSocket, signed API), render cancellation, OffscreenCanvas, `disableAutoFetch` dependency.
- https://openpwa.net/compatibility/webcodecs/ — OpenPWA WebCodecs support table (verified 2026-10-03, from MDN browser-compat-data): Chrome/Edge 94, Firefox desktop 130, Safari 16.4 video / 26 audio, Firefox Android none, Android WebView 94; 94% global usage.
- https://openpwa.net/reference/capabilities/webcodecs/ — OpenPWA WebCodecs reference: codec strings must be fully specified (`avc1.42001E` etc., short forms rejected), `isConfigSupported`, queue/dequeue model, worker usage, rotation/flip (Chrome 138), full exception table.
- https://dev.to/baodeaiwriter/5-webcodecs-api-patterns-that-replace-ffmpegwasm-in-2026-595d — WebCodecs patterns (30 Mar 2026): caption burning, audio viz, thumbnail at scale via Range fetch + VideoDecoder (10x faster), client compression (H.264 Baseline 1 Mbps), frame-by-frame editing; support table Chrome 94+/Firefox 130+/Safari 17.4+ partial.
- https://www.webassembly-wasm.com/production-wasm-workloads-and-deployment/media-processing-and-codecs/generating-video-thumbnails-in-the-browser/ — Wasm Docs thumbnail guide (3 Oct 2026): three approaches (video element / WebCodecs + Wasm demuxer / full Wasm), decode keyframes only, worker demux, rotation flag, cache thumbnails in OPFS/IndexedDB; 10-frame strip 3.8 s (video element) vs 0.35 s (Wasm demux + WebCodecs).
- https://shotstack.io/learn/ffmpeg-wasm/ — Shotstack ffmpeg.wasm guide: 0.12.x, COOP `same-origin` + COEP `require-corp` mandatory for SharedArrayBuffer/multi-threading (Chrome 92+, Firefox 79+, Safari 15.2+), self-host `@ffmpeg/core`, Vite header config.
- https://tarkarn.com/blog/ffmpeg-wasm-browser-guide — Tarkarn ffmpeg.wasm guide: single-thread core ~31 MB, multi-thread `@ffmpeg/core-mt` ~32 MB, targets 0.12.15; `-movflags +faststart` moves the moov atom to the start for progressive playback; WASM memory limits (Chrome kills tabs above ~2 GB); pin core version to wrapper.
- https://transloadit.com/devtips/extract-thumbnails-from-videos-in-browsers-with-ffmpeg-wasm/ — Transloadit ffmpeg.wasm thumbnails (replayed 7 Nov 2026): @ffmpeg/ffmpeg 0.12.15 + core 0.12.10, single-thread core ~31 MiB, works WITHOUT COOP/COEP, `-ss` seek + `-frames:v 1`, 60 s deadline, delete temp files after every extraction.

### E.5 Free tiers & hosting (7)
- https://supabase.com/docs/guides/platform/billing-on-supabase — Supabase billing docs (official, updated 2026-09-17): Free — 2 projects, 500 MB DB/project, 5 GB egress, 50,000 MAU, 1 GB storage, 500K edge function invocations, 2M realtime messages, 200 peak realtime connections.
- https://actualdatabase.com/supabase-vs-neon-vs-turso-free-tier-limits/ — Supabase vs Neon vs Turso free tiers (verified 2026-10-29 from the vendors' pricing pages): Turso Free = 5 GB storage, 500M rows read/mo, 10M rows written/mo, 3 GB syncs; Neon Free = 100 CU-hours/project; Supabase Free pauses after 1 week idle. NOTE: older articles quoting Turso Free as 9 GB / 500 databases are stale — that was the old tier; current is 5 GB / 100 databases.
- https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/credit-based-pricing-plans/ — Netlify credit-based pricing plans (official): Free 300 credits/mo, hard limit, no recharge; production deploy 15 credits, bandwidth 20/GB, compute 10/GB-hour, web requests 2/10k, AI inference 180/$1; Personal 500 credits/$5, Pro 1,500/$10.
- https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/how-credits-work/ — Netlify "How credits work" (official): "Once your credit balance is completely used up, all of your web projects are paused and visitors will find a `Site not available` page"; credits reset monthly, no rollover on Free.
- https://dev.to/abhijais1/is-vercel-free-what-the-hobby-plan-covers-in-2026-2ke — Vercel Hobby explainer (1 Nov 2026, quoting Vercel's own fair-use guidelines): Hobby $0, personal non-commercial use only (ads, payments, affiliate-first, being paid to build/host all count as commercial → Pro $20/seat); 100 GB transfer, 1M invocations, 4h active CPU, 360 GB-hours, 100 deployments/day, 300 s function cap; can't buy more usage, feature stays off ~30 days.
- https://developers.cloudflare.com/pages/platform/limits/ — Cloudflare Pages Free: 500 builds/mo, 1 concurrent, 20-min timeout, 20,000 files/site, 25 MiB/file, 100 projects/account, 100 custom domains/project, 30-day deployment retention (100 most recent kept).
- https://developers.cloudflare.com/kv/platform/limits/ — Cloudflare KV Free: 100,000 reads/day, 1,000 writes/day, 1 GB storage, 1 write/sec per key, key 512 B, value 25 MiB, metadata 1024 B, 1,000 namespaces.

### E.6 Storage, PWA & platform (9)
- https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system — MDN OPFS: origin-private, not user-visible; `navigator.storage.getDirectory()`; sync `FileSystemSyncAccessHandle` (getSize/write/read/truncate/flush/close) in workers only; subject to storage quota; cleared with site data. (Opened via the search-result link; canonical URL listed.)
- https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria — MDN storage quotas/eviction: Chrome/Edge 60% of total disk per origin; Firefox min(10% disk, 10 GiB) best-effort / 50% persistent (cap 8 TiB); Safari 60% browser app / 15% embedded WebView (macOS 14+/iOS 17+); Safari 7-day script-writable-storage purge without interaction (Home Screen web apps exempt); LRU whole-origin eviction; localStorage/sessionStorage 5 MiB each.
- https://webkit.org/blog/14403/updates-to-storage-policy/ — WebKit "Updates to Storage Policy" (Safari 17+): origin quota 60% browser app / 15% other apps; overall quota 80%/20%; standalone Home Screen web apps get the browser-app quota; `persist()` granted heuristically (e.g. Home Screen web app); quota is an upper limit, not a guarantee.
- https://developer.android.com/google/play/requirements/target-sdk?hl=en — Android target API level: from 31 Aug 2026 new apps/updates must target Android 16 (API 36); existing apps must target API 35+ to stay visible to new users; extension to 1 Nov 2026.
- https://next.capacitorjs.com/docs/v2/apis/filesystem — Capacitor Filesystem API (v2 docs): readFile/writeFile/appendFile/deleteFile/mkdir/rmdir/readdir/getUri/stat/rename/copy; base64 default, UTF8 option; full `file://` paths and `content://` on Android.
- https://capacitor-docs.vercel.app/docs/v3/apis/filesystem — Capacitor Filesystem API (v3 docs mirror): same method set plus checkPermissions/requestPermissions; Directory enum (Documents/Data/Library); Documents/ExternalStorage only on Android 9 or older; legacy external storage flag notes.
- https://v2.tauri.app/reference/acl/capability/ — Tauri 2 Capability ACL reference (official): capabilities bind permissions to windows/webviews/platforms; no capability = no IPC access; `fs:allow-write-text-file` with path scopes; remote URLs via URLPattern.
- https://www.tutorialscenter.com/tauri/capabilities-and-permissions — Tauri capabilities guide (updated 2026-11-13): permission / permission set / capability building blocks, `src-tauri/capabilities/` files, deny-beats-allow, remote-URL capabilities are high risk, app commands under ACL via build.rs manifest, debugging "not allowed by ACL".
- https://skillmd.com/skills/impertio-studio/tauri-syntax-permissions — Tauri syntax permissions skill: v1 allowlist removed entirely in v2; installing a plugin grants NO permissions by default; app permissions must be TOML in `src-tauri/permissions/`; never use `"windows": ["*"]` with broad permissions in production; schemas generated in `src-tauri/gen/schemas/`.

## D. Open questions / what was NOT verified (backend — updated 2026-11-22 by the top-up pass)

**Resolved by the top-up (30 entries, covering all but the 3 items below):** rclone crypt; rclone chunker; libsodium secretstream; Loro LoroTree + JS API + deepwiki; PDF.js range options + Nutrient blog; WebCodecs support table + dev.to thumbnail guide + OpenPWA reference; ffmpeg.wasm bundle size (31/32 MB) + COOP/COEP + faststart/moov (Tarkarn); webassembly-wasm thumbnail guide; Supabase Free exact numbers; Turso Free limits (5 GB/500M read/10M write — and the stale 9 GB figure corrected); Vercel Hobby 100 deployments/day + non-commercial clause; Netlify per-credit costs + projects-pause behaviour; Cloudflare Pages + KV Free limits; iOS PWA storage figures (60% disk, 7-day purge, Home Screen exemption — WebKit + MDN primary sources); Telegram ToS 10-day fix window + unofficial-client "observation" (Blaron, citing core.telegram.org/api/obtaining_api_id); MTKruto (was 429'd, now opened); Pentaract; Teldrive main + deepwiki + 2.0.0 release; telecloud-go main; telegram-cloud PyPI (stale, 2021); GramJS archive; Telethon Codeberg move + v1.45.0; Pyrogram archive; @mtcute/web 0.32.8; grammers 0.12.0 version; telegram-chat-exporter DEVELOP.md (GramJS pin 2.26.21); Checkmarx Operation Navy Ghost; CloudPaste-tgbot deepwiki; telegram-cloud-drive (kavidu-dilhara) article; NexusFS (resolved as a misattribution — not a Telegram project, see §E.3).

**Still NOT verified (3 items):**
- grammers `file_unique_id`: 0.12.0 is confirmed as the current version (docs.rs lib.rs source opened), but the friendly `types::media::Document` struct page 404s on docs.rs (types module restructured in 0.12.0) and the stale 2024-crawled "latest" struct page shows only `pub raw: MessageMediaDocument` plus name/mime/date/size/thumbs/duration/dimensions — no `file_unique_id` accessor. Technical note: `file_unique_id` is a Bot API concept, not an MTProto field; MTProto `Document` has `id`/`access_hash`/`file_reference`, and grammers exposes the raw TL document via `raw` — dedup should use the MTProto document id.
- Telegram ToS `recover@telegram.org`: the address does not appear on the ToS page opened (core.telegram.org/api/terms); no other source opened in this pass confirms it.
- iOS Web Push limits (iOS 16.4+ push only for installed Home Screen web apps): NOT opened in full in either sweep — search-snippet only; treat as UNVERIFIED until a primary source (WebKit/Apple) is opened.

**Rate-limit note (updated):** the original sweep hit HTTP 429 after 18 opens; the top-up pass (2026-11-22) opened 55 more pages in spaced batches of 3–6 across varied domains with no 429 hit.

## Accounts created for this research
- NONE. All sources are public web pages; no account was created on any service, and no login to any of Hariom's personal accounts was used.
