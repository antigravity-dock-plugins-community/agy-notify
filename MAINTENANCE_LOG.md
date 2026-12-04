# Maintenance Log — `haoan33.agy-notify`

## [v2.0.1] - 2026-12-05 00:30

### Summary
- Removed the deprecated `goodandready.agy-notify/` directory from the workspace per user confirmation.
- Redesigned `settings.html` for clarity, readability, and modern controls:
  - Enlarged typography scale across the page (`14.5px` base text, `17px` hero heading, `15.5px` section headers, `14px` inputs/controls, minimum `12.5px–13px` helper text).
  - Replaced plain square checkboxes on setting rows with animated pill toggle switches (`<input type="checkbox" switch role="switch" class="toggle-switch">`) and upgraded the 4 trigger scenario cards with full-card active highlight and crisp check marks.
  - Reorganized settings into a compact top status/master-switch header + 3 clean accessible tabs (**QQ 机器人**, **消息与免打扰**, **飞书与办公群**) with grouped list dividers, collapsible command cheat-sheet & secondary webhooks, and a chat-bubble template preview.
- Bumped version to `2.0.1` (`PATCH`).

### Files Changed
- `settings.html` — Complete layout, typography, pill switch, scenario card, and 3-tab UI overhaul (retaining 100% existing config bindings and host `AGYPluginSettings` integration).
- `agy-plugin.json`, `package.json` — Synced version to `2.0.1`.

### Verification
- Inline script syntax check on `haoan33.agy-notify/settings.html` -> `settings.html inline JS syntax OK` (exit 0).
- `node --test "haoan33.agy-notify\test\agy-notify.test.mjs"` -> 14/14 tests passed (`fail 0`, `1849.7921ms`).
- `node "haoan33.agy-notify\scripts\package.mjs"` -> `[OK] Packaged haoan33.agy-notify-v2.0.1.zip (333 files, 1361340 bytes, sha256=371bda0494b9d7f778cbb3daf1337ae85ae279c66740451db90d886a16d36961)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "haoan33.agy-notify\dist\haoan33.agy-notify-v2.0.1.zip"` -> exit 0, **0 `[high]` blockers** (6 expected `[low]` notices for local transcript reading and QQ/WebSocket outbound endpoints).

## [v2.0.0] - 2026-12-05 00:20

### Summary
- Renamed plugin ID from `goodandready.agy-notify` to `haoan33.agy-notify` in accordance with the updated `<github-owner>.<slug>` convention in `PLUGIN_INTEGRATION.md` and `AGENTS.md §2.1`, and bumped version to `2.0.0` (`MAJOR` — `id`, `launchArgs`/`attachArgs`/`stopArgs`, `processMatch`, and `/health` `service` contract change).
- Created standalone `haoan33.agy-notify/` plugin workspace and packaged `haoan33.agy-notify-v2.0.0.zip` (prior `goodandready.agy-notify/` workspace directory was left untouched on disk because a local file handle blocked direct in-place folder rename).

### Files Changed
- `agy-plugin.json`, `package.json` — Switched `id` / `name`, `launchArgs`, `attachArgs`, `stopArgs`, `processMatch` to `haoan33.agy-notify` and synced version to `2.0.0`.
- `index.mjs`, `lib/defaults.mjs`, `lib/webhooks.mjs` — Updated `service` / webhook `source` / doc comments to `haoan33.agy-notify`.
- `README.md`, `THIRD_PARTY_NOTICES.md` — Updated title and source attribution header to `haoan33.agy-notify`.
- `test/agy-notify.test.mjs` — Updated hygiene test assertions for `haoan33.agy-notify`.

### Verification
- `node --check "haoan33.agy-notify\index.mjs"` -> exit 0.
- `node --test "haoan33.agy-notify\test\agy-notify.test.mjs"` -> 14/14 tests passed (`fail 0`, `1800.166ms`).
- `node "haoan33.agy-notify\scripts\package.mjs"` -> `[OK] Packaged haoan33.agy-notify-v2.0.0.zip (333 files, 1358605 bytes, sha256=9e6539ed1e584fb5b08207c37d1fa9b69b9ca4dfb41d9f47fc5220035ede8cc5)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "haoan33.agy-notify\dist\haoan33.agy-notify-v2.0.0.zip"` -> exit 0, **0 `[high]` blockers** (6 expected `[low]` notices for local transcript reading and QQ/WebSocket outbound endpoints).

## [v1.7.1] - 2026-12-05 00:12

### Summary
- Updated plugin authorship and license metadata to reflect independent implementation (zero upstream source files from `GooDAnDReaDY/dsh-plugin-notify` used, and prior local sound/takeover features removed in `v1.7.0`):
  - Changed `author` to `HaoAn` and `homepage` / `repository.url` to `https://github.com/antigravity-dock-plugins-community/agy-notify` in `agy-plugin.json` and `package.json` (preserving `id: "goodandready.agy-notify"` for install/process compatibility).
  - Adopted `GPL-3.0-only` (`LICENSE` + `package.json`) with prominent `HaoAn` attribution in `README.md`, while preserving MIT attribution for the bundled `@tencent-connect/qqbot-nodejs` dependency in `THIRD_PARTY_NOTICES.md`.
- Bumped version to `1.7.1` (`PATCH`).

### Files Changed
- `agy-plugin.json`, `package.json` — Updated `author`, `homepage`/`repository`, `license` (`GPL-3.0-only`), and `version` (`1.7.1`).
- `LICENSE` — Switched to `GNU GPL v3.0`.
- `THIRD_PARTY_NOTICES.md` — Scoped third-party notice strictly to bundled `@tencent-connect/qqbot-nodejs` (`MIT`).
- `README.md` — Created plugin documentation with prominent `HaoAn` & `GPL-3.0` notice.

### Verification
- `node --test "goodandready.agy-notify\test\agy-notify.test.mjs"` -> 14/14 tests passed (`fail 0`, `1823.6112ms`).
- `node "goodandready.agy-notify\scripts\package.mjs"` -> `[OK] Packaged goodandready.agy-notify-v1.7.1.zip (333 files, 1358609 bytes, sha256=00f0c9b5cd41559a2d3667b310480d4b3c7f093030f420bec60d3c6309e95879)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "goodandready.agy-notify\dist\goodandready.agy-notify-v1.7.1.zip"` -> exit 0, **0 `[high]` blockers** (6 expected `[low]` notices for local transcript reading and QQ/WebSocket outbound endpoints).

