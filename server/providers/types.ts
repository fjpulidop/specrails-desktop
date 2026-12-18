// Provider adapter contract.
//
// Managers (chat, queue, agent-refine, setup, profile, plugin, explore-cwd,
// result-event, project-router) consume this contract exclusively for
// spawn-time decisions. Branching on `adapter.capabilities.*` is fine;
// branching on `provider === 'claude'` is forbidden.
//
// Spec: openspec/specs/multi-provider-architecture/spec.md

export type ProviderId = string

export type SpawnAction =
  | 'chat-turn'
  | 'chat-resume'
  | 'chat-stream'
  | 'rail-job'
  | 'spec-gen'
  | 'agent-refine'
  | 'setup-enrich'
  | 'setup-enrich-resume'
  | 'auto-title'

/** Reasoning-effort tiers, shared by the spawn layer and the UI selectors.
 *  This is the cross-provider SUPERSET — each adapter advertises the subset it
 *  actually accepts via `capabilities.reasoningEfforts` (claude adds `xhigh`,
 *  codex adds `minimal` plus the GPT-5.6 tiers `max`/`ultra` — `ultra` is
 *  Sol-only upstream and codex clamps/rejects it on other models; legacy
 *  rail/loop surfaces keep their own low|medium|high validation). */
export type ReasoningEffort = 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra'

export interface SpawnOptions {
  /** Scoped coordinated runs must keep the workspace sandbox on, including first rail invocation. */
  scopedWorkingDirectories?: boolean
  prompt: string
  systemPrompt?: string
  model: string
  sessionId?: string
  /**
   * Effective tool boundary for output-only/read-only invocations. Adapters map
   * `read-only` to their verified native control: Claude plan mode plus its
   * Read/Grep/Glob allowlist, Codex's read-only sandbox, and Gemini plan mode.
   * Adapters without a verified native equivalent MUST reject the invocation
   * before spawn. Ignoring this field would turn a permission boundary into
   * prompt-only guidance.
   */
  toolPolicy?: 'default' | 'none' | 'read-only'
  /**
   * With `toolPolicy: 'read-only'`, keep the MCP servers registered for this
   * invocation callable (the app-governed `specrails_*` operator surface used by
   * missions). The workspace boundary stays native: no built-in tool may write
   * files or run commands. Claude drops plan mode and `--safe-mode` (plan mode
   * makes the model refuse state-changing MCP calls and `--safe-mode` unloads
   * `--mcp-config` servers — verified on claude 2.1.299) and instead exposes only
   * read-only built-in tools. Adapters whose read-only mode already keeps MCP
   * tools callable (Codex read-only sandbox, the local runner) ignore it. Gemini
   * additionally needs the plan-mode MCP policy file the mission MCP wiring
   * passes through `extraArgs`. Ignored when `toolPolicy` is not `read-only`.
   */
  retainMcpTools?: boolean
  /**
   * `disabled` removes the provider's own sub-agent tool from this invocation
   * (Claude's `Agent`, legacy name `Task`), so its definition is not sent with
   * every request. Missions set it from the "Allow sub-agents" setting, the same
   * source Core sessions use for `policy.subagents`. Providers without a
   * sub-agent tool (Codex, Gemini, Kimi, local engines) ignore it. Omitted =
   * the provider's default tool set.
   */
  nativeSubagents?: 'disabled'
  /**
   * Reasoning effort for this invocation. Honoured only by providers whose
   * `capabilities.supportsReasoningEffort` is true: claude emits the native
   * `--effort <level>` flag; codex emits `-c model_reasoning_effort=<value>`.
   * Providers without support (gemini — no per-invocation knob) MUST ignore it.
   */
  reasoning_effort?: ReasoningEffort
  /** Bound on agentic tool-use turns. Honoured iff the provider supports it. */
  maxTurns?: number
  /** Pre-extracted text blocks for attachments (image refs or extracted text). */
  attachmentTextBlocks?: string[]
  /**
   * Absolute paths to image attachments for providers with a native image flag
   * (codex `-i/--image <FILE>...`). Providers without one (claude/gemini) ignore
   * this and rely on `@<abs-path>` refs already folded into `prompt`. Honoured
   * only when `capabilities.supportsImageInput` is true.
   */
  imagePaths?: string[]
  /** Additional argv to forward verbatim (provider-specific extras). */
  extraArgs?: string[]
  /**
   * Load the user's full Claude environment for this spawn (claude only).
   * When true the claude adapter emits `--setting-sources user,project,local`
   * instead of the isolated `project,local`, so the developer's user-scope,
   * plugin-bundled, and connector MCP servers (the ones `claude mcp add` /
   * plugins register) are discovered. Gated behind the Add Spec "My approved
   * MCPs" toggle — it also re-loads user CLAUDE.md memory + hooks, which the
   * isolated default intentionally excludes.
   */
  loadUserEnv?: boolean
}

