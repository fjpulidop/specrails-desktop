// ─── Mission extensions (composition seam) ────────────────────────────────────
// Features that build ON TOP of missions (the Spec a conversation defines and
// builds) must not be imported by missions. Instead missions exposes this
// extension point and the application composition root (App.tsx) provides the
// implementation:
//
//   - useConversationMode: a hook returning the mode of a conversation
//     (surface data-attributes, the branch the git strip shows, whether a busy
//     send can cut the running turn, since when what it asked is answered).
//   - useLiveRuns: the extension's live runs for a conversation (its Spec, its
//     plan). Missions renders them in the ONE run strip above the composer.
//   - useRunAttention: which conversations have an extension run waiting for
//     the person (the mission list's attention dot), derived from the
//     extension's own app-wide state so it is live without the mission open.
//     When provided, the run strip no longer reports the extension's runs.
//   - worksAlone: the conversations whose run needs nobody, so that an answer
//     of theirs is not told as a reply.
//
// The value must be STABLE for the app's lifetime (useConversationMode is
// called as a hook). Without a provider every slot is inert and missions
// behave exactly as before.

import { createContext, useContext, type ComponentType, type ReactNode } from 'react'
import type { AgentMessageIntent } from '../lib/agent-api'
import type { RunState } from '../../../components/ui/run-state/run-state'

/** What a card that replaces a fenced protocol block of an assistant message receives. */
export interface MissionFenceCardProps {
  /** The fence tag the card was registered for. */
  tag: string
  /** Parsed JSON body of the block (null when the body is not valid JSON). */
  payload: unknown
  /** 0-based order of this tag's blocks inside the message. */
  index: number
  messageId: string | null
  conversationId: string | null
  /** The mission's pinned project (null in Home). */
  projectId: string | null
  /** Persisted card decisions on the message row. */
  intents: readonly AgentMessageIntent[] | null
  /** Newest message of the thread. */
  isLatest: boolean
  /** A turn is in flight in this conversation. */
  isStreaming: boolean
  /** Another computer has the mission: what is not decided yet is decided there. */
  elsewhere?: boolean
}

/** A mode marker an extension shows on a run: icon + text, never color alone. */
export interface MissionModeBadge {
  /** Short visible text ("Spec", "Chain"). */
  label: string
  /** What the mode means (tooltip / accessible description). */
  description?: string
  icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean | 'true' | 'false' }>
  /** The mode's own color (a CSS color); defaults to the info accent. */
  accent?: string
}

export interface MissionConversationMode {
  /** `data-*` attributes applied to the conversation surface (theme hooks). */
  attributes?: Readonly<Record<`data-${string}`, string>>
  /** Replaces the git strip with a read-only branch (e.g. a worktree). */
  gitBranch?: { branch: string; label: string } | null
  /** While a turn runs, a send reaches it at its next step (steer) instead of
   *  queueing, and the composer offers Interrupt as a secondary, explicit cut. */
  interruptWhileBusy?: boolean
  /** When the person last decided something of it by another way than the conversation (a card, another screen), in ms;
   *  `Infinity` while that is being done. The replies suggested before it are offered no more. */
  answeredAt?: number
}

export interface MissionConversationSlotProps {
  conversationId: string
  projectId: string | null
  inline: boolean
}

/** How a run looks in the strip (see mission-run-strip.ts). */
export type MissionLiveRunTone = 'launching' | 'running' | 'decision' | 'failed' | 'paused' | 'info'

/**
 * One extension-owned live run in the mission's run strip. Missions owns the
 * chrome (status mark, expand toggle, switcher, panel, announcements); the
 * extension supplies the content.
 */