## [v1.7.0] - 2026-12-05 00:07

### Summary
- Removed all local/PC notification features and code per user request to focus strictly on remote notifications:
  - Deleted local sound synthesis/playback (`lib/sound-engine.mjs`, `user-sounds/`, `/api/sounds/*`, Web Audio synth & sound workshop card), Windows PowerShell balloon toast (`sendDesktopToast`), in-app Antigravity toast banners (`showInAppToast`), Antigravity native notification takeover (`lib/native-notify-guard.mjs`, `/api/native-notify/takeover`, CDP suppression hooks), and audio coexistence card (`muteWhenGeminekoVoiceActive`). Added one-time `cleanupLegacyNativeBackup()` on startup/stop so upgrades from `<=1.6.0` cleanly restore any prior `native-backup.json` and remove it.
  - Preserved full interactive QQ Bot capabilities (multi-session routing, Conversations + workspace projects picker, chat, media/file forwarding, approvals) and push-only office webhooks (Feishu, WeCom, DingTalk, Slack, Discord, Custom). Updated `notifyBackgroundOnly` to skip remote pushes when Antigravity is actively focused.
- Fixed QQ Bot bare-digit picker bug (`p2` -> `1` forwarding `"1"` to the previous `#A1` notification instead of opening `#S1`):
  - `@tencent-connect/qqbot-nodejs` populates `msg.messageScene.ext` on every C2C message with the current message's own `msg_idx=...`. `SessionRouter.extractQuotedIds()` previously had `else push(item);`, causing every normal QQ message to return a non-empty `quotedIds` list and bypass `handleInbound()`'s `pendingPicker` guard.
  - Updated `extractQuotedIds()` to extract only genuine quote reference fields (`ref_msg_idx`, `ref_idx`, `message_id`, `msg.refMsgIdx`, `msg.replyToId`, `message_reference.message_id`, `msgElements` for `msgType=103`), and guarded `pendingPicker` with `route.routeReason !== 'quote'`.
- Bumped version to `1.7.0` (`MINOR`).

### Files Changed
- `lib/sound-engine.mjs`, `lib/native-notify-guard.mjs`, `user-sounds/` — Removed.
- `lib/defaults.mjs` — Removed `sound`, `desktop`, `takeoverNativeNotifications`, `nativeTakeoverConfirmed`, `nativeBackup`, `coexistence`; preserved remote notification, template, DND, QQ, and webhook schemas.
- `lib/webhooks.mjs` — Removed `sendDesktopToast`, `isLateNightNow`, and `node:child_process`; kept template formatting and Feishu/WeCom/DingTalk/Slack/Discord/Custom webhook dispatchers.
- `lib/cdp-monitor.mjs` — Removed `syncPageSuppression`, `syncAllPageSuppression`, `nativeSuppressionStatus`, `playSoundOnPages`, `showInAppToast`, `unmountAll` suppression hooks, and `geminekoSpeaking`.
- `lib/qq-bridge.mjs` — Fixed `SessionRouter.extractQuotedIds()` so `messageScene.ext` `msg_idx=...` no longer breaks `pendingPicker` resolution in `handleInbound()`.
- `index.mjs` — Removed local sound/toast/takeover routes & dispatch logic, added `cleanupLegacyNativeBackup()`, and routed `notifyBackgroundOnly` cleanly to remote channels.
- `settings.html`, `settings.json` — Streamlined UI and default config around Scenarios/DND/Template, Interactive QQ Bot, and Push-Only Office Webhooks.
- `package.json`, `agy-plugin.json` — Synced version `1.7.0` and updated description/name.
- `test/agy-notify.test.mjs` — Replaced PC audio/takeover tests with remote-only + Feishu webhook verification and added Test 17 covering real QQ `messageScene.ext` `msg_idx=...` (`p2` -> `1`) vs genuine `ref_msg_idx` quote replies.

### Verification
- `node --check "goodandready.agy-notify\index.mjs"` -> exit 0.
- `node --test "goodandready.agy-notify\test\agy-notify.test.mjs"` -> 14/14 tests passed (`fail 0`, `1910.4449ms`).
- `node "goodandready.agy-notify\scripts\package.mjs"` -> `[OK] Packaged goodandready.agy-notify-v1.7.0.zip (332 files, 1346473 bytes, sha256=3f4a89b83bc060e014676ba049e83294ce0846beff080311b61d4bdec0944e3d)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "goodandready.agy-notify\dist\goodandready.agy-notify-v1.7.0.zip"` -> exit 0, **0 `[high]` blockers** (6 expected `[low]` notices for local transcript reading and QQ/WebSocket outbound endpoints).

## [v1.6.0] - 2026-12-04 10:19

### Summary
- Removed remaining simulated DOM sidebar clicks (`a[href*="/c/..."].click()` + `1.5s` poll loop) inside `switchToSession()` that caused `/use #S2` (`Agy Dock Plugin With Memory`) to report `"session-not-open"` whenever the clicked UI link didn't route the foreground pane within 1.5s. `switchToSession()` now checks Antigravity's native backend store (`trajectorySummaries` / `getCascadeTrajectory`) directly and binds immediately without touching UI links or reloading pages.
- Overhauled QQ command & selection ergonomics to eliminate repetitive `/sessions` -> `/use #S2` typing:
  - Added context-aware `pendingPicker` (3-minute window, auto-cleared on AI push/reply): clicking **「历史会话」** (`/sessions`) or **「项目列表」** (`/projects`) lets users reply with **just a bare number** (`1`, `2`, ...) — no `/`, no `use`, no `#` needed!
  - Inside a filtered group's session list (`/projects` -> `2`), replying **`新开`** starts a new chat directly inside that group.
  - Added zero-`#` short aliases everywhere: `p2`, `s2`, `选 2`, `切 2`, `/s`, `/p`, `/u 2`, `/c 1`, `/use 2`, `/chat 1`.
- Bumped version to `1.6.0` (`MINOR` UX + backend behavior improvements).

