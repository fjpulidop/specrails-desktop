# MCP response envelope of `specrails_mission`

The catalog's tools answer with envelope v2 ([MCP v2](mcp-v2.md#envelope-v2-coreenvelopets)). The one tool on the
older path is the in-app agent's own `specrails_mission`, registered with `registerTieredTool`
([types.ts](../../server/mcp/tools/types.ts)), which wraps every answer in the envelope of
[envelope.ts](../../server/mcp/tools/envelope.ts). The same file holds the shared error codes and the mapping from a
refused loopback route to a code, which envelope v2 builds on. User-facing overview:
[The Specrails MCP server](../mcp.md).

## Success

```ts
{ ok: true, summary: string, status?: string, data: unknown,
  next?: Array<{ tool: string, args: object, why: string }> }
```

- Returned twice: as JSON text in `content[0]` and as `structuredContent` (the tool advertises the envelope keys as
  its `outputSchema`, structural only).
- `data` is the action's payload. `summary`: one or two plain sentences; an action without its own words gets a
  generic one. A handler adds its own metadata by returning `toolResponse(data, meta)`; the tool's `summarize`
  supplies it for `subagent_wait` and `subagent_list`.
- `next` suggests follow-up calls with exact arguments. A suggestion is never a permission.

## Errors

```ts
{ ok: false, summary: string,
  error: { code, message, retryable, choices?, next?, http?, backendCode?, resend? } }
```

The result also sets `isError: true`. Codes are stable:

| Code | From |
| --- | --- |
| `invalid_input` | HTTP 400/422, a missing or malformed argument |
| `unauthorized` | HTTP 401/403, a disabled tier, an expired agent capability |
| `not_found` | HTTP 404, an unknown project/item/conversation (with `choices` when known) |
| `conflict` | HTTP 409/412, an already answered question |
| `rate_limited` | HTTP 429 (retryable) |
| `provider_unavailable` | HTTP 502/503/504, timeouts, an unavailable project database (retryable) |
| `ambiguous` | No project selected, `repository_required`; `choices` lists the valid values |
| `confirmation_required` | A call that needs the person's yes |
| `internal` | Anything else |

`message` is the backend's prose (`error`/`detail`/`message`), never the raw `API GET … → 404: {json}` dump;
`backendCode` keeps a machine code, and `http` names the loopback route that answered. Envelope v2 adds `stale`,
`held`, `budget_exceeded` (a spend limit is reached) and `not_implemented`.

## Tiers

`specrails_mission` resolves its tier per call: `subagent_start` is AI-spawn (it starts a paid provider run), every
other action is read. The harness actions (`intent`, `spec`, `decide`, `amend`, `prove`, `verify`, `deliver`,
`stop`) act only on the mission's own Spec and carry the harness's own rules. The tool is registered for in-app
sessions only, so it is governed by the mission's mode (live or alone), never by an external client's confirmToken.
