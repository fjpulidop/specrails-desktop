# MCP v2 settings coverage

Every setting a person can change in the Specrails window, where it lives in the GUI, and the MCP v2 call that reads
and changes it. Audited against `client/src/features/settings/**` (App Settings, the ⌘K settings registry
`settings-registry.ts`, Project Settings `project-settings-sections.tsx`) and the toggles elsewhere that persist a
setting. Contracts: [mcp-v2.md](mcp-v2.md). Tests: `server/mcp/v2/tools/settings.test.ts` ("coverage of the Settings
window"), `integrations.test.ts`, `server/mcp/mcp-admin-router.test.ts`.

Rules every row follows:

- **Same validation as the GUI.** A `set` goes through the route the window uses (loopback), after a strict check of
  its own where the route would silently ignore a bad value (caps, retention days).
- **`source`** of every effective value: `default`, `app`, `project`, `env`, `os`.
- **Confirmation policy.** `risky` for a change that lowers a safeguard or runs commands; `costly` for raising or
  removing a spend limit (above "Ask before spending"); `external` for an outside address or text leaving the machine;
  `irreversible` for what cannot be taken back. Turning an MCP tier **on** needs the person's yes in the client's own
  dialog (a confirm token is not enough).
- **Window-only settings are named, with the reason.** `specrails_settings(get)` without a section lists them under
  `guiOnly`; a `set` of one answers `settings.error.gui_only` with the reason instead of "unknown key".

Status: **rw** read and write (before this audit), **added** new in MCP with this audit, **policy**/**source** an
existing key that gained its confirmation class or its source, **action** a one-off operation (not a stored setting) on
another tool, **GUI-only** with the reason, **API-only** a route with no GUI control.

## App Settings (native window)

| Setting | GUI location | MCP call | Status |
|---|---|---|---|
| Theme | Appearance ▸ Theme | `settings(set, appearance, {theme})` | rw |
| Language | Appearance ▸ Language | `settings(set, language, {language})` (`os` when unset) | rw |
| Density | Appearance ▸ Density | — | GUI-only: kept in the window's own storage (`localStorage`), which the server cannot reach |
| Reduce motion | Appearance ▸ Motion | — | GUI-only: window storage |
| Replay the platform tour | Appearance ▸ Onboarding | — | GUI-only: an in-window walkthrough, not a setting |
| Interface (adapt to what I use / show everything) | Appearance ▸ Interface; sidebar *Show everything* | `settings(set, interface, {level})` (`auto` \| `full`; `info`: effective level, baseline, concepts, reasons, usage) | **added** |
| "Coming from Claude Code / Codex" hints already shown | Appearance ▸ Interface ▸ Show the tips again; a hint's × | `settings(set, interface, {hintsSeen})` (`[]` shows them again) | **added** |
| Agent thinking halo | Effects | — | GUI-only: window storage |
| Summary language | Code ▸ Code Explorer | `settings(set, code, {language})` | rw |
| Summary monthly limit | Code ▸ Code Explorer | `settings(set, code, {monthlyBudgetUsd})` (costly raise) | rw |
| Terminal font family, font size, render mode, copy on select, shell integration, notify on completion, image rendering, long-command threshold, quick script (9) | Terminal | `settings(set, terminal, {…})` (route `validatePartial`) | rw, **source** added (`app` / `default`) |
| Terminal browser shortcut URL | Terminal | `settings(set, terminal, {browserShortcutUrl})` | rw, **policy** added: external |
| Notifications on/off, categories, sound, dock badge, muted projects (5) | Notifications | `settings(set, notifications, {…})` (route `applyAttentionPrefsPatch` rejects unknown fields) | rw, **source** added (per key, `categories.<id>`) |
| Provider connections (local / OpenAI-compatible) | Specrails Agents ▸ Providers | `providers(runtime_save)` (remote URL: external), `providers(runtime_list)` | rw |
| Test a connection | Specrails Agents ▸ Providers | `providers(runtime_test)` | action |
| Allow sub-agents (project-less missions) | Specrails Agents ▸ Sub-agents | `settings(set, app, {allowSubagents})` (on: risky) | rw |
| Run sub-agents with | Specrails Agents ▸ Sub-agents | `settings(set, app, {subagentRuntime})` | rw |
| Mission connectors (per provider, per connector) | Specrails Agents ▸ Mission connectors | `settings(set, connectors, {provider, name, enabled})` | rw, **source** added (`<provider>/<name>`: `app` when turned off), **policy** added: turning one back on is risky |
| Fresh sessions at plan steps (automatic session renewal: mode, share, size) | Advanced ▸ Fresh sessions at plan steps | `settings(set, sessions, {sessionRenewal})` (no project; `null` = defaults); `get` adds `effective` | rw |
| Your own Claude Code / Codex setup in Specrails sessions (carry on/off) and its inventory | Project settings ▸ Agent instructions, Welcome (one summary line, read-only) | `settings(set, user_environment, {carry})`; inventory `system(environment)` (`project` adds that project's own scope) | rw, **source** (`app` when turned off) |
| Subscription usage | Subscription usage | `insights(quota)` | read only (nothing to change) |
| MCP server on/off | MCP | — | GUI-only: it is the server the client talks through (off cuts the session; on cannot be asked of a server that is off) |
| MCP tiers: write, ai-spawn, destructive | MCP ▸ Permissions | `settings(set, mcp, {write, aiSpawn, destructive})` (on: risky, in-client dialog only; reachable while a tier is off) | rw |
| Ask before spending (USD) | MCP ▸ Preferences | `settings(set, mcp, {confirmAboveUsd})` or `settings(set, budget, {confirmAboveUsd})`, both through `PATCH /mcp-admin/preferences` (0–1000, cents) | **added**; any value but 0 is risky |
| Ask in the client's own dialog (confirmations) | — (no GUI control; `desktop_settings.mcp_confirm_in_client`) | `settings(set, mcp, {confirmInClient})` | **added**, and the route `PATCH /mcp-admin/preferences` now takes it |
| Ask in the client's own form (choices) | — (`mcp_choices_in_client`) | `settings(set, mcp, {choicesInClient})` | **added** (same route) |
| Connect Claude Code / Codex | MCP ▸ Connect | — | GUI/CLI-only: edits another app's configuration file; Settings ▸ MCP ▸ Connect or `specrails-desktop mcp connect` |
| Copy / regenerate the MCP token | MCP ▸ Token | — | GUI-only: the secret the client signs in with; regenerating closes the open sessions |
| External MCP servers (discovered and custom) | MCP ▸ External servers | `settings(set, external_mcp, {servers})` (env values write-only; enabling: risky) | rw |
| Mobile companion on/off | Mobile | `settings(set, mobile, {enabled})` → `integrations(mobile, op enable/disable)` (enable: risky) | rw |
| Revoke a paired device | Mobile | `settings(set, mobile, {revokeDevice})` → `integrations(mobile, op revoke)` (irreversible) | rw |
| Rotate the gateway certificate | Mobile | `settings(set, mobile, {rotateCert: true})` → `integrations(mobile, op rotate)` (irreversible: every device pairs again) | **added** |
| Pair the web companion | Mobile ▸ Pair | `specrails_integrations(mobile)` `options.op: pair`, `pair_approve`, `pair_cancel` | By a short code. `pair_approve` needs the person's own yes in a dialog of the client; an agent of the app can do neither `pair` nor `pair_approve`. The QR pairing stays GUI-only: it scans a QR code between the two devices |
| Remove a registered project | Projects | `projects(unregister)` | action |
| Daily spend limit (shown here) | Advanced ▸ Spend alerts | `settings(set, budget, {dailyBudgetUsd})` | rw |
| Keep the machine awake (`runs` / `always` / `off`; `runs`: while agents work) | — (no GUI control yet; the status-bar toggle is a separate native assertion) | `settings(set, app, {keepAwake})`; live state in `settings(get, app).power` | **added** |
| Rails at once (1 to 4) | Advanced ▸ Rails at once | `settings(set, app, {railCapacity})` | rw |
| Webhooks (add, edit, enable, delete, test) | Webhooks | `settings(set, webhooks, …)` → `integrations(webhooks)` (URL: external; delete: irreversible) | rw |
| Update channel | Updates | `settings(set, app, {updateChannel})` | rw |
| Update Core automatically | Updates ▸ Specrails Core | `settings(set, app, {coreAutoUpdate})`; state in `system(updates).core.auto` | rw |
| App / Core update | Updates | `system(updates)` (apply: irreversible) | action |
| Report a problem | About | `system(report)` | action |
| Cloud account: sign in, sign out | Profiles | `projects(profiles, op sign_in / sign_out)`: the person opens the address it gives; `op list` with `waitMs` waits for them | action |
| Cloud account: delete it | Profiles | `projects(profiles, op delete_account)`: the person types their GitHub name and says yes in their client's dialog; not from a phone | action |
| Computers and phones: let one in, compare letters, rename, remove | Profiles | `projects(profiles, op confirm / approve / compare / rename_computer / remove_computer)`; the letters are the ones the person reads on the other one | action |
| Notices to a phone while Companion is closed: this computer sends them or not, send a test | Profiles | `projects(profiles, op phone_notices)` with `options.send`, `op test_notice`; how the last one went in `op list` (`computers[].notices`); not from a phone. The phone turns them on for itself, in Companion | rw |
| Keys of the profiles: change them now, go on without something, put back what does not open | Profiles | `projects(profiles, op change_keys / go_on_without / write_over)`; not from a phone | action |
| Recovery code: create, use | Profiles | `projects(profiles, op recovery_create / recovery_use)`, to and from a private file the person names (`options.file`) | action |
| Profiles: create, rename, delete, sync now | Profiles | `projects(profiles, op create / rename / delete / sync)` | rw |
| Project in a profile: put it in, open one here, stop here, take it out of the cloud | Profiles; the project menu | `projects(profiles, op share / open / leave / remove)` | rw |
| Which projects are shown (a profile, only this computer, all) | Title bar ▸ profile menu | `projects(profiles, op use)` | rw |
| A change made on two computers | Profiles | `projects(profiles, op resolve)`; `op list` brings both texts | action |
| Settings window size and position | the window | — | GUI-only: window geometry in window storage |

## Project Settings

| Setting | GUI location | MCP call | Status |
|---|---|---|---|
| Repositories (add, edit, remove) | General ▸ Repositories | `projects(repository_add / repository_update / repository_remove)` | rw |
| Verification commands | Agent runtime ▸ Verification | `settings(set, verification, {verification})` | rw, **policy** added: risky (they run on this machine) |
| Setup commands | Agent runtime ▸ Verification | `settings(set, verification, {setup})` | rw, **policy** added: risky |
| Accept the commands that wait (written on another computer or a phone) | Agent runtime ▸ Verification | `settings(set, verification, {accept: <id>})`; `get` says who wrote them, which ones they are and `inUse` | rw, **policy** added: risky; refused to a phone and to the agent of a mission |
| Use the suggested commands | Agent runtime ▸ Verification | `settings(set, verification, {useSuggestions: true})`; `get` with `view: detail` lists them | rw, **policy** added: risky |
| Environment plan | Agent runtime | `settings(set, environment_plan, {apply})` | rw |
| Allow sub-agents (project) | Sub-agents | `settings(set, subagents, {allowSubagents})` (on: risky) | rw, **source** fixed: the default is on (it read as `project` when unset) |
| Run sub-agents with (project) | Sub-agents | `settings(set, subagents, {subagentRuntime})` | rw |
| MCP servers in missions (app list / only these) | Sub-agents ▸ Helpers and MCP servers | `settings(set, agent_mcp, {agentMcpServers})`; `get` lists the detected names | rw |
| Fresh sessions at plan steps (project override) | Sub-agents ▸ Fresh sessions at plan steps | `settings(set, sessions, project, {sessionRenewal})` (`null` = the app's); `get` adds `effective` | rw |
| Integration branch | Branch | `settings(set, branch, {integrationBranch})`; `get` adds the resolved branch | rw |
| Env passthrough names | Environment | `settings(set, env, {worktreeEnvPassthrough | addNames | addScanned})`, `settings(env_scan / env_status)` | rw |
| Copy env files into worktrees | Environment | `settings(set, env, {worktreeEnvFiles})` (on: risky) | rw |
| Agent environment (inherit / minimal) | Environment | `settings(set, env, {agentEnvMode})` (inherit: risky) | rw |
| Work slots (execution slot classes; `heavy` preset) | Environment ▸ Work slots | `settings(set, slots, {executionSlots})`; `get` adds `available` (the Core supports slots) and `presets.heavy`; live holders and release: `system(slots)` | rw |
| Project spend limits (daily, weekly, monthly, run) | Spend limits / Analytics | `settings(set, budget, project, {…})` or `insights(limits_set)` (raise above the threshold or removal: costly) | rw |
| Agent audit retention (days) | Agent audit | `settings(set, telemetry, {agentAuditRetentionDays})` | rw |
| Agent instructions (project's own; '' inherits the app-wide ones) | Agent instructions | `settings(set, agent_instructions, {instructions})` (`info`: `effective`, `global`, `file`) | **added** (a change always confirms; the text is untrusted data) |
| Project rules (inventory, spec from a rule) | Rules | `settings(get, rules)` | read; running the inventory is an action in the window |
| Terminal overrides (the 10 terminal fields; null clears one) | Terminal | `settings(set, terminal, project, {…})` (`source`: `project` / `app`) | rw |
| Recently deleted (restore, purge) | Recently deleted | `specs(trash / restore / purge)` | action |

## Elsewhere in the app

| Setting | GUI location | MCP call | Status |
|---|---|---|---|
| App spend limits (daily, weekly, monthly, run) | Analytics | `settings(set, budget, {…})` or `insights(limits_set, scope app)` (costly raise or removal) | rw |
| Jira connection | Integrations | `integrations(jira_connect / jira_disconnect)` (external) | rw |
| Headroom and plugins | Plugins | `integrations(plugins_*)` | rw |
| UI mode, native surfaces, sidebar, filters, panel sizes and other layout state | across the window | — | GUI-only: window storage |

## Routes with no GUI control

| Setting | Route | MCP call | Status |
|---|---|---|---|
| In-client confirmations and choices | `PATCH /mcp-admin/preferences` | `settings(set, mcp, …)` | **added** (above) |
| Server port | `PUT /settings` | `settings(get, app)` shows the port | API-only, not exposed: the port needs a restart |

## Summary

The rows above are the settings that exist after the cut to one catalog. Sections:
app `app`, `appearance`, `interface`, `language`, `notifications`, `code`, `terminal`, `mobile`, `webhooks`,
`external_mcp`, `mcp`, `connectors`, `user_environment`; project `subagents`, `branch`, `env`,
`budget` (the spend limits), `telemetry`, `rules`, `verification`, `environment_plan`, `agent_instructions`,
`agent_mcp`, `sessions`, `slots`. Window-only keys are listed with their reason in `settings(get).guiOnly`
(`appearance.density`, `appearance.reduceMotion`, `appearance.agentThinkingHalo`, `appearance.windowLayout`,
`mcp.enabled`, `mcp.connect`, `mcp.token`, `mobile.pair`).