### Files Changed
- `lib/cdp-monitor.mjs` — Replaced `switchToSession()` UI link clicking with pure native backend `trajectorySummaries` / `getCascadeTrajectory` verification.
- `lib/qq-bridge.mjs` — Added `pendingPicker` bare-digit & `新开` picker flow in `handleInbound()`, `p2`/`s2`/`选 2`/`/s`/`/p`/`/u`/`/c` zero-`#` shortcuts in `resolveInboundRoute()`, bare-digit support in `findProjectByQuery()` and `use-dynamic`, `pendingPicker` reset on `notifyOwners()`/delivery, and simplified list formatting.
- `settings.html` — Updated Card 4 instructions to explain 1-digit picking without `/use #`.
- `test/agy-notify.test.mjs` — Added test 16 covering bare-digit `/sessions -> 2`, two-step `/projects -> 2 -> 2`, `notifyOwners()` clearing `pendingPicker`, `p2`/`s1` shortcuts, and zero-click native `switchToSession()`.
- `package.json`, `agy-plugin.json` — Synced version to `1.6.0`.

### Verification
- `node --test "goodandready.agy-notify\test\agy-notify.test.mjs"` -> 16/16 tests passed (`fail 0`, `1966.8812ms`).
- `node "goodandready.agy-notify\scripts\package.mjs"` -> `[OK] Packaged goodandready.agy-notify-v1.6.0.zip (334 files, 1370772 bytes, sha256=ce147429640107edd96ad70d008e93691b1b230b90004abea48570586c88c1fa)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "goodandready.agy-notify\dist\goodandready.agy-notify-v1.6.0.zip"` -> exit 0, **0 `[high]` blockers** (6 expected `[low]` notices for reading local transcript history and QQ/WebSocket outbound URLs).

## [v1.5.1] - 2026-12-04 08:41

### Summary
- Fixed `Agent execution terminated due to error` (`failed to construct executor: plan model not specified; you must specify a valid model`) triggered on the first backend-sent QQ turn in newly created `/chat` conversations:
  - `FIBER_BACKEND_SNIPPET` now also exposes `lsClient`, allowing both `startConversationViaBackend()` and `sendViaBackend()` to resolve the active/default model via `modelSelection` and fallback `lsClient.getCascadeModelConfigData({})`.
  - `sendViaBackend()` now passes `cascadeConfig.plannerConfig` (`planModel`, `supportsLatexRendering: true`, `plannerTypeConfig: { case: 'conversational', value: { plannerMode: 1, agenticMode: true } }`) plus a `clientMessageId` on `sendUserCascadeMessage`, matching Antigravity's native composer payload cleanly (and confirmed the screenshot's `Hook Json SessionStart` entries for `context-mode` and `agy-profile-memory` were unrelated normal startup hooks that ran only on the subsequent UI turn).
- Bumped version to `1.5.1` (`PATCH`).

### Files Changed
- `lib/cdp-monitor.mjs` — Added `lsClient` lookup to `FIBER_BACKEND_SNIPPET`, model config fallback in `startConversationViaBackend()`, and explicit `cascadeConfig.plannerConfig.planModel` + `conversational` mode in `sendViaBackend()`.
- `test/agy-notify.test.mjs` — Updated test 14 to verify `cascadeConfig.plannerConfig.planModel` and `plannerTypeConfig.case` are populated in `sendUserCascadeMessage`.
- `package.json`, `agy-plugin.json` — Synced version to `1.5.1`.

### Verification
- `node --test "goodandready.agy-notify\test\agy-notify.test.mjs"` -> 15/15 tests passed (`fail 0`, `1970.1589ms`).
- `node "goodandready.agy-notify\scripts\package.mjs"` -> `[OK] Packaged goodandready.agy-notify-v1.5.1.zip (334 files, 1370236 bytes, sha256=f88212d8e8a42367741d31f37e4f6c36ed1f709a99e8145370cf0c98d1e1ff62)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "goodandready.agy-notify\dist\goodandready.agy-notify-v1.5.1.zip"` -> exit 0, **0 `[high]` blockers** (6 expected `[low]` notices for reading local transcript history and QQ/WebSocket outbound URLs).

## [v1.5.0] - 2026-12-04 00:40

### Summary
- Replaced remaining DOM-based monitoring (`PAGE_STATE_EXPR` running/approval button scraping) and ambiguous new-chat backend defaults with **end-to-end Antigravity backend state tracking & reply extraction**:
  - `startConversationViaBackend()` now explicitly passes `backend: 1` (Local) to `ctx.startCascade`, preventing standalone `/chat` (`outside-of-project`) sessions from accidentally spawning in Cloud Sandbox (`/home/antigravity`) where local logs and `getCascadeTrajectory` were unavailable (which caused `00:28` Chat Mode replies to never reach QQ).
  - Added `pollBackendTrajectories()` and `fetchBackendTurnDetails()` to monitor `trajectorySummaries` transitions (`RUNNING -> IDLE`, `waitingSteps`, errors) across **all** foreground and background sessions and extract the full AI `plannerResponse` text directly from `getCascadeTrajectory`.
  - Updated `deliverReplyToSession()` so approvals (`/allow` / `/deny`) and text/image replies both invoke backend RPCs first (`handleCascadeUserInteraction` / `sendUserCascadeMessage`), and mark `pendingReply` immediately so even fast turns settle and forward back to QQ cleanly.
  - Hardened `scheduleTaskDone()` dedup across `'backend-rpc'`, `'transcript'`, and `'cdp'` sources within the 45s turn window while preserving non-empty `fullReply` and `durationMs`.
  - Bumped version to `1.5.0`.

### Files Changed
- `lib/cdp-monitor.mjs` — Added `backend: 1` in `startConversationViaBackend()`, `backendSummarySnapshots` / `pollBackendTrajectories()` / `fetchBackendTurnDetails()`, backend-first `/allow` / `/deny` handling, immediate `pendingReply` tracking on send, and unified `scheduleTaskDone()` dedup across sources.
- `test/agy-notify.test.mjs` — Added test 15 verifying `backend: 1` enforcement, baseline seeding, `RUNNING -> waiting -> IDLE` backend detection, and `fullReply` extraction via `getCascadeTrajectory`.
- `package.json`, `agy-plugin.json` — Synced version to `1.5.0`.