export interface MissionLiveRun {
  /** Stable within the conversation (keep it across states so the strip morphs in place). */
  key: string
  /** The switcher's name for the run ("Spec"). */
  label: string
  tone: MissionLiveRunTone
  /** The run's state in the status vocabulary when the tone alone does not say it
   *  (a calm `info` tone otherwise shows as stopped). The tone still ranks urgency. */
  state?: RunState
  /** A running run with no current activity sets false: its mark stops pulsing. */
  working?: boolean
  /** Plain words, inside the expand toggle. */
  headline: ReactNode
  /** What the run is about. While its panel is open, and says how it stands, the strip shows this instead of the headline. */
  title?: string
  /** Short non-interactive data after the headline (inside the toggle). */
  meta?: ReactNode
  // The run's primary action is DECLARED by its panel's content
  // (RunPrimaryButton / useRunPrimary from components/run-primary.tsx).
  /** Expanded content above the strip; null = the strip is not expandable. */
  panel?: ReactNode | null
  /** The panel opens on its own each time this token changes. */
  autoOpenToken?: string | null
  /** The panel folds on its own each time this becomes another token: what they do with it is done, and it goes on in the conversation behind. */
  autoFoldToken?: string | null
  /** Offer the card's declared primary on the strip even in a calm tone. */
  wantsPrimary?: boolean
  /** Polite announcement of the run's state (announced when it changes). */
  announcement?: string | null
  /** The run's mode: while it runs, the strip mark is the mode's icon in the mode's color. */
  mode?: MissionModeBadge | null
  /** Extra attributes for the strip root while this run shows (tests, themes). */
  attributes?: Readonly<Record<`data-${string}`, string>>
}

export interface MissionConversationRef {
  id: string
  pinned_project_id: string | null
}

export interface MissionExtensions {
  useConversationMode?: (conversationId: string | null, projectId: string | null) => MissionConversationMode | null
  useLiveRuns?: (props: MissionConversationSlotProps) => readonly MissionLiveRun[]
  /**
   * The extension's runs that wait for the person (a `decision` or `failed`
   * tone, the strip's own rule), per conversation id, for EVERY listed
   * conversation (open or not). Feeds the sidebar attention dot; the strip
   * then leaves those runs to it.
   */
  useRunAttention?: (conversations: readonly MissionConversationRef[]) => ReadonlyMap<string, ReadonlySet<string>>
  /** Whether what a conversation has under way works alone: its answers are not for the person, who is not told of each one. */
  worksAlone?: (conversationId: string) => boolean
  /** The extension's cards for the fenced blocks of an answer, by the tag of the block. Beside the ones of missions. */
  fenceCards?: Readonly<Record<string, ComponentType<MissionFenceCardProps>>>
  /** A quiet line over the message box: what writing there does to what the extension has under way. */
  ComposerNote?: ComponentType<{ conversationId: string }>
}

const NONE: MissionExtensions = Object.freeze({})
const MissionExtensionsContext = createContext<MissionExtensions>(NONE)

export function MissionExtensionsProvider({ value, children }: { value: MissionExtensions; children: ReactNode }) {
  return <MissionExtensionsContext.Provider value={value}>{children}</MissionExtensionsContext.Provider>
}

export function useMissionExtensions(): MissionExtensions {
  return useContext(MissionExtensionsContext)
}

function useNoMode(): MissionConversationMode | null {
  return null
}

/** The extension-provided mode of a conversation (null without an extension). */
export function useMissionConversationMode(conversationId: string | null, projectId: string | null): MissionConversationMode | null {
  const useMode = useMissionExtensions().useConversationMode ?? useNoMode
  return useMode(conversationId, projectId)
}

const NO_ATTENTION: ReadonlyMap<string, ReadonlySet<string>> = new Map()
function useNoRunAttention(): ReadonlyMap<string, ReadonlySet<string>> {
  return NO_ATTENTION
}

/** Extension runs waiting for the person, keyed by conversation id (none without an extension). */
export function useMissionRunAttention(conversations: readonly MissionConversationRef[]): ReadonlyMap<string, ReadonlySet<string>> {
  const useAttention = useMissionExtensions().useRunAttention ?? useNoRunAttention
  return useAttention(conversations)
}

const NO_RUNS: readonly MissionLiveRun[] = Object.freeze([])
function useNoLiveRuns(): readonly MissionLiveRun[] {
  return NO_RUNS
}

/** The extension's live runs of a conversation (none without an extension). */
export function useMissionLiveRuns(props: MissionConversationSlotProps): readonly MissionLiveRun[] {
  const useRuns = useMissionExtensions().useLiveRuns ?? useNoLiveRuns
  return useRuns(props)
}

/** The CSS color of a mode badge (the mode's own accent, else the info accent). */
export function modeAccent(badge: Pick<MissionModeBadge, 'accent'> | null | undefined): string {
  return badge?.accent ?? 'var(--color-accent-info)'
}