export type AdapterEvent =
  | { kind: 'text-delta'; text: string }
  /** `input`: the full tool input, when the adapter has it (todo tools read it; previews are cut at 200 chars). */
  | { kind: 'tool-use'; name: string; inputPreview: string; input?: unknown; toolUseId?: string }
  // A tool call's result frame (claude `user`-role `tool_result` blocks).
  // `toolUseId` correlates back to the originating tool-use; `outputPreview`
  // is a bounded text projection for activity surfaces, never the full blob.
  | { kind: 'tool-result'; toolUseId?: string; outputPreview: string; isError?: boolean }
  | { kind: 'session-started'; sessionId: string }
  // An image the provider generated in this turn, saved locally at `path`
  // (Core `turn.image`). The host copies it into the conversation before use.
  | { kind: 'image'; imageId: string; path: string; mimeType: string }
  // `isError`: the provider flagged the turn's result as an error (claude
  // `is_error: true` — e.g. a usage/rate limit notice returned AS the reply).
  | { kind: 'result'; payload: Record<string, unknown>; isError?: boolean }
  // Provider reported an explicit failure for the turn (e.g. codex
  // `turn.failed` / top-level `error`). Carries the human-readable reason so
  // callers can surface it instead of swallowing it into `{ kind: 'other' }`.
  | { kind: 'error'; message: string }
  | { kind: 'other'; type: string; raw: Record<string, unknown> }

export type AdapterEventParseResult = AdapterEvent | readonly AdapterEvent[] | null

export interface NormalisedResult {
  tokens_in?: number
  tokens_out?: number
  tokens_cache_read?: number
  tokens_cache_create?: number
  /** Only populated when the provider reports cost natively. Estimation is
   *  the caller's job (see server/modules/accounting/runtime/pricing.ts). */
  total_cost_usd?: number
  num_turns?: number
  model?: string
  duration_ms?: number
  duration_api_ms?: number
  session_id?: string
}

export interface DetectionResult {
  installed: boolean
  executable: boolean
  version?: string
  meetsMinimum?: boolean
  /** Human-readable error / hint when not usable. */
  error?: string
}

export interface ProviderCapabilities {
  /** CLI supports resuming a session by id natively (no synthetic id workaround). */
  nativeResume: boolean
  /** CLI emits JSONL events natively (e.g. `--json` or stream-json). */
  nativeStreamJson: boolean
  /** CLI reports `total_cost_usd` in its terminal event. */
  nativeCostUsd: boolean
  /**
   * CLI emits enough usage telemetry for Desktop to report aggregate token and
   * cost totals. Optional/absent means yes for backwards compatibility.
   *
   * This is distinct from `nativeCostUsd`: Codex and Gemini report tokens that
   * Desktop can price locally. A provider that reports neither sets this false
   * so callers preserve "unavailable" instead of manufacturing zeroes.
   */
  reportsUsage?: boolean
  /** CLI honours environment variables for OTLP export. */
  nativeOtelEnv: boolean
  /** Provider runtime reads `SPECRAILS_PROFILE_PATH` env var. */
  profileEnvSupport: boolean
  /** CLI accepts a `--system-prompt`-style flag. When false, the adapter folds
   *  the system prompt into the user prompt before spawning. */
  systemPromptArg: boolean
  /** Permission level this provider's mission sessions run with in Core agent
   * sessions (mirrors its legacy mission flags). Omitted = workspace-write. */
  sessionPermissions?: 'bypass' | 'workspace-write' | 'read-only'
  /**
   * How a read-only mission maps onto a Core agent session while keeping MCP
   * tools callable. `permissions` replaces `sessionPermissions`; `tools: 'read-only'`
   * asks the Core driver for its read-only tool set (requires driver
   * `toolFiltering`). Omitted = no verified read-only session mapping: the
   * mission keeps the legacy session policy and the limitation is documented.
   */
  missionReadOnlySession?: { permissions: 'bypass' | 'workspace-write' | 'read-only'; tools: 'default' | 'read-only' }
  /**
   * Project sidebar chat must fold its dynamic app system prompt into the user
   * turn. Explore remains grounded by the provider instruction file in its
   * isolated cwd, avoiding duplicate long-form framing.
   */
  foldProjectChatSystemPrompt?: boolean
  /**
   * CLI supports a persistent multi-turn stdin transport (claude
   * `--input-format stream-json` keeping one child alive across turns). When
   * true, the Explore fast-path may reuse a single long-lived child instead of
   * respawning per turn. Optional — absent/false means spawn-per-turn only.
   */
  persistentStdin?: boolean
  /** Native mission input transport. The provider accepts updates during an
   * active invocation; MCP-boundary delivery remains the fallback elsewhere. */
  liveInputTransport?: 'claude-stream-json' | 'codex-app-server'
  /**
   * Provider honours `SpawnOptions.reasoning_effort` via a per-invocation knob:
   * claude with the native `--effort <level>` flag, codex with
   * `-c model_reasoning_effort=<value>`. The UI shows the effort selector when
   * true. Optional — absent ⇒ false (e.g. gemini, which has no per-spawn knob —
   * only settings.json thinking levels); such adapters MUST ignore the value.
   */
  supportsReasoningEffort?: boolean
  /**
   * The effort tiers this provider's CLI actually accepts, in ascending order.
   * Drives per-provider effort selectors (e.g. the agent chat). Absent/empty ⇒
   * no selector (gemini). Only meaningful when `supportsReasoningEffort`.
   */
  reasoningEfforts?: readonly ReasoningEffort[]
  /**
   * CLI can vision-load image attachments. codex: native `-i/--image <FILE>...`
   * (verified). claude: `@<abs-path>` in the prompt, resolved natively. gemini:
   * no dedicated flag — default false until a live `-p @path` vision test passes.
   * Managers gate the composer's image affordance on this flag, never on `id`.
   * Optional — absent ⇒ false.
   */
  supportsImageInput?: boolean
  /** Provider can execute Specrails-owned structured transforms. */
  structuredActions?: boolean
  /**
   * Non-default tool boundaries that the CLI enforces natively in headless
   * mode. Absence/empty means output-only and read-only actions MUST fail
   * closed; prompt wording is never a permission boundary.
   */
  toolPolicies?: readonly Exclude<NonNullable<SpawnOptions['toolPolicy']>, 'default'>[]
  /** Desktop may expose provider-aware execution profiles. */
  profiles?: boolean
  /**
   * Provider accepts user-configured model aliases beyond Desktop's static
   * discovery catalog. Profile validation still requires a non-empty model
   * string through the JSON schema and preserves it byte-for-byte.
   */
  customModelAliases?: boolean
  /** Desktop may discover and invoke provider-native Specrails role skills. */
  customRoles?: boolean
  /**
   * Provider headless mode does not intercept its interactive slash-skill
   * syntax, so Desktop must materialize the installed skill prompt before any
   * generic Claude command-file fallback runs.
   */
  materializeHeadlessSkills?: boolean
  /** Provider can run the provider-owned Freestyle workflow. */
  freestyle?: boolean
  /** Desktop can safely opt into user-scoped MCP configuration. */
  userMcp?: boolean
}