### Verification
- `node --test "goodandready.agy-notify\test\agy-notify.test.mjs"` -> 15/15 tests passed (`fail 0`, `1937.0981ms`).
- `node "goodandready.agy-notify\scripts\package.mjs"` -> `[OK] Packaged goodandready.agy-notify-v1.5.0.zip (334 files, 1369810 bytes, sha256=867f422898e68527b581f71443dccf113b5ab32bf04755ce2d694186b7a8f18b)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "goodandready.agy-notify\dist\goodandready.agy-notify-v1.5.0.zip"` -> exit 0, **0 `[high]` blockers** (6 expected `[low]` notices for reading local transcript history and QQ/WebSocket outbound URLs).

## [v1.4.0] - 2026-12-04 00:33

### Summary
- Switched Antigravity remote message delivery, new conversation creation (`/chat`), and approval confirmations (`/allow` / `/deny`) to Antigravity's underlying backend API (`sendUserCascadeMessage`, `startCascade`, `handleCascadeUserInteraction` via React Fiber context), allowing QQ Bot to chat with any active, background, or folded-project session **without switching the foreground window or triggering `Page.navigate` white-screen reloads**.
- Removed `Page.navigate` from `switchToSession()` completely so quoting notifications or running `/use #S1` never causes Electron/Antigravity white-screen restarts.
- Fixed subagent notification leaks (such as `browser` subagent notifications showing hex IDs like `019d9d71`): `TranscriptWatcher.detectSubagent()` now identifies `SYSTEM_SDK` / `SYSTEM_MESSAGE` worker transcripts without user turns, and `CdpMonitor` tracks `knownSubagentIds` from Redux `trajectorySummaries` metadata (`parentConversationId` / `subagentSpec` / `nestingDepth > 0`) to block notifications and `/sessions` clutter.
- Restricted `shouldAttachTarget()` strictly to Antigravity's local loopback/app URLs so external sites opened inside the built-in browser pane (such as `q.qq.com`) are never attached.
- Also configured `HaoAnbot` (`1906609900`) live on QQ Open Platform (`q.qq.com`): saved **9 slash commands** (`/help`, `/chat`, `/projects`, `/sessions`, `/use`, `/exit`, `/allow`, `/deny`, `/status`) and **8 bottom custom menu buttons** (`新对话`, `历史会话`, `项目列表`, `允许操作`, `拒绝操作`, `当前状态`, `退出聊天`, `帮助`) under **好友场景 (私聊)**.

### Files Changed
- `lib/cdp-monitor.mjs` — Added `FIBER_BACKEND_SNIPPET`, `startConversationViaBackend()`, and `sendViaBackend()`; upgraded `deliverReplyToSession()`, `openNewChat()`, and `switchToSession()` to use backend RPCs cleanly without `Page.navigate`; hardened `TranscriptWatcher.detectSubagent()`, `shouldAttachTarget()`, `knownSubagentIds`, and periodic `listProjectsAndSessions()` inventory sync.
- `lib/qq-bridge.mjs` — Added friendly error copy for `'subagent-session'` in `formatFriendlyDeliveryError()`.
- `test/agy-notify.test.mjs` — Added test 14 verifying strict `SYSTEM_SDK` / metadata subagent filtering, `startCascade` standalone creation, zero-`Page.navigate` background `sendUserCascadeMessage` (with inline PNG media), and background `handleCascadeUserInteraction` approval handling.
- `package.json`, `agy-plugin.json` — Synced version to `1.4.0`.

### Verification
- `node --test "goodandready.agy-notify\test\agy-notify.test.mjs"` -> 14/14 tests passed (`fail 0`, `1842.2434ms`).
- `node "goodandready.agy-notify\scripts\package.mjs"` -> `[OK] Packaged goodandready.agy-notify-v1.4.0.zip (334 files, 1367910 bytes, sha256=99d385897deea3fa4c930c6ea8d3d228ff2188b52ae9335b9787587a49070590)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "goodandready.agy-notify\dist\goodandready.agy-notify-v1.4.0.zip"` -> exit 0, **0 `[high]` blockers** (6 expected `[low]` notices for reading local transcript history and QQ/WebSocket outbound URLs).

## [v1.3.0] - 2026-12-04 00:07

### Summary
- Replaced sidebar-only (`a[href*="/c/"]`) discovery with full cross-project + standalone `Conversations` (`outside-of-project`) discovery by reading Antigravity's `projectManagementService.projectsStateProvider` and `trajectorySummaries.summaries` via React Fiber (with DOM link fallback).
- Unified `💬 普通对话 (Conversations)` (`#P1`) together with all Antigravity projects (`#P2`, `#P3`, ...) in `/projects` and `/sessions` (displaying conversation counts and scope labels).
- Added two-step session browsing: `/sessions` lists selectable `#P1 / #P2 ...` groups plus recent cross-project sessions, and `/sessions #P1` (or project name / `普通对话` / keyword) filters `#S1..#S15` strictly to that selected group while preserving the active `#S1..#Sn` filter for subsequent `/use #S1` or `/chat #S1` commands.
- Updated `switchToSession()` to carry `?project=<projectId>` when jumping directly to sessions in collapsed projects, and routed `/chat #P1` on `outside-of-project` through the standalone `Conversations` flow; bumped version to `1.3.0` (`MINOR` feature release).

### Files Changed
- `lib/cdp-monitor.mjs` — Upgraded `listProjectsAndSessions()` to read all projects + `outside-of-project` standalone conversations + full historical titles, and updated `switchToSession()` to preserve `projectId` in direct navigation fallback.
- `lib/qq-bridge.mjs` — Added `/sessions <分组或关键词>` argument parsing, `allLiveSessions` + `activeProjectFilter` + `setActiveLiveSessionSlice()` + `findProjectByQuery()`, unified `普通对话 + 项目` listing in `/projects` and `/sessions`, scoped `/use #S1` preservation, and standalone `/chat #P1` handling.
- `settings.html` — Updated Card 4 instructions and the copyable command list (`#btn-copy-qq-cmds`) to explain unified `/projects` and two-step `/sessions #P1` usage.
- `test/agy-notify.test.mjs` — Updated `/projects` and `/sessions` formatting assertions and added test 13 covering unified `Conversations + Projects` listing, `/sessions #P2` -> `/use #S2` scoped selection, `/sessions 普通对话`, and `/chat #P1` standalone launch.
- `package.json`, `agy-plugin.json` — Synced version to `1.3.0`.

