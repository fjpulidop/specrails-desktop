# Using Specrails with the Codex CLI

Install the `codex` CLI, sign in, and add a project with Codex checked. Missions, Specs, rails and Analytics work as they do with Claude. The rest of this page is detail.

## Prerequisites

| What | Why | How |
|---|---|---|
| `codex` CLI ≥ 0.128.0 | Older versions lack the `exec --json` and `exec resume` behaviour Specrails relies on | Install it the way Codex documents |
| Sign-in | Codex needs ChatGPT sign-in or an API key | `codex login`, or set `OPENAI_API_KEY` |
| `git` | Checkouts and delivery | Your usual installer |

The **Add project** dialog checks prerequisites live: the Codex checkbox is disabled with a "not found" hint when the binary is not on `PATH`, and **More info** shows install commands.

## Several providers in one project

A project can use Claude and Codex (and the other registered providers) together. Each mission picks its provider, model and reasoning in its runtime selector; the terminal's **Open AI CLI** menu opens either CLI. A rail is built by the provider of the conversation that launched it, else the project's provider.

## Models and reasoning

The model list and its order live in `server/providers/codex-adapter.ts`. Older models that Codex no longer lists stay selectable so stored choices keep working. Reasoning choices follow each model: some offer `low` to `ultra`, others stop at `max` or `xhigh`; none offers `minimal`. A model can require a newer CLI than the 0.128.0 floor (`minCliVersion` in the adapter); with an older CLI that turn fails with the CLI's own error, which Specrails shows.

## Estimated cost

Codex does not report cost. Specrails estimates it from the recorded tokens (input, output, cached input) and the local price list in `server/modules/accounting/runtime/pricing.ts`, and marks the figure as estimated: a `~` in Analytics and a note on the totals. A model missing from the price list gets no cost rather than a guess. See [Tracking cost](tracking-cost.md).

## MCP servers

For MCP servers outside the managed plugins, use Codex's own configuration. Codex sessions started by Specrails read it. **Settings → AI providers → Connectors in missions** turns individual servers off for missions.

## Troubleshooting

- **"codex binary not found"**: install the CLI and restart the app so PATH refreshes. `GET /api/setup-prerequisites` shows the absolute path Specrails resolved.
- **"codex 0.120.0 is older than required 0.128.0"**: upgrade.
- **Cost shows `—` although tokens are recorded**: the model is missing from the price list. Update `pricing.ts`.
- **Long conversations cost more per turn**: every turn re-sends the earlier conversation, as with Claude.

## Turning Codex off

Set `SPECRAILS_CODEX_BETA=0` in the environment the app starts with. Only the exact string `0` turns it off (the older `SPECRAILS_HUB_CODEX_BETA` is read when the new name is unset). `GET /api/available-providers` then reports `codex: false` and new Codex projects are refused; existing ones keep working.

## For developers

- `server/providers/codex-adapter.ts`: the adapter, models and version floor. Fixtures under `server/providers/__fixtures__/codex/`.
- `server/providers/codex-live-session.ts`: the long-lived session used by missions.
- `server/modules/accounting/runtime/pricing.ts`: price list and estimates.
- `server/plugins/codex-mcp.ts`: `codex mcp add/remove/list` with a per-project `CODEX_HOME`.

See also [Adding a provider](internals/adding-a-provider.md).