/** A cheaper tier of a provider's catalog: `model` null = the mission's own model (only the effort is lowered). */
export interface ProviderRoleTier {
  model: string | null
  effort?: ReasoningEffort
}

/** See `ProviderAdapter.sessionRoles`. */
export interface ProviderSessionRoles {
  /** Directory, relative to the session cwd, the provider reads agent definitions from. */
  readonly dir: string
  /** Definition format (rendered by the agent-roles module). */
  readonly format: 'claude-agent-md' | 'codex-agent-toml'
  /** Cheaper tiers of this provider; a missing tier keeps the mission model. */
  readonly tiers: { readonly balanced?: ProviderRoleTier; readonly fast?: ProviderRoleTier }
  /**
   * Rank of a model of this provider (higher = stronger), so a helper is never
   * routed UP from the mission's model. Null = unknown (the helper then keeps
   * the mission model: nothing changes silently).
   */
  modelRank(model: string | null): number | null
}

/** See `ProviderAdapter.userEnvironment`. */
export interface ProviderUserEnvironment {
  /** Layout of the person's own configuration, read by `server/modules/user-environment`. */
  readonly format: 'claude-code' | 'codex'
  /** Environment variable that relocates the provider's config home (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`). */
  readonly homeEnv: string
  /** Config home under the person's home directory when `homeEnv` is unset (`.claude`, `.codex`). */
  readonly homeDir: string
  /**
   * How Specrails agent sessions get the person's user scope. `native`: the
   * CLI reads it itself (Codex runs on the person's own CODEX_HOME). `carried`:
   * sessions start with the user scope off (Claude `--setting-sources
   * project,local`, an argv Core owns), so Desktop carries it into the session
   * directory: hooks and enabled plugins in the local settings beside the policy
   * hook, skills, commands and sub-agents as links, the instructions as a rule.
   */
  readonly sessions: 'native' | 'carried'
}

export interface ProviderAdapter {
  readonly id: ProviderId
  readonly displayName: string
  readonly binary: string
  readonly minCliVersion: string | null

  // Filesystem conventions
  readonly projectDirName: string
  readonly instructionsFilename: string
  readonly mcpRegistration: 'project-json' | 'cli-add'

  // Capability flags — managers gate behaviour on these, never on `id`
  readonly capabilities: ProviderCapabilities