### Verification
- `node --test "goodandready.agy-notify\test\agy-notify.test.mjs"` -> 13/13 tests passed (`fail 0`, `1843.7641ms`).
- `node "goodandready.agy-notify\scripts\package.mjs"` -> `[OK] Packaged goodandready.agy-notify-v1.3.0.zip (334 files, 1364660 bytes, sha256=6df9ced7296e4f509987ef8d2689d3429d7e0a40a911ee1c50cdec7341d385e4)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "goodandready.agy-notify\dist\goodandready.agy-notify-v1.3.0.zip"` -> exit 0, **0 `[high]` blockers** (6 expected `[low]` notices for reading local transcript history and QQ/WebSocket outbound URLs).

## [v1.2.0] - 2026-12-03 23:59

### Summary
- Fixed multi-step tasks emitting premature `task_done` alerts on intermediate sub-steps (and duplicate CDP+transcript notifications for the same turn) by adding a settle/debounce window (`4s` active idle / `10s` background) canceled by any ongoing `running` UI state or new transcript activity, plus `45s` per-turn dedup.
- Updated all built-in notification templates (`clean`, `minimal`, `detailed`, and `custom` default) to prominently display `会话名称：{对话名}` (with safe fallback so session names are never omitted).
- Fixed global `/chat` creating new conversations inside the last-selected project by explicitly selecting `Conversations` / navigating to `/?project=outside-of-project`.
- Fixed `/use #S1` failing to switch into visible sidebar sessions by prioritizing `a[href*="/c/..."]` click + mouse event dispatch, polling up to `2.5s`, and falling back to direct page navigation; added `SessionRouter` disk persistence (`router-state.json`) so quote-replies and chat mode survive restarts.
- Added full QQ inbound attachment forwarding (images, videos, voice/audio, documents, and general files up to 25 MB saved into `qq-inbox/` and attached to Antigravity's composer via `DOM.setFileInputFiles`, with file-path fallback) and documented why QQ Open Platform (`q.qq.com`) requires server-side command registration + sandbox whitelist for mobile QQ `/` popups; bumped version to `1.2.0`.

### Files Changed
- `lib/cdp-monitor.mjs` — Added `TranscriptWatcher.onActivity`, `scheduleTaskDone`/`cancelPendingTaskDone`, `outside-of-project` enforcement in `openNewChat()`, `a[href*="/c/..."]` polling + navigation fallback in `switchToSession()`, and `attachFilesToPage()` (`DOM.setFileInputFiles`) in `deliverReplyToSession()`.
- `lib/qq-bridge.mjs` — Added `SessionRouter` persistence (`stateFile`), attachment routing when caption is empty, `downloadInboundAttachments()` (`inboxDir`), voice ASR text extraction, and `files` forwarding.
- `lib/defaults.mjs`, `lib/webhooks.mjs` — Updated template presets and default custom body to explicitly include `会话名称：{对话名}`.
- `index.mjs` — Wired `router-state.json` and `qq-inbox/` paths.
- `settings.html` — Updated template previews (`会话名称：{对话名}`) and added mobile QQ `/` popup checklist.
- `scripts/package.mjs` — Excluded `qq-inbox/` and `router-state.json` from distribution `.zip`.
- `test/agy-notify.test.mjs` — Added 2 tests (12 total) covering mid-turn `task_done` settle/dedup, router persistence, attachment download & `DOM.setFileInputFiles`, and `outside-of-project` `/chat` navigation.
- `package.json`, `agy-plugin.json` — Synced version to `1.2.0`.

### Verification
- `node --test "goodandready.agy-notify\test\agy-notify.test.mjs"` -> 12/12 tests passed (`fail 0`, `1825.4139ms`).
- `node "goodandready.agy-notify\scripts\package.mjs"` -> `[OK] Packaged goodandready.agy-notify-v1.2.0.zip (334 files, 1361132 bytes, sha256=96454b324dfebb471d5911ed74d9952acefa530a604be47771e9d021ba0e2207)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "goodandready.agy-notify\dist\goodandready.agy-notify-v1.2.0.zip"` -> exit 0, **0 `[high]` blockers** (6 expected `[low]` notices for reading local transcript history and QQ/WebSocket outbound URLs).

## [v1.1.0] - 2026-12-03 23:40

### Summary
- Implemented QQ Official Bot command suite (`/help`, `/chat`, `/new`, `/projects`, `/sessions`, `/use`, `/exit`, `/allow`, `/deny`, `/status`) with live Antigravity project & historical session discovery, new-chat draft binding (`allowDraft`), full AI response forwarding during active Chat Mode, QQ `InlineKeyboard` buttons with graceful fallback to plain text, and `INTERACTION_CREATE` handling.
- Rewrote all bot auto-replies (pairing, stranger warnings, command menus, chat confirmations, and error explanations) into warm, natural, conversational Chinese.
- Added a one-click copyable QQ Open Platform `/` command configuration guide (`#btn-copy-qq-cmds`) in `settings.html`, and bumped plugin version to `1.1.0` (SemVer `MINOR` for backward-compatible feature additions).

### Files Changed
- `lib/cdp-monitor.mjs` — Added `getPrimaryPage()`, `listProjectsAndSessions()`, `openNewChat()`, `switchToSession()`, `allowDraft` draft-to-conversationId binding in `deliverReplyToSession()`, and `fullReply` extraction in `TranscriptWatcher`.
- `lib/qq-bridge.mjs` — Added Chat Mode state (`enterChatMode`/`exitChatMode`), dynamic `/chat`, `/projects`, `/sessions`, `/use`, `/exit`, `/help` command routing, `interaction` + `InlineKeyboard` support with automatic fallback, `fullReply` conversational forwarding, and humanized Chinese replies.
- `index.mjs` — Wired `onListProjectsAndSessions`, `onOpenNewChat`, and `onSwitchToSession` callbacks into `QQBridge`.
- `settings.html` — Added QQ Open Platform `/` command guide and `#btn-copy-qq-cmds` copy button.
- `test/agy-notify.test.mjs` — Added 10th unit test covering `/help` keyboard fallback, `/projects`, `/chat #P1` draft binding, `fullReply` forwarding, `/sessions`, `/use #S1`, and `/exit`.
- `package.json`, `agy-plugin.json` — Synced version to `1.1.0`.

### Verification
- `node --test "goodandready.agy-notify\test\agy-notify.test.mjs"` -> 10/10 tests passed (`fail 0`, `347.432ms`).
- `node "goodandready.agy-notify\scripts\package.mjs"` -> `[OK] Packaged goodandready.agy-notify-v1.1.0.zip (334 files, 1356150 bytes, sha256=8910bcede82f4acc56a3800ac058541b0e821b3b4edb20701374b526c2816274)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "goodandready.agy-notify\dist\goodandready.agy-notify-v1.1.0.zip"` -> exit 0, **0 `[high]` blockers** (6 expected `[low]` notices for reading local transcript history and QQ/WebSocket outbound URLs).

## [v1.0.6] - 2026-12-03 23:25

### Summary
- Replaced raw English/XML-tagged notification messages (`<USER_REQUEST>`, `Antigravity · 任务完成`, `14m 15s`, raw 8-char IDs) with clean Chinese notification templates (`clean`, `minimal`, `detailed`, `custom`) and Chinese durations (`14分15秒`).
- Extracted real conversation titles from Antigravity's sidebar links and initial transcript history, plus concise plain-text AI reply summaries (`replyPreview`), so notifications show what was actually finished instead of generic boilerplate.
- Added template selector, clickable variable chips, footer toggle, and live message preview in `settings.html`; bumped version to `1.0.6`.

### Files Changed
- `lib/defaults.mjs` — Added `notificationTemplate` schema and normalizer (`preset`, `customTitle`, `customBody`, `includeActionHint`).
- `lib/webhooks.mjs` — Localized `formatDuration()` to Chinese, added `NOTIFICATION_TEMPLATE_PRESETS`, XML tag cleanup, `{变量}` template rendering, and `qqText` generation in `formatNotificationContent()`.
- `lib/cdp-monitor.mjs` — Collected sidebar conversation titles into `knownTitles`, parsed clean baseline titles on startup, stripped prompt wrapper tags, and extracted concise `replyPreview` summaries from completed responses.
- `lib/qq-bridge.mjs` — Updated `notifyOwners()` to send `formatted.qqText` cleanly without redundant suffixes.
- `settings.html` — Added template preset picker, custom title/body inputs, variable quick-insert buttons, action-hint toggle, and live preview box.
- `test/agy-notify.test.mjs` — Added `Notification Templates` unit test covering Chinese durations, XML tag cleanup, presets, and custom template rendering.
- `package.json`, `agy-plugin.json` — Synced version to `1.0.6`.

### Verification
- `node --test "goodandready.agy-notify\test\agy-notify.test.mjs"` -> 9/9 tests passed (`fail 0`, `335.384ms`).
- `node "goodandready.agy-notify\scripts\package.mjs"` -> `[OK] Packaged goodandready.agy-notify-v1.0.6.zip (334 files, 1349168 bytes, sha256=ab1bbb150ae3b3ea90191bd88b2f5b9fce9822c4d8a4938b1a624f2f5d8706f4)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "goodandready.agy-notify\dist\goodandready.agy-notify-v1.0.6.zip"` -> exit 0, **0 `[high]` blockers** (6 expected `[low]` notices for reading local transcript history and QQ/WebSocket outbound URLs).

## [v1.0.5] - 2026-12-03 23:18

### Summary
- Fixed Antigravity 2.0 running-state detection (`input-cancel-button` / `取消 (Ctrl+D)`), conversation title extraction (avoiding sidebar `<h1>` `"对话日志"`), and send button matching (`Send now:` / `input-send-button`) in `lib/cdp-monitor.mjs`.
- Strengthened native notification & sound takeover by also wrapping/restoring `core.notificationService.playSound`, verifying and re-turning off `stateStore.getEnableNotificationsForSpecialEvents()` if Antigravity resets it, tightening `TranscriptWatcher` subagent detection, and only advancing file offsets past complete newline-terminated lines.
- Added QQ C2C `sendWakeup` fallback, passive-reply quota tracking (`replyCount < 4`), explicit QQ/event diagnostics logging, `lastPushResult` status tracking, focused-window remote delivery preservation when `notifyBackgroundOnly` is enabled, and a one-click `"发送测试 QQ 通知"` button in `settings.html`; bumped version to `1.0.5`.

### Files Changed
- `lib/cdp-monitor.mjs` — Updated `PAGE_STATE_EXPR`, `TranscriptWatcher.detectSubagent`/`scanOnce`, `syncPageSuppression`, `unmountAll`, and `deliverReplyToSession`.
- `lib/qq-bridge.mjs` — Added `lastPushResult`, `replyCount` tracking on `recentReplyAnchors`, `sendWakeup` fallback in `notifyOwners()`, and explicit push logs.
- `index.mjs` — Scoped `notifyBackgroundOnly` to local sound/toast while keeping remote QQ/webhook pushes active, and logged event dispatch results.
- `settings.html` — Added `"发送测试 QQ 通知"` (`#btn-test-qq`) button and `lastPushResult` feedback in `#qq-live-status`.
- `test/agy-notify.test.mjs` — Added `playSound` hook verification plus `TranscriptWatcher` partial-line / non-subagent and `QQBridge.sendWakeup` tests.
- `package.json`, `agy-plugin.json` — Synced version to `1.0.5`.

### Verification
- `node --test "goodandready.agy-notify\test\agy-notify.test.mjs"` -> 8/8 tests passed (`fail 0`, `339.6625ms`).
- `node "goodandready.agy-notify\scripts\package.mjs"` -> `[OK] Packaged goodandready.agy-notify-v1.0.5.zip (334 files, 1344400 bytes, sha256=66d1235674a5e8f9c05684acff23861af3874fc9be82c4b57f654884eb1978d0)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "goodandready.agy-notify\dist\goodandready.agy-notify-v1.0.5.zip"` -> exit 0, **0 `[high]` blockers** (5 expected `[low]` outbound URL notices in `node_modules/@tencent-connect/qqbot-nodejs` and `node_modules/ws`).

## [v1.0.4] - 2026-12-03 22:52

### Summary
- Prevented stale `settings.html` saves from overwriting newly paired `qq.pairedOwners` before a poll tick by merging `/api/qq/status` owners during `persistSettings()` (unless explicitly unbinding).
- Added `notifyResize()` to `refreshQqStatus()` so the settings iframe smoothly resizes when a pairing completes and the paired owner card replaces the pending pairing code banner; bumped version to `1.0.4`.

### Files Changed
- `settings.html` — Merged latest `pairedOwners` / `pendingPairing` from `/api/qq/status` inside `persistSettings()`, passed `preserveLocalPairedOwners` on unbind, and called `notifyResize()` inside `refreshQqStatus()`.
- `package.json`, `agy-plugin.json` — Synced version to `1.0.4`.

### Verification
- `node --test "goodandready.agy-notify\test\agy-notify.test.mjs"` -> 7/7 tests passed (`fail 0`, `337.9027ms`).
- `node "goodandready.agy-notify\scripts\package.mjs"` -> `[OK] Packaged goodandready.agy-notify-v1.0.4.zip (334 files, 1343006 bytes, sha256=90f991e49b4a7ae7a1c070be996fc99f5c0eeb2799c228d6f941fd334629c5c1)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "goodandready.agy-notify\dist\goodandready.agy-notify-v1.0.4.zip"` -> exit 0, **0 `[high]` blockers** (5 expected `[low]` outbound URL notices in `node_modules/@tencent-connect/qqbot-nodejs` and `node_modules/ws`).

## [v1.0.3] - 2026-12-03 22:48

### Summary
- Fixed a UX trap in `settings.html` where filling `AppID`/`AppSecret` and generating a 6-digit pairing code left `qq.enabled` unchecked (`false`), preventing the QQ Bot WebSocket gateway from connecting (causing QQ to reply `"没有连接灵魂无法开始对话"`).
- Added live QQ gateway connection status text (`#qq-live-status`) and 3-second `/api/qq/status` auto-refresh in `settings.html`, and bumped plugin version to `1.0.3`.

### Files Changed
- `settings.html` — Auto-enables `qqEnabled` when clicking "一键生成 6 位配对码" with valid `AppID`/`AppSecret`, displays live `connectionState` / `lastError` / "参数已填 · 未勾启用" warning, saves atomically before polling status, and refreshes `/api/qq/status` every 3 seconds.
- `package.json`, `agy-plugin.json` — Synced version to `1.0.3`.

### Verification
- `node --test "goodandready.agy-notify\test\agy-notify.test.mjs"` -> 7/7 tests passed (`fail 0`, `333.3634ms`).
- `node "goodandready.agy-notify\scripts\package.mjs"` -> `[OK] Packaged goodandready.agy-notify-v1.0.3.zip (334 files, 1342751 bytes, sha256=3a8fc9c25e1084ad910c1d2a5cfcd3c798032551c1345036142a67a65a5805b4)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "goodandready.agy-notify\dist\goodandready.agy-notify-v1.0.3.zip"` -> exit 0, **0 `[high]` blockers** (5 expected `[low]` outbound URL notices in `node_modules/@tencent-connect/qqbot-nodejs` and `node_modules/ws`).

## [v1.0.2] - 2026-12-03 22:45

### Summary
- Fixed native Antigravity 2.0 notification and sound takeover not suppressing host alerts (`enableNotificationsForSpecialEvents`, `notificationService.sendNotification`, `enableSoundsForSpecialEvents`, and `blob:` agent audio playback) and added multi-path `Antigravity` / `Antigravity IDE` `settings.json` support.
- Updated `settings.html` `#takeover-pill` to display live host-switch binding status from `/health` and `/api/native-notify/takeover`, and bumped plugin version to `1.0.2`.

### Files Changed
- `lib/cdp-monitor.mjs` — Bound `core.notificationService.stateStore` in the Antigravity React tree to disable `setEnableNotificationsForSpecialEvents(false)` (backing up `origNotif` to `localStorage` and restoring on disable/`--stop`), wrap `notificationService.sendNotification` and `stateStore.getEnableSoundsForSpecialEvents`, and suppress native `blob:` `HTMLAudioElement.prototype.play` calls while leaving `http://127.0.0.1` plugin audio untouched; added `syncAllPageSuppression()` and `nativeSuppressionStatus`.
- `lib/native-notify-guard.mjs` — Added `resolveDefaultIdeSettingsPaths()` checking both `Antigravity/User/settings.json` and `Antigravity IDE/User/settings.json`.
- `index.mjs` — Exposed `nativeTakeover` in `/health`, triggered `cdpMonitor.syncAllPageSuppression()` immediately on settings sync and `/api/native-notify/takeover`.
- `settings.html` — Updated `#takeover-pill` to display live host-bound takeover status (`已关闭原生开关 · 接管中`).
- `test/agy-notify.test.mjs` — Added `CDP Native Takeover` test suite verifying `stateStore` toggle, `sendNotification`, `blob:` vs local audio play filtering, and clean restoration.
- `package.json`, `agy-plugin.json` — Synced version to `1.0.2`.

### Verification
- `node --check` on `index.mjs`, `lib/cdp-monitor.mjs`, `lib/native-notify-guard.mjs` -> exit 0.
- `node --test "goodandready.agy-notify\test\agy-notify.test.mjs"` -> 7/7 tests passed (`fail 0`, `345.927ms`).
- `node "goodandready.agy-notify\scripts\package.mjs"` -> `[OK] Packaged goodandready.agy-notify-v1.0.2.zip (334 files, 1342003 bytes, sha256=803d17f6037e829e917d105f17065d9ea4b01a5b7e4d985bab4af63102798487)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "goodandready.agy-notify\dist\goodandready.agy-notify-v1.0.2.zip"` -> exit 0, **0 `[high]` blockers** (5 expected `[low]` outbound URL notices in `node_modules/@tencent-connect/qqbot-nodejs` and `node_modules/ws`).
- Note: Live `--daemon` smoke test was not re-run on port `12490` because the user's previously installed `v1.0.0` instance (`PID 13976`) was actively running on port `12490`.

## [v1.0.1] - 2026-12-03 22:38

### Summary
- Added a one-click QQ Open Platform (`https://q.qq.com/`) application shortcut button and an adjacent circular `?` hover/focus tutorial popover in the QQ Bot section of `settings.html`.
- Bumped plugin version from `1.0.0` to `1.0.1` across `package.json`, `agy-plugin.json`, `MAINTENANCE_LOG.md`, and the packaged `.zip`.

### Files Changed
- `settings.html` — Added `.qq-portal-bar`, `#btn-open-qq-platform` (via `window.AGYPluginSettings.openExternalUrl('https://q.qq.com/')`), and `.help-circle` + `.help-popover` hover/focus step-by-step QQ Bot application guide.
- `test/agy-notify.test.mjs` — Added assertions verifying `#btn-open-qq-platform`, `openExternalUrl`, `.help-circle`, `.help-popover`, and strict URL allowlist (`127.0.0.1`/`localhost` + `https://q.qq.com/`).
- `package.json`, `agy-plugin.json` — Synced version to `1.0.1`.

### Verification
- `node --test "goodandready.agy-notify\test\agy-notify.test.mjs"` -> 6/6 tests passed (`fail 0`, `360.3936ms`).
- `node "goodandready.agy-notify\scripts\package.mjs"` -> `[OK] Packaged goodandready.agy-notify-v1.0.1.zip (334 files, 1340204 bytes, sha256=dd06f2338279f6f87e3de7f7d0c8b55d6a6eb3b0cf567c05a5382a6c25d55ff9)`.
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "goodandready.agy-notify\dist\goodandready.agy-notify-v1.0.1.zip"` -> exit 0, **0 `[high]` blockers** (5 expected `[low]` outbound URL notices in `node_modules/@tencent-connect/qqbot-nodejs` and `node_modules/ws`).

## [v1.0.0] - 2026-12-03 22:30

### Summary
- Initial build and independent verification of `goodandready.agy-notify` (AGY Dock `node-cdp` notification, sound workshop, webhook, native notification takeover guard, and Official QQ Bot v2 single-bot multi-session reply routing plugin, adapted from `GooDAnDReaDY/dsh-plugin-notify` with `@tencent-connect/qqbot-nodejs`).
- Caught and verified fix in `lib/qq-bridge.mjs` (`SessionRouter.resolveInboundRoute`): removed `access.action` (`'ok'`) from the spread so `allow`, `deny`, and `reply` actions are preserved accurately across `/allow`, `/deny`, confirm/deny shortcut words, and plain replies.

### Files Changed
- `agy-plugin.json` — AGY Dock `node-cdp` manifest (`schemaVersion: 1`, `hasSettings: true`, `processMatch: "goodandready.agy-notify\\index.mjs"`).
- `package.json`, `LICENSE`, `THIRD_PARTY_NOTICES.md` — ESM package manifest depending only on `@tencent-connect/qqbot-nodejs` (`^1.1.0`, MIT) with full upstream MIT attributions.
- `index.mjs` — Headless `--daemon` / `--stop` lifecycle, singleton PID/port guard, local HTTP API (`127.0.0.1:12490`), settings sync, and notification dispatch.
- `lib/defaults.mjs` — Default schema and `normalizeSettings()`.
- `lib/cdp-monitor.mjs` — Antigravity CDP attachment, transcript watcher, in-app toast & audio playback, and QQ reply delivery.
- `lib/qq-bridge.mjs` — Official QQ Bot v2 bridge and `SessionRouter` (`#A1`/`#A2` session tags, quote-reply `msg_id` override, `#tag` prefix, `/use #A1`, `/pair` 6-digit pairing security, `/allow` & `/deny`).
- `lib/sound-engine.mjs` — 18 built-in synthesized sounds (`minimal`, `brand`, `animal`) with 22050 Hz 16-bit mono PCM WAV renderer (`renderBuiltinWavBuffer`) plus safe custom audio upload/storage/deletion (`user-sounds/`).
- `lib/native-notify-guard.mjs` — Atomic backup, disable, and lossless restoration of Antigravity IDE `User/settings.json` notification keys plus CDP suppression flag.
- `lib/webhooks.mjs` — Feishu, WeCom, DingTalk, Slack, Discord, and Custom webhook dispatchers, Windows Toast helper, and cross-midnight DND evaluation (`isInDndWindow`).
- `settings.json`, `settings.html` — Offline-capable self-contained settings UI (`window.AGYPluginSettings`) with native takeover warning modal, sound workshop + Web Audio preview, QQ 6-digit pairing generator, webhook tester, and Gemineko coexistence toggle.
- `scripts/package.mjs` — Zip-Slip-safe `.zip` packager outputting `dist/goodandready.agy-notify-v1.0.0.zip`.
- `test/agy-notify.test.mjs` — `node --test` unit & hygiene suite covering QQ routing/pairing, sound engine & WAV headers, custom upload validation, native notification backup/restore, DND cross-midnight logic, manifest contract, and UI/source hygiene.

### Verification
- `node --test "goodandready.agy-notify\test\agy-notify.test.mjs"` -> 6/6 tests passed (`fail 0`, `332.7586ms`).
- `node "goodandready.agy-notify\scripts\package.mjs"` -> `[OK] Packaged goodandready.agy-notify-v1.0.0.zip (334 files, 1339158 bytes, sha256=6c4cc7d63cdf2aed9a1a2c22162718145adc28e57616bb1c0e6f1eddbb0dd374)`.
- Zip archive central-directory check -> 334 entries; top-level files `agy-plugin.json`, `index.mjs`, `LICENSE`, `package.json`, `settings.html`, `THIRD_PARTY_NOTICES.md`; 0 forbidden entries (`user-sounds/`, `settings.json`, `test/`, `scripts/`, Zip-Slip, `.exe/.dll/.bat/.cmd`).
- `node "d:\Documents\codex\agy plugins mannager\scripts\scan-plugin.mjs" "goodandready.agy-notify\dist\goodandready.agy-notify-v1.0.0.zip"` -> exit 0, **0 `[high]` blockers** (5 expected `[low]` outbound URL notices in `node_modules/@tencent-connect/qqbot-nodejs` and `node_modules/ws`).
- Daemon lifecycle smoke test (`--daemon` -> `GET /health` -> `GET /api/sounds/file/brand-fruit-tritone` -> idempotent `--daemon` -> `--stop`) -> `startupMs: 293`, `GET /health` HTTP 200 in `2 ms` (`cdpPort: 8857`, `attachedPages: 1`, `qqState: "idle"`), `GET /api/sounds/file/brand-fruit-tritone` HTTP 200 `audio/wav` (`37970` bytes, `RIFF/WAVE`), second `--daemon` exited 0 in `171 ms`, `--stop` exited 0 in `167 ms`, `plugin.pid` removed, and `Get-CimInstance Win32_Process` confirmed `0` lingering `goodandready.agy-notify` `node.exe` processes.