  // Model catalog — populates UI dropdowns and validates profile schemas
  /** `small`: a fast model of a smaller size class that may skip steps of a long tool protocol; recovery suggests the default model instead. */
  modelCatalog(): readonly { value: string; label: string; default?: boolean; minCliVersion?: string; small?: boolean }[]
  defaultModel(): string
  /**
   * Optional model-level refinement of `capabilities.reasoningEfforts`.
   * Providers whose effort knob exists only for particular models return the
   * accepted subset here; an empty list means the control must not be exposed
   * or forwarded for that model.
   */
  reasoningEffortsForModel?(model: string): readonly ReasoningEffort[]

  // Spawn args by action — every spawn site funnels through one of these
  buildArgs(action: SpawnAction, opts: SpawnOptions): string[]

  /**
   * Per-invocation environment overrides. Callers merge these values into a
   * fresh environment; adapters MUST NOT mutate process.env.
   */
  buildEnv?(opts: SpawnOptions): Readonly<Record<string, string | undefined>>

  /**
   * Authentication and configuration variable names this provider's CLI reads
   * from its environment. A project in `minimal` agent environment mode
   * forwards only these (plus the shared allowlist and the project's
   * passthrough names) to the agent. A trailing `*` matches a name prefix.
   * Omitted means the provider needs nothing beyond the shared allowlist.
   */
  readonly envAllowlist?: readonly string[]

  /**
   * The origin of the API the provider CLI talks to (`https://api.anthropic.com`),
   * honoring the base-URL variable the CLI itself reads. A mission whose turn lost
   * the network probes it (DNS and a TCP connect, nothing sent) to know when the
   * provider is reachable again. Omitted or null: Desktop cannot tell and retries
   * on a timer instead.
   */
  apiOrigin?(env: Readonly<Record<string, string | undefined>>): string | null

  /**
   * Translate a Core workflow invocation into provider-native syntax/prompt.
   * `cwd` is the provider artifact root; adapters that materialize a headless
   * skill locally (Kimi) require it and fail closed when it is absent.
   */
  formatCoreCommand?(command: string, cwd?: string, sessionId?: string): string

  /** Native argv granting access to extra source roots in relocated projects. */
  buildRepoAccessArgs?(paths: readonly string[]): string[]

  /** Provider-native project MCP file, when the provider uses one. */
  projectMcpPath?(root: string): string

  /** Canonical materialized path for a project custom role definition. */
  customRolePath?(root: string, roleId: string): string

  /**
   * Session helper roles (`server/modules/agent-roles`): where and how this
   * provider loads Desktop-owned helper agents (`custom-sr-builder`, …) from a
   * session's working directory, and which cheaper tiers of its OWN catalog a
   * helper may use. Absent = the provider has no project-scoped helper agents;
   * its sessions use a general sub-agent with the same brief.
   */
  readonly sessionRoles?: ProviderSessionRoles

  /**
   * The person's own configuration for this CLI (instructions, settings, MCP
   * servers, skills, commands, sub-agents, plugins, hooks): where it lives and
   * how Specrails sessions honour it (`server/modules/user-environment`).
   * Absent = Specrails neither reports nor carries it.
   */
  readonly userEnvironment?: ProviderUserEnvironment

  // Stream parsing — uniform event shape across providers. Returns null only
  // for empty input lines; unknown JSON event types resolve to { kind: 'other' }.
  parseStreamLine(line: string): AdapterEventParseResult

  // Result extraction over an accumulated event stream.
  extractResult(events: readonly AdapterEvent[]): NormalisedResult

  // Baseline agents (rails) — names ProfileManager validation requires present.
  baselineAgents(): readonly string[]

  // Health probe — runs at startup + via /setup-prerequisites. MUST complete
  // within 3 seconds; longer resolves to { installed: false }.
  detectInstalled(): Promise<DetectionResult>

  /**
   * Optional provider-specific filesystem prep run right before a HEADLESS rail
   * spawn (cwd = projectPath). Gemini uses it to pre-acknowledge the project's
   * custom subagents (`~/.gemini/acknowledgments/agents.json`) so they load in
   * `gemini -p` mode instead of falling back to a generic agent; claude/codex
   * omit it. Best-effort — managers wrap the call so a failure never blocks the
   * spawn. Synchronous: it only touches small local JSON.
   */
  prepareHeadlessSpawn?(projectPath: string): void
}

export class UnknownProviderError extends Error {
  readonly unknownId: string
  readonly registered: readonly string[]
  constructor(unknownId: string, registered: readonly string[]) {
    super(
      `unknown provider '${unknownId}'. Registered providers: ${registered.length > 0 ? registered.join(', ') : '(none)'}`,
    )
    this.name = 'UnknownProviderError'
    this.unknownId = unknownId
    this.registered = registered
  }
}
