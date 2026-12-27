import { SPEC_DRAG_TYPE, readSpecDrag, insertDroppedSpec } from '../lib/agent-spec-drag'
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { SendHorizontal, History, Square, X, Check, Pencil, ListTree, Activity, Zap, Paperclip } from 'lucide-react'
import { useAgentChat } from '../context/AgentChatContext'
import { useActiveQueued, useIsStreaming } from '../hooks/useAgentLive'
import { useSessionHostAhead } from '../hooks/useSessionHostAhead'
import { useAgentWorkspace } from '../context/AgentWorkspaceContext'
import { useBackgroundProcesses } from '../../background/context/BackgroundProcessesContext'
import { useDesktop } from '../../../hooks/useDesktop'
import { blockMissionTransfer } from '../lib/mission-view-state'
import { useMissionWindows } from '../context/MissionWindowsContext'
import { useFocusToComposer } from '../hooks/useFocusToComposer'
import { API_ORIGIN } from '../../../lib/origin'
import { uploadAgentAttachment, deleteAgentAttachment, findMissionFiles, renewAgentSessionWithSummary, SessionRenewError, type AgentAttachment } from '../lib/agent-api'
import { ApiResponseError } from '../../../lib/api-response'
import {
  SLASH_COMMANDS,
  isMessageCommand,
  matchSlashCommands,
  parseSlashCommand,
  resolveEffortArg,
  resolveModelArg,
  slashArgumentContext,
  slashInsertText,
  type ParsedSlashCommand,
  type SlashCommandId,
} from '../lib/slash-commands'
import { INTERRUPT_GRACE_MS, isFocusComposerChord, isSendChord, keepsOwnCommandK } from '../lib/composer-keys'
import { ComposerCommandPanel, type ComposerPanelView } from './ComposerCommandPanel'
import { PRIMARY_PANE, useMissionPaneId, useMissionSplitViews } from '../context/MissionSplitViewsContext'
import {
  recoverComposerDraft,
  composerSubmissionIds,
  composerDrafts,
  composerAttachmentDrafts,
  composerReferenceDrafts,
  migrateNewMissionComposerDrafts,
  useComposerDraftRevision,
  writeComposerDraft,
  setComposerAttachments,
  setComposerSubmission,
  clearSubmittedComposerDraft,
  restoreSubmittedComposerDraft,
  NEW_MISSION_DRAFT_KEY,
  missionPlaceholderIndex,
  type AgentComposerDraftSnapshot,
} from '../lib/agent-composer-drafts'
import { isBrowserCaptureEnabled } from '../../browser/lib/browser-capture'
import { AgentComposerAttachmentChip } from './AgentComposerAttachmentChip'
import { isFromThePerson, isQueuedByThePerson } from './AgentAutomaticTurn'
import {
  buildPaletteItems,
  discoveredFileItems,
  buildNoResultPaletteItems,
  chipKey,
  detectAgentPaletteTrigger,
  filterPaletteItems,
  insertPaletteSelection,
  parseMentionScope,
  scopeReferenceItems,
  toContextReference,
  type AgentPaletteItem,
  type AgentPaletteMode,
  type AgentPaletteTrigger,
} from '../lib/agent-context-palette'
import type { BackgroundProcess, LocalTicket } from '../../../types'
import { AgentProjectSelector } from './AgentProjectSelector'
import { AgentThinkingHalo } from './AgentThinkingHalo'
import { AgentRuntimeSelector } from './AgentRuntimeSelector'
import { AgentUsagePill } from './AgentUsagePill'
import { LiveDot } from '../../../components/ui/live-dot'
import { useAgentProviderCatalog } from './useAgentProviderCatalog'
import { AgentGitBar } from './AgentGitBar'
import { useMissionConversationMode } from '../context/MissionExtensionsContext'
import { useMissionSession } from '../context/MissionSessionsContext'
import { AgentContextPalette, AgentPlusMenu } from './AgentContextPalette'
import { AgentComposerEditor, type AgentComposerEditorHandle, type AgentInlineReference } from './AgentComposerEditor'
import { BackgroundProcessChip, isBackgroundProcessFinished, type BackgroundProcessAccent } from '../../background/components/BackgroundProcessChip'
import { BackgroundProcessLogsModal } from '../../background/components/BackgroundProcessLogsModal'
import { BackgroundProcessHistoryModal } from '../../background/components/BackgroundProcessHistoryModal'
import { useMissionResourceHistory } from '../../background/hooks/useMissionResourceHistory'
import { BackgroundProcessesPanel } from '../../background/components/BackgroundProcessesPanel'
import { HoverPopover } from '../../../components/ui/hover-popover'
import { MissionPlanPill } from './MissionPlanPill'
import { closeRunStripPanel } from './run-strip-keys'
import { MissionComputerSelector, MoveMissionSelector, useMissionComputers, useStartMissionThere } from '../../cloud-profiles/components/MissionComputer'
import { MissionElsewhereStrip } from '../../cloud-profiles/components/MissionElsewhere'
import { MissionOrders } from '../../cloud-profiles/components/MissionOrders'
import { useWrittenHere } from '../../cloud-profiles/hooks/useWrittenThere'
import { elsewhereOf } from '../lib/mission-elsewhere'
import { backgroundProcessKey } from '../../background/lib/background-processes-api'
import { useAvailableProviders } from '../../providers/hooks/useAvailableProviders'
import { isPublicProvider, reasoningEffortsForProvider, defaultReasoningEffortForProvider } from '../../providers/lib/provider-capabilities'

import { notifyError } from '../../../lib/notify-error'
import { takesWhatIsAdded } from '../lib/mission-input'
import { isUnstartedMission } from '../lib/mission-unstarted'
import type { AgentSendOptions } from '../context/agent-chat/types'

// The resource charts (recharts) load when the popover first opens.
const MissionResourcesPanel = lazy(() => import('../../background/components/MissionResourcesPanel').then(m => ({ default: m.MissionResourcesPanel })))

function replaceInlineRange(
  text: string,
  references: AgentInlineReference[],
  start: number,
  end: number,
  replacement: string,
): { text: string; references: AgentInlineReference[] } {
  const delta = replacement.length - (end - start)
  return {
    text: `${text.slice(0, start)}${replacement}${text.slice(end)}`,
    references: references.flatMap(ref => {
      if (ref.end <= start) return [ref]
      if (ref.start >= end) return [{ ...ref, start: ref.start + delta, end: ref.end + delta }]
      return [] // A replaced selection also removes the references it covered.
    }),
  }
}

// Session-scoped composer drafts — shared store in lib/agent-composer-drafts
// (AgentChatContext.materializeDraftConversation migrates the new-mission slot
// there, so externally-triggered materialization — e.g. a browser capture on
// the empty compose screen — never loses the typed draft).
export { __clearComposerDrafts } from '../lib/agent-composer-drafts'

// Stable empties: the composer reads these straight out of the store during
// render, so a fresh [] per render would churn every memo and effect that
// depends on the reference list or the attachment list.
const EMPTY_REFERENCES: AgentInlineReference[] = []
/** Renewal refusals the app explains in the person's language (same set as the context ring's). */
const RENEW_REFUSALS = new Set(['MISSION_BUSY', 'MISSION_IN_INTENT', 'MISSION_ARCHIVED', 'NOTHING_TO_SUMMARIZE', 'RENEWAL_CANCELLED', 'SHUTTING_DOWN'])
const EMPTY_ATTACHMENTS: AgentAttachment[] = []

function StopButton({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation('agent')
  const button = useRef<HTMLButtonElement>(null)
  useFocusToComposer(button)
  return (
    <button ref={button} type="button" onClick={onPress} aria-label={t('stop')} title={t('stop')}
      className="inline-flex h-8 w-8 items-center justify-center shrink-0 rounded-full bg-destructive p-1.5 text-destructive-foreground transition-colors hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive/50 focus-visible:ring-offset-1 focus-visible:ring-offset-card">
      <Square className="h-4 w-4" fill="currentColor" />
    </button>
  )
}

/**
 * Shared agent composer — controls row (project · provider · model · effort · tier),
 * prompt-history editor, send/stop. Context-driven so the floating panel and
 * the inline Agent-Mode surface render the exact same input (attachment parity
 * lands here in a later phase). The project selector is re-homed here so it
 * survives in both variants.
 */
export function AgentComposer({
  autoFocus = false,
  hideProjectSelector = false,
  queueEditRequest,
  focusShortcut = false,
  lost = false,
}: {
  autoFocus?: boolean
  /** Kanban floating panel: its window header carries the project selector
   *  (next to the Agent title), so the composer's own copy is hidden. Agent
   *  Mode keeps the composer selector on the EMPTY compose screen. */
  hideProjectSelector?: boolean
  queueEditRequest?: { conversationId: string; queueId: string; revision: number }
  /** The Mission-mode dock: ⌘K (Ctrl+K) from elsewhere in its pane focuses this editor. */
  focusShortcut?: boolean
  /** The mission was open here when another computer went on with it. */
  lost?: boolean
}) {
  const { t } = useTranslation('agent')
  const {
    active, messages, conversations, providersReady, draftPinnedProjectId,
    draftProvider, draftModel, draftEffort, setEffort,
    send, abort, setProvider, setModel, setPinnedProject, materializeDraftConversation,
    editQueuedMessage, wasQueueConsumed, setMissionPlace, selectConversation, refreshConversations,
  } = useAgentChat()
  const isStreaming = useIsStreaming()
  const [resourcesOpen, setResourcesOpen] = useState(false)
  const allQueuedMessages = useActiveQueued()
  const queuedMessages = useMemo(() => allQueuedMessages.filter((item) => item.deliveryMode !== 'steer' && isQueuedByThePerson(item)), [allQueuedMessages])
  const paletteId = useId()
  const [dragOver, setDragOver] = useState(false)
  const [specDragOver, setSpecDragOver] = useState(false)
  const { pendingCaptures, consumePendingCaptures, openBrowser } = useAgentWorkspace()
  const { processes: backgroundProcesses, history: backgroundProcessHistory = backgroundProcesses, historyLoading = false, historyError = null, refreshHistory, kill: killBackgroundProcess } = useBackgroundProcesses()
  const [selectedProcess, setSelectedProcess] = useState<BackgroundProcess | null>(null)
  const [processHistoryScope, setProcessHistoryScope] = useState<{ chatId: string; projectId: string } | null>(null)
  const compactProcesses = useMemo(() => [...backgroundProcesses].sort((a, b) => Number(isBackgroundProcessFinished(a)) - Number(isBackgroundProcessFinished(b)) || b.startedAt - a.startedAt).slice(0, 4), [backgroundProcesses])
  const { projects, activeProjectId } = useDesktop()
  const backgroundProjectId = active?.pinned_project_id ?? draftPinnedProjectId ?? activeProjectId
  const missionResources = useMissionResourceHistory(backgroundProjectId ?? null, active?.id ?? null, resourcesOpen)
  const draftKey = active?.id ?? NEW_MISSION_DRAFT_KEY
  // Stable per mission across renders and reloads; varies between missions.
  const welcomeIndex = missionPlaceholderIndex(draftKey)
  const missionWindows = useMissionWindows()
  const recoveredKey = useRef<string | null>(null)
  if (recoveredKey.current !== draftKey) {
    recoverComposerDraft(draftKey)
    recoveredKey.current = draftKey
  }
  // The composer UNMOUNTS mid-send (the EMPTY→ACTIVE branch swap in
  // AgentModeSurface, the `active?.id` remount key in AgentConversationView),
  // so what is on screen must come from the SHARED store rather than from state
  // seeded at mount: a clear issued by an instance that is already gone still
  // has to reach whichever composer replaced it.
  useComposerDraftRevision(draftKey)
  // Queue-edit shows a QUEUED message, deliberately outside the draft store
  // (the store keeps holding the real draft as the stash). It is the one local
  // override of the stored value, and it belongs to the key it was opened on.
  const [queueEdit, setQueueEdit] = useState<{ key: string; queueId: string; text: string } | null>(null)
  const activeQueueEdit = queueEdit && queueEdit.key === draftKey ? queueEdit : null
  const input = activeQueueEdit ? activeQueueEdit.text : composerDrafts.get(draftKey) ?? ''
  const inlineReferences = activeQueueEdit ? EMPTY_REFERENCES : composerReferenceDrafts.get(draftKey) ?? EMPTY_REFERENCES
  const attached = composerAttachmentDrafts.get(draftKey) ?? EMPTY_ATTACHMENTS
  // Every keystroke mirrors into the session draft store so an unmount
  // (mode switch, panel close) never loses a typed-but-unsent prompt.
  const setInput = (v: string, refs: AgentInlineReference[] = []): void => writeComposerDraft(draftKey, v, refs)
  const [histIndex, setHistIndex] = useState<number | null>(null)
  const setAttachmentDraft = (
    key: string,
    updater: AgentAttachment[] | ((prev: AgentAttachment[]) => AgentAttachment[]),
  ): void => {
    const prev = composerAttachmentDrafts.get(key) ?? EMPTY_ATTACHMENTS
    setComposerAttachments(key, typeof updater === 'function' ? updater(prev) : updater)
  }
  const [uploading, setUploading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const editorRef = useRef<AgentComposerEditorHandle | null>(null)
  // Keep each occurrence in the editor, but send entity metadata once. Scope
  // participates in identity so equal spec IDs in different projects differ.
  const contextChips = useMemo(() => [...new Map(inlineReferences.map(({ chip }) =>
    [JSON.stringify([chip.projectId, chipKey(chip)]), chip],
  )).values()], [inlineReferences])
  const [paletteTrigger, setPaletteTrigger] = useState<AgentPaletteTrigger | null>(null)
  const [activePaletteIndex, setActivePaletteIndex] = useState(0)
  const [plusOpen, setPlusOpen] = useState(false)
  const [scopedTickets, setScopedTickets] = useState<LocalTicket[]>([])
  const inHistory = histIndex !== null
  const history = useMemo(
    () => messages.filter(isFromThePerson).map((m) => m.content),
    [messages],
  )
  // ── Queue-edit mode (↑/↓ navigate queued messages, edit in place) ──────────
  // While ≥1 message is parked behind the in-flight turn, the arrows drive the
  // QUEUE, not the prompt history: "the last thing we wrote" is the queued
  // message, so ↑ recalls it for in-place editing. History nav resumes as soon
  // as the queue drains. Tracked by queueId (indices shift as the head drains).
  const editingQueueId = activeQueueEdit?.queueId ?? null
  // The slot's text at selection time: dirty-detection that survives the slot
  // vanishing mid-edit (drain race).
  const editBaseTextRef = useRef('')
  const editIdx = editingQueueId === null ? -1 : queuedMessages.findIndex((q) => q.queueId === editingQueueId)
  const editingItem = editIdx >= 0 ? queuedMessages[editIdx] : null
  const inQueueEdit = activeQueueEdit !== null
  useEffect(() => {
    if (uploading || submitting || inQueueEdit) return blockMissionTransfer(draftKey)
  }, [draftKey, uploading, submitting, inQueueEdit])
  const blocked = Boolean(active?.archivedAt) || Boolean(active?.elsewhere) || providersReady === false || (active ? !missionWindows.isEditable(active.id) : !!missionWindows.current)
  // Attachments upload to a conversation-keyed endpoint. On the EMPTY compose
  // screen we materialise the draft conversation just before the upload.
  const canAttach = !blocked && !inQueueEdit
  const provider = active?.provider ?? draftProvider
  const { availableIds: discoveredProviders, labels: providerLabels } = useAvailableProviders()
  const selectableProviders = useMemo(
    () => [provider, ...discoveredProviders].filter((id, index, all) => isPublicProvider(id) && all.indexOf(id) === index),
    [provider, discoveredProviders],
  )
  // A local engine shows its connection label, never the raw connection id;
  // CLIs keep their i18n names.
  const providerOptionLabel = (id: string): string =>
    t(`provider.${id}`, { defaultValue: providerLabels?.[id] ?? id })
  // The git strip follows the MISSION's pinned project (or the draft pin on the
  // EMPTY compose screen) — never the app's active project.
  const gitProjectId = active ? active.pinned_project_id : draftPinnedProjectId
  const pinnedProjectId = gitProjectId
  useSessionHostAhead(pinnedProjectId, input !== '' && !blocked)
  // The mission extension's mode (a Spec being built): Interrupt is available as a secondary
  // action of a busy send, and the git strip shows the Spec's branch.
  const conversationMode = useMissionConversationMode(active?.id ?? null, active?.pinned_project_id ?? null)
  // A turn the agent runs on its own (after a sub-agent finished): the mission is working too.
  const agentSession = useMissionSession(active?.id ?? null)
  const agentTurn = !isStreaming && !!agentSession?.backgroundTurn
  const busy = isStreaming || agentTurn
  // A busy send reaches the running turn at its next tool boundary (steer, nothing is cut).
  const canInterrupt = busy && !!conversationMode?.interruptWhileBusy, steering = canInterrupt || (busy && takesWhatIsAdded(active))

  // A single provider-tagged request owns models, effort tiers and image
  // capability. Tagging prevents one render of stale options after a switch.
  const providerCatalog = useAgentProviderCatalog(provider)
  const {
    models,
    efforts: providerEfforts,
    supportsImageInput: supportsImage,
    customModelAliases,
  } = providerCatalog
  const configuredModel = active ? active.model : draftModel
  const effectiveModel =
    configuredModel ?? models.find((entry) => entry.default)?.value ?? models[0]?.value ?? ''
  const modelEfforts = reasoningEffortsForProvider(provider, effectiveModel)
  // The server catalog remains authoritative; the client model gate narrows it
  // immediately on model switches without another request.
  const efforts = providerEfforts.filter((level) =>
    (modelEfforts as readonly string[]).includes(level),
  )
  const configuredEffort = active ? active.reasoning_effort : draftEffort
  // No stored effort ⇒ show the provider default the SERVER already applies at
  // spawn (defaultReasoningEffortForModel: medium → high → first) instead of an
  // empty selector — display-only, the send path is unchanged.
  const effort =
    configuredEffort && efforts.includes(configuredEffort)
      ? configuredEffort
      : defaultReasoningEffortForProvider(provider, effectiveModel) ?? ''

  // ── Slash commands in the `/` palette ───────────────────────────────────────
  const commandPaletteItem = (command: (typeof SLASH_COMMANDS)[number]): AgentPaletteItem => ({
    id: `command:${command.id}`,
    mode: 'action',
    title: `/${command.names[0]}`,
    subtitle: t(`slash.${command.id}.description`),
    detail: [...command.names.slice(1).map((name) => `/${name}`), command.arg ? t(`slash.arg.${command.arg}`) : ''].filter(Boolean).join(' · ') || undefined,
    group: t('slash.group'),
    icon: 'action',
    insertText: slashInsertText(command),
    command: command.id,
    keywords: [...command.names],
  })
  // The argument palette of `/model …` and `/effort …`: this mission's models and levels.
  const commandArgKey = `${provider}:${models.map((entry) => entry.value).join(',')}:${efforts.join(',')}:${effectiveModel}:${effort}:${paletteTrigger?.mode === 'command' ? input.slice(0, paletteTrigger.start) : ''}`
  const argCommand = paletteTrigger?.mode === 'command' ? slashArgumentContext(input, paletteTrigger.end)?.command.id ?? null : null
  const commandArgItems: AgentPaletteItem[] = argCommand === 'model'
    ? models.map((entry) => ({
      id: `arg:model:${entry.value}`, mode: 'command' as const, title: entry.label,
      subtitle: entry.value !== entry.label ? entry.value : undefined,
      detail: entry.value === effectiveModel ? t('slash.current') : undefined,
      group: t(entry.archived ? 'model.archived' : 'slash.model.group'), icon: 'action' as const, insertText: entry.value,
      commandArg: { command: 'model' as const, value: entry.value }, keywords: [entry.value],
    }))
    : argCommand === 'effort'
      ? efforts.map((level) => ({
        id: `arg:effort:${level}`, mode: 'command' as const, title: t(`effort.${level}`, { defaultValue: level }), subtitle: level,
        detail: level === effort ? t('slash.current') : undefined,
        group: t('slash.effort.group'), icon: 'action' as const, insertText: level,
        commandArg: { command: 'effort' as const, value: level }, keywords: [level],
      }))
      : []

  // `@spec:` / `@run:` / `@file:` narrow the `@` palette to one kind.
  const mention = paletteTrigger?.mode === 'reference' ? parseMentionScope(paletteTrigger.query) : null
  const fileQuery = mention && (mention.scope === null || mention.scope === 'file') ? mention.query.trim() : ''
  const fileQueryMin = mention?.scope === 'file' ? 1 : 2
  const fileQueryKey = `${active?.id ?? ''}:${pinnedProjectId ?? ''}:${fileQuery}`
  const [fileResults, setFileResults] = useState<{ key: string; items: AgentPaletteItem[] }>({ key: '', items: [] })
  useEffect(() => {
    const project = projects.find((item) => item.id === pinnedProjectId)
    if (!project || fileQuery.length < fileQueryMin) return
    const request = new AbortController()
    const done = (matches: Array<{ path: string; repositoryId: string; repositoryName: string }>) => {
      if (!request.signal.aborted) setFileResults({ key: fileQueryKey, items: discoveredFileItems(project, matches, t) })
    }
    // The project's repositories through the code explorer (a new mission, or a server without the mission search).
    const discover = () => {
      const params = new URLSearchParams({ kind: 'find', q: fileQuery, limit: '20' })
      void fetch(`${API_ORIGIN}/api/projects/${encodeURIComponent(project.id)}/code/discover?${params}`, { signal: request.signal })
        .then(async (response) => {
          if (!response.ok) return
          const data = await response.json() as { matches?: Array<{ path: string; repositoryId: string; repositoryName: string }> }
          done(data.matches ?? [])
        }).catch(() => { /* Local palette entries remain available. */ })
    }
    const timer = setTimeout(() => {
      // A mission searches its own working copy, fuzzily: its Spec's checkout while one is built.
      if (!active?.id) { discover(); return }
      void findMissionFiles(active.id, fileQuery, 20, request.signal)
        .then((found) => done(found.matches))
        .catch((error: unknown) => { if (error instanceof ApiResponseError && error.status === 404) discover() })
    }, 140)
    return () => { clearTimeout(timer); request.abort() }
  }, [active?.id, pinnedProjectId, projects, fileQuery, fileQueryMin, fileQueryKey, t])

  const paletteSource = useMemo(() => ({
    projects,
    conversations,
    activeConversation: active,
    pinnedProjectId,
    activeProjectId,
    tickets: scopedTickets,
    chips: contextChips,
  }), [projects, conversations, active, pinnedProjectId, activeProjectId, scopedTickets, contextChips])
  // A `/` at the very start of the draft offers the slash commands first.
  const commandTrigger = paletteTrigger?.mode === 'action' && input.slice(0, paletteTrigger.start).trim() === ''
  const paletteItems = useMemo(() => {
    if (!paletteTrigger) return []
    if (paletteTrigger.mode === 'command') return commandArgItems
    const base = buildPaletteItems(paletteTrigger.mode, paletteSource, t)
    if (paletteTrigger.mode === 'reference') {
      const files = fileQuery.length >= fileQueryMin && fileResults.key === fileQueryKey ? fileResults.items : []
      return scopeReferenceItems([...base, ...files], mention?.scope ?? null)
    }
    if (commandTrigger) return [...matchSlashCommands(paletteTrigger.query).map(commandPaletteItem), ...base]
    return base
    // eslint-disable-next-line react-hooks/exhaustive-deps -- commandArgItems/commandPaletteItem follow models, efforts and language
  }, [paletteTrigger, paletteSource, fileResults, fileQueryKey, fileQuery, fileQueryMin, mention?.scope, commandTrigger, commandArgKey, t])
  const paletteQuery = mention ? mention.query : paletteTrigger?.query ?? ''
  const visiblePaletteItems = useMemo(
    () => {
      if (!paletteTrigger) return []
      const filtered = filterPaletteItems(paletteItems, paletteQuery)
      if (filtered.length > 0) return filtered
      return buildNoResultPaletteItems(paletteTrigger.mode, paletteQuery, t)
    },
    [paletteItems, paletteTrigger, paletteQuery, t],
  )
  const paletteOpen = paletteTrigger !== null && !inQueueEdit
  const hasDraft = input.trim().length > 0 || contextChips.length > 0
  const backgroundAccentVariants: BackgroundProcessAccent[] = ['accent-primary', 'accent-info', 'accent-highlight']

  const activeId = active?.id ?? null
  // Nobody has written here yet: the composer reads as the new-mission one (project selector, no run pills).
  const unstarted = isUnstartedMission(active, messages.length, isStreaming)
  // On which of the person's computers it begins. One that cannot take it any more is not chosen.
  const missionProjectId = active ? active.pinned_project_id : draftPinnedProjectId
  const otherComputers = useMissionComputers(missionProjectId), startThere = useStartMissionThere()
  const [startOnId, setStartOnId] = useState<string | null>(null)
  const startOn = unstarted ? otherComputers.find(({ id, why }) => id === startOnId && !why) ?? null : null
  useEffect(() => { setSelectedProcess(null); setProcessHistoryScope(null) }, [activeId, backgroundProjectId])
  // The output of `/help` or `/cost`, above the composer (never a message).
  const [commandPanel, setCommandPanel] = useState<ComposerPanelView | null>(null)
  useEffect(() => { setCommandPanel(null) }, [activeId])
  const rootRef = useRef<HTMLDivElement | null>(null)
  // ⌘K (Ctrl+K) from anywhere in the focused pane focuses this editor; pressed in
  // the composer itself (or in a dialog, terminal or code editor) it keeps its
  // own meaning, so ⌘K twice still opens the command palette.
  const paneId = useMissionPaneId()
  const split = useMissionSplitViews()
  const isElsewhere = Boolean(active?.elsewhere)
  const ownsFocusChord = focusShortcut && (paneId === null || paneId === (split.focusedId ?? PRIMARY_PANE))
  useEffect(() => {
    if (!ownsFocusChord || (blocked && !isElsewhere)) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || !isFocusComposerChord(event) || keepsOwnCommandK(event.target)) return
      const root = rootRef.current
      // A pane hidden behind a maximized one, or a stacked tab, is inert.
      if (!root || root.closest('[inert], [hidden]')) return
      if (document.activeElement && root.contains(document.activeElement)) return
      // Of a mission that another computer has, the field that writes to that one; without it the key is not ours.
      const field = isElsewhere ? root.querySelector('textarea') : editorRef.current
      if (isElsewhere && !field) return
      event.preventDefault()
      event.stopPropagation()
      field?.focus()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [ownsFocusChord, blocked, isElsewhere])
  // The composer survives conversation switches (no key/remount): pending chips
  // are keyed to the conversation they were uploaded to (foreign ids silently
  // no-op server-side) and a stale histIndex could index past the new history.
  useEffect(() => {
    setHistIndex(null)
    setPaletteTrigger(null)
    setPlusOpen(false)
    // A queue-edit in progress belongs to the previous conversation — drop it
    // (the queued message is untouched server-side; the draft store still holds
    // the stashed draft, which the subscribed read below restores by itself).
    setQueueEdit(null)
  }, [activeId])

  useEffect(() => {
    if (!pinnedProjectId) {
      setScopedTickets([])
      return
    }
    let alive = true
    void fetch(`${API_ORIGIN}/api/projects/${encodeURIComponent(pinnedProjectId)}/tickets`)
      .then(async (res) => {
        const body = await res.json() as { tickets?: LocalTicket[] }
        if (alive) setScopedTickets(Array.isArray(body.tickets) ? body.tickets : [])
      })
      .catch(() => { if (alive) setScopedTickets([]) })
    return () => { alive = false }
  }, [pinnedProjectId])

  useEffect(() => {
    setActivePaletteIndex(0)
  }, [paletteTrigger?.mode, paletteTrigger?.query])

  useEffect(() => {
    if (activePaletteIndex >= visiblePaletteItems.length) {
      setActivePaletteIndex(Math.max(0, visiblePaletteItems.length - 1))
    }
  }, [activePaletteIndex, visiblePaletteItems.length])

  // Browser captures land as already-uploaded agent attachments — adopt them as
  // chips so they ride the next manual send.
  useEffect(() => {
    if (pendingCaptures.length === 0) return
    const captured = consumePendingCaptures()
    if (captured.length) setAttachmentDraft(draftKey, (prev) => [...prev, ...captured])
  }, [pendingCaptures, consumePendingCaptures, draftKey])


  /** The migration itself notifies both keys, so every mounted composer follows. */
  const adoptNewMissionDrafts = (conversationId: string): void => {
    migrateNewMissionComposerDrafts(conversationId)
  }

  const uploadFiles = async (files: File[]) => {
    if (active?.archivedAt || active?.elsewhere || files.length === 0) return
    setUploading(true)
    let conversation = active
    if (!conversation) {
      try {
        conversation = await materializeDraftConversation()
        adoptNewMissionDrafts(conversation.id)
      } catch (err) {
        notifyError(t('workspace.uploadFailed'), { detail: err instanceof Error ? err.message : undefined })
        setUploading(false)
        return
      }
    }
    // Unsupported images are rejected as ONE toast for the whole drop/pick.
    const rejectedImages = supportsImage ? 0 : files.filter((f) => f.type.startsWith('image/')).length
    if (rejectedImages > 0) {
      notifyError(rejectedImages === 1 ? t('imagesUnsupported') : t('imagesUnsupportedCount', { count: rejectedImages }))
    }
    for (const f of files) {
      if (!supportsImage && f.type.startsWith('image/')) continue
      try {
        const att = await uploadAgentAttachment(conversation.id, f)
        setAttachmentDraft(conversation.id, (prev) => [...prev, att])
      } catch (err) {
        const elsewhere = elsewhereOf(err)
        if (elsewhere) { setMissionPlace?.(conversation.id, elsewhere); break }
        notifyError(t('workspace.uploadFailed'), { detail: err instanceof Error ? err.message : undefined })
      }
    }
    setUploading(false)
  }
  const removeAttachment = async (id: string) => {
    try {
      if (active) await deleteAgentAttachment(active.id, id)
      setAttachmentDraft(draftKey, (prev) => prev.filter((a) => a.id !== id))
    } catch (err) {
      notifyError(t('errors.removeAttachmentFailed'), { detail: err instanceof Error ? err.message : undefined })
    }
  }

  const syncPalette = (text: string, caret: number, references = inlineReferences): void => {
    if (references.some(ref => caret > ref.start && caret <= ref.end)) {
      setPaletteTrigger(null)
      return
    }
    // `/model …` / `/effort …`: the palette offers the command's choices.
    const argument = slashArgumentContext(text, caret)
    if (argument) {
      setPaletteTrigger({ mode: 'command', trigger: '/', query: argument.query, start: argument.start, end: argument.end })
      setPlusOpen(false)
      return
    }
    const trigger = detectAgentPaletteTrigger(text, caret)
    setPaletteTrigger(trigger)
    if (trigger) setPlusOpen(false)
  }
  const triggerForMode = (mode: AgentPaletteMode): AgentPaletteTrigger['trigger'] => (
    mode === 'reference' ? '@' : mode === 'trace' ? '#' : '/'
  )
  const focusEditorAt = (caret: number): void => {
    requestAnimationFrame(() => {
      editorRef.current?.focus()
      editorRef.current?.setSelectionRange(caret, caret)
    })
  }
  // Whoever opens a mission with the mouse goes on writing in it. With the keyboard they go on along the list, on a touch
  // screen its keyboard would cover what they came to read, and nobody asked for it when the page loads.
  const openedId = useRef<string | null>(null)
  useEffect(() => {
    if (openedId.current === activeId) return
    const isMounting = openedId.current === null
    openedId.current = activeId
    if (!activeId || !ownsFocusChord || (isMounting && !navigator.userActivation?.isActive)) return
    if (document.activeElement?.matches(':focus-visible') || window.matchMedia?.('(pointer: coarse)').matches) return
    focusEditorAt((composerDrafts.get(activeId) ?? '').length)
  }, [activeId, ownsFocusChord])
  // Continued here: the editor is back, and it is where the person goes on.
  const focusWhenHere = useRef(false)
  const elsewhere = active?.elsewhere
  useEffect(() => {
    if (elsewhere || !focusWhenHere.current) return
    focusWhenHere.current = false
    // After what has just come with it, which this render did not have.
    focusEditorAt((composerDrafts.get(draftKey) ?? '').length)
  }, [elsewhere]) // eslint-disable-line react-hooks/exhaustive-deps
  // What was being written for its agent there goes on here, after what this composer had (its references keep their place).
  // It waits while another window has the mission, and while what is shown is not the draft: it would be written over.
  const takesDraft = !!active && !elsewhere && missionWindows.isEditable(active.id) && !inHistory && !inQueueEdit && !submitting
  useWrittenHere(takesDraft ? active.id : null, (text) => writeComposerDraft(active!.id, [composerDrafts.get(active!.id), text].filter(Boolean).join('\n\n'), composerReferenceDrafts.get(active!.id) ?? []))
  const openPaletteMode = (mode: AgentPaletteMode): void => {
    if (inQueueEdit) return
    const trigger = triggerForMode(mode)
    const el = editorRef.current
    const start = el?.selectionStart ?? input.length
    const end = el?.selectionEnd ?? start
    const next = replaceInlineRange(input, inlineReferences, start, end, trigger)
    setInput(next.text, next.references)
    setHistIndex(null)
    setPlusOpen(false)
    setPaletteTrigger({ mode, trigger, query: '', start, end: start + 1 })
    focusEditorAt(start + 1)
  }
  const selectPaletteItem = (item: AgentPaletteItem): void => {
    // Palette buttons can own focus when invoked with assistive technology or
    // the + menu. Restore the editable surface before its undoable insertion.
    editorRef.current?.focus()
    if (item.commandArg) {
      const command = SLASH_COMMANDS.find((entry) => entry.id === item.commandArg!.command)!
      void runSlashCommand({ command, name: command.names[0], args: item.commandArg.value })
      return
    }
    if (item.command) {
      const command = SLASH_COMMANDS.find((entry) => entry.id === item.command)!
      const rest = input.slice(paletteTrigger?.end ?? input.length).trimStart()
      // A choice or a message follows: complete the name and wait for it.
      if (command.arg === 'model' || command.arg === 'effort' || command.argRequired) {
        const head = slashInsertText(command)
        setInput(`${head}${rest}`)
        setHistIndex(null)
        setPlusOpen(false)
        setPaletteTrigger(command.arg === 'message' ? null : { mode: 'command', trigger: '/', query: '', start: head.length, end: head.length })
        focusEditorAt(head.length)
        return
      }
      void runSlashCommand({ command, name: command.names[0], args: '' })
      return
    }
    const next = insertPaletteSelection(input, paletteTrigger, item)
    const start = paletteTrigger?.start ?? input.length
    const end = paletteTrigger?.end ?? start
    const replacement = next.text.slice(start, next.caret)
    const { references } = replaceInlineRange(input, inlineReferences, start, end, replacement)
    if (item.chip) {
      const tokenStart = start + replacement.indexOf(item.chip.token)
      references.push({ key: crypto.randomUUID(), start: tokenStart, end: tokenStart + item.chip.token.length, chip: item.chip })
      references.sort((a, b) => a.start - b.start)
    }
    setInput(next.text, references)
    setHistIndex(null)
    setPaletteTrigger(null)
    setPlusOpen(false)
    focusEditorAt(next.caret)
  }

  // ── Queue-edit helpers ──────────────────────────────────────────────────────
  /** Show one queue slot in the composer (entry point and ↑/↓ moves). */
  const selectQueueSlot = (i: number): void => {
    const item = queuedMessages[i]
    if (!item) return
    editBaseTextRef.current = item.text
    // NOT setInput — the draft store keeps holding the real draft as the stash.
    setQueueEdit({ key: draftKey, queueId: item.queueId, text: item.text })
  }
  const enterQueueEdit = (i: number): void => {
    // Entering from history browsing: the real draft was '' (history nav only
    // starts from an empty box), so the stash the store must hold is ''.
    if (inHistory) setInput('')
    setHistIndex(null)
    selectQueueSlot(i)
  }
  useEffect(() => {
    if (!queueEditRequest || queueEditRequest.conversationId !== active?.id) return
    const index = queuedMessages.findIndex((item) => item.queueId === queueEditRequest.queueId)
    if (index < 0) return
    if (inQueueEdit) selectQueueSlot(index)
    else enterQueueEdit(index)
    focusEditorAt(queuedMessages[index].text.length)
    // Only a new menu selection should replace editor text, never a stream tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queueEditRequest])
  /** Leave the mode. 'restore' brings back the stashed draft; 'keep' promotes
   *  the current text to the draft (never-lose-input on conflict/drain). */
  const exitQueueEdit = (mode: 'restore' | 'keep', text?: string): void => {
    const edited = text ?? input
    setQueueEdit(null)
    // 'restore' just drops the override — the store still holds the stash.
    if (mode === 'keep') setInput(edited)
  }
  const saveQueueEdit = async (): Promise<void> => {
    const item = editingItem
    const text = input.trim()
    if (!item || !text) return // empty edit = nothing to save (Esc to cancel)
    try {
      const r = await editQueuedMessage(item.queueId, text)
      if (r === 'saved') {
        exitQueueEdit('restore')
      } else {
        // Dispatched while we were editing — keep the text so nothing is lost.
        toast.info(t('queueEdit.dispatched'))
        exitQueueEdit('keep')
      }
    } catch {
      // Stay in edit mode with the text intact — the user can retry Enter.
      notifyError(t('queueEdit.saveFailed'))
    }
  }
  // Drain race: the slot being edited left the queue (its turn started, or the
  // queue was cleared by Stop). Exit gracefully — dirty edits become the draft.
  useEffect(() => {
    if (!activeQueueEdit || queuedMessages.some((q) => q.queueId === activeQueueEdit.queueId)) return
    const dirty = input !== editBaseTextRef.current
    if (wasQueueConsumed(activeQueueEdit.queueId)) toast.info(t('queueEdit.dispatched'))
    exitQueueEdit(dirty ? 'keep' : 'restore')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingQueueId, queuedMessages, inQueueEdit])

  // ── Interrupt (Esc, /interrupt) ─────────────────────────────────────────────
  // Esc asks to interrupt: the turn stops after a short grace with an Undo toast
  // (a stray Esc costs nothing), or at once on a second Esc. The abort is the
  // one of the mission Esc was pressed in, even if the person switches away.
  const pendingInterrupt = useRef<{ timer: ReturnType<typeof setTimeout>; toastId: string | number; commit: () => void } | null>(null)
  const cancelInterrupt = useCallback((): void => {
    const pending = pendingInterrupt.current
    if (!pending) return
    clearTimeout(pending.timer)
    toast.dismiss(pending.toastId)
    pendingInterrupt.current = null
  }, [])
  const requestInterrupt = (): void => {
    if (pendingInterrupt.current) { pendingInterrupt.current.commit(); return }
    const stop = abort
    const commit = (): void => {
      const pending = pendingInterrupt.current
      if (!pending) return
      clearTimeout(pending.timer)
      toast.dismiss(pending.toastId)
      pendingInterrupt.current = null
      void stop()
    }
    const toastId = toast(t('keys.interrupting'), {
      description: t('keys.interruptingHint'),
      duration: INTERRUPT_GRACE_MS,
      action: { label: t('undo:action'), onClick: cancelInterrupt },
    })
    pendingInterrupt.current = { timer: setTimeout(commit, INTERRUPT_GRACE_MS), toastId, commit }
  }

  // ── Slash commands ──────────────────────────────────────────────────────────
  const clearCommandDraft = (): void => {
    writeComposerDraft(draftKey, '', [])
    setPaletteTrigger(null)
    setHistIndex(null)
    setPlusOpen(false)
  }
  /** Runs a command that does not send a message. False: refused, the draft stays. */
  const runSlashCommand = async (slash: ParsedSlashCommand): Promise<boolean> => {
    const id: SlashCommandId = slash.command.id
    if (id === 'model') {
      if (!slash.args) {
        clearCommandDraft()
        rootRef.current?.querySelector<HTMLButtonElement>('[data-testid="agent-runtime-selector"]')?.click()
        return true
      }
      const model = resolveModelArg(slash.args, models)
      if (!model) { notifyError(t('slash.model.unknown', { model: slash.args })); return false }
      clearCommandDraft()
      try {
        await setModel(model.value)
        toast.success(t('slash.model.done', { model: model.label }))
      } catch { notifyError(t('errors.modelSwitchFailed')) }
      return true
    }
    if (id === 'effort') {
      if (efforts.length === 0) { notifyError(t('slash.effort.unsupported')); return false }
      if (!slash.args) {
        clearCommandDraft()
        rootRef.current?.querySelector<HTMLButtonElement>('[data-testid="agent-runtime-selector"]')?.click()
        return true
      }
      const level = resolveEffortArg(slash.args, efforts)
      if (!level) { notifyError(t('slash.effort.unknown', { effort: slash.args, levels: efforts.join(', ') })); return false }
      clearCommandDraft()
      try {
        await setEffort(level)
        toast.success(t('slash.effort.done', { effort: t(`effort.${level}`, { defaultValue: level }) }))
      } catch { notifyError(t('errors.effortSwitchFailed')) }
      return true
    }
    if (id === 'help') { clearCommandDraft(); setCommandPanel({ kind: 'help' }); return true }
    if (!active) { notifyError(t('slash.needsMission')); return false }
    if (id === 'cost') { clearCommandDraft(); setCommandPanel({ kind: 'cost', conversationId: active.id }); return true }
    if (id === 'plan') {
      clearCommandDraft()
      // The plan's own view: the composer's Plan pill (hover, focus or click opens its steps).
      const pill = rootRef.current?.querySelector<HTMLElement>('[data-testid="agent-composer-plan"]')
      if (pill) { pill.focus(); pill.click() } else toast.info(t('slash.plan.none'))
      return true
    }
    if (id === 'interrupt') {
      clearCommandDraft()
      if (!busy) { toast.info(t('slash.interrupt.idle')); return true }
      cancelInterrupt()
      await abort()
      return true
    }
    if (id === 'compact') {
      if (busy) { notifyError(t('sessionRenew.errors.MISSION_BUSY')); return false }
      clearCommandDraft()
      const toastId = toast.loading(t('slash.compact.running'))
      try {
        await renewAgentSessionWithSummary(active.id)
        toast.success(t('slash.compact.done'), { id: toastId })
      } catch (error) {
        toast.dismiss(toastId)
        const code = error instanceof SessionRenewError ? error.code : null
        notifyError(t('slash.compact.failed'), {
          detail: code && RENEW_REFUSALS.has(code) ? t(`sessionRenew.errors.${code}`) : error instanceof Error && error.message ? error.message : undefined,
        })
      }
      return true
    }
    return false
  }

  const submit = async (mode?: 'interrupt') => {
    // Text is required (server contract: 400 on empty text) — an attachment-only
    // submit must NOT clear the chips into a silently-dropped turn.
    // A send during an upload would drop the pending attachment on the floor.
    if (blocked || uploading || !hasDraft || submittingRef.current) return
    // A known slash command runs here; anything else starting with `/` is sent as typed.
    const slash = parseSlashCommand(input)
    if (slash && !isMessageCommand(slash)) { await runSlashCommand(slash); return }
    if (slash?.command.id === 'interrupt' && busy && !canInterrupt) {
      // Where a send cannot cut the turn, an interrupt is a stop; the message then opens the next turn.
      cancelInterrupt()
      await abort()
    }
    const textForTurn = (slash ? slash.args : input.trim()) || contextChips.map((chip) => chip.token).join(' ')
    // `/steer` and `/queue` pick the delivery of a busy send; `/interrupt` cuts the running turn.
    const deliveryMode: AgentSendOptions['deliveryMode'] = slash
      ? (slash.command.id === 'queue' ? 'queue' : slash.command.id === 'steer' && busy ? 'steer' : slash.command.id === 'interrupt' && canInterrupt ? 'interrupt' : undefined)
      : steering ? (mode === 'interrupt' ? 'interrupt' : 'steer') : undefined
    const opts = {
      ...(attached.length ? { attachmentIds: attached.map((a) => a.id) } : {}),
      ...(contextChips.length ? { contextRefs: contextChips.map(toContextReference) } : {}),
    }
    const signature = JSON.stringify([textForTurn, opts])
    const previous = composerSubmissionIds.get(draftKey)
    const requestIdentity = previous?.signature === signature ? previous : { signature, queueId: `q-${crypto.randomUUID()}` }
    // Exactly what is being handed to the turn — the unit that gets cleared now
    // and handed back verbatim if the send is rejected.
    const submitted: AgentComposerDraftSnapshot = {
      text: input,
      references: inlineReferences,
      attachments: attached,
      submission: requestIdentity,
    }
    if (startOn && missionProjectId) {
      // It begins on another of the person's computers: nothing of it is made here, and it arrives as any mission of that one.
      if (attached.length) { notifyError(t('cloudProfiles:mission.choose.filesStay')); return }
      clearSubmittedComposerDraft(draftKey, submitted)
      submittingRef.current = true
      setSubmitting(true)
      try {
        const begun = await startThere(startOn, { projectId: missionProjectId, text: textForTurn, provider, ...(effectiveModel ? { model: effectiveModel } : {}), ...(effort ? { effort } : {}) })
        if (!begun) { restoreSubmittedComposerDraft(draftKey, submitted); return }
        await refreshConversations()
        await selectConversation(begun)
      } finally {
        submittingRef.current = false
        setSubmitting(false)
      }
      return
    }
    setComposerSubmission(draftKey, requestIdentity)
    // Clear BEFORE awaiting: the box must empty in the same beat the user bubble
    // appears, and a new mission materializing mid-send must find nothing left to
    // migrate into the conversation it creates (which is what used to resurrect
    // the text under the new key, in a composer this closure no longer owns).
    clearSubmittedComposerDraft(draftKey, submitted)
    setPaletteTrigger(null)
    setPlusOpen(false)
    setHistIndex(null)
    submittingRef.current = true
    setSubmitting(true)
    try {
      const result = await send(textForTurn, {
        ...opts,
        ...(attached.length ? { attachments: attached } : {}),
        queueId: requestIdentity.queueId,
        ...(deliveryMode ? { deliveryMode } : {}),
        ...(agentTurn ? { agentBusy: true } : {}),
      })
      // A materialized mission owns the draft from here on: rejection restores
      // into the conversation the turn actually reached, not the sentinel slot.
      const targetKey = result.conversationId ?? draftKey
      if (!result.accepted) {
        setComposerSubmission(targetKey, requestIdentity)
        restoreSubmittedComposerDraft(targetKey, submitted)
        return
      }
      // The synchronous clear happened before materialization. Anything now
      // in the destination belongs to a later edit, even if its text matches.
      setComposerSubmission(draftKey, null)
      setComposerSubmission(targetKey, null)
    } catch (error) {
      restoreSubmittedComposerDraft(draftKey, submitted)
      notifyError(t('errors.sendFailed'), { detail: error instanceof Error && error.message ? error.message : t('errors.sendFailedHint') })
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }
  const recall = (i: number) => {
    if (history[i] === undefined) {
      setHistIndex(null)
      return
    }
    setHistIndex(i)
    setInput(history[i])
  }
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return
    // ⌘↵ / Ctrl+Enter sends what is typed, even with a menu open (Enter would pick from it).
    if (isSendChord(e.nativeEvent)) {
      e.preventDefault()
      if (inQueueEdit) void saveQueueEdit()
      else void submit()
      return
    }
    if (paletteOpen) {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        if (visiblePaletteItems.length > 0) {
          setActivePaletteIndex((idx) => Math.min(visiblePaletteItems.length - 1, idx + 1))
        }
        return
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        if (visiblePaletteItems.length > 0) {
          setActivePaletteIndex((idx) => Math.max(0, idx - 1))
        }
        return
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        const item = visiblePaletteItems[activePaletteIndex] ?? visiblePaletteItems[0]
        // No choice matches a command's argument: Enter runs the command as typed (and says why it cannot).
        if (!item && paletteTrigger.mode === 'command' && e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault()
          void submit()
          return
        }
        e.preventDefault()
        if (item) selectPaletteItem(item)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setPaletteTrigger(null)
        return
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      // In queue-edit mode Enter SAVES the slot in place — it never sends.
      if (inQueueEdit) void saveQueueEdit()
      else void submit()
      return
    }
    if (e.key === 'Escape' && inQueueEdit) {
      e.preventDefault()
      e.stopPropagation() // don't let the panel treat it as a close
      exitQueueEdit('restore')
      return
    }
    if (e.key === 'Escape' && commandPanel) {
      e.preventDefault()
      e.stopPropagation()
      setCommandPanel(null)
      return
    }
    // A card open over the conversation goes first.
    if (e.key === 'Escape' && closeRunStripPanel(e.currentTarget)) {
      e.preventDefault()
      e.stopPropagation()
      return
    }
    // Esc interrupts the running turn (Undo for a moment; Esc again stops it at once).
    if (e.key === 'Escape' && busy && !blocked && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault()
      e.stopPropagation()
      requestInterrupt()
      return
    }
    // Arrow semantics: while ≥1 queued message exists the arrows drive the
    // QUEUE (edit-in-place); prompt history resumes once the queue drains.
    // ↑/↓ only hijack at the caret boundaries where the native move is a no-op
    // (start for ↑, end for ↓) — inside multi-line text they move the cursor.
    // A DIRTY slot never navigates away: your keystrokes can't be lost by an
    // accidental arrow; save (Enter) or cancel (Esc) first.
    const el = editorRef.current
    const caretAtStart = el?.selectionStart === 0 && el?.selectionEnd === 0
    const caretAtEnd = el?.selectionStart === input.length && el?.selectionEnd === input.length
    if (e.key === 'ArrowUp') {
      if (inQueueEdit) {
        const pristine = editingItem !== null && input === editingItem.text
        if (pristine && caretAtStart && editIdx > 0) {
          e.preventDefault()
          selectQueueSlot(editIdx - 1)
        }
        return
      }
      if (queuedMessages.length > 0) {
        if (caretAtStart) {
          e.preventDefault()
          enterQueueEdit(queuedMessages.length - 1) // start from the LAST queued
        }
        return
      }
      if (!inHistory && input === '' && history.length > 0) {
        e.preventDefault()
        recall(history.length - 1)
      } else if (inHistory) {
        e.preventDefault()
        recall(Math.max(0, histIndex - 1))
      }
      return
    }
    if (e.key === 'ArrowDown') {
      if (inQueueEdit) {
        const pristine = editingItem !== null && input === editingItem.text
        if (pristine && caretAtEnd) {
          e.preventDefault()
          if (editIdx < queuedMessages.length - 1) selectQueueSlot(editIdx + 1)
          else exitQueueEdit('restore') // past the newest → back to the draft
        }
        return
      }
      if (queuedMessages.length > 0) return // history nav suspended while queued
      if (inHistory) {
        e.preventDefault()
        if (histIndex < history.length - 1) recall(histIndex + 1)
        else {
          setHistIndex(null)
          setInput('')
        }
      }
      return
    }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && inHistory) {
      setHistIndex(null)
    }
  }

  if (active?.archivedAt) return <p role="status" className="px-4 py-3 text-sm text-muted-foreground">{t('archive.readOnly')}</p>
  if (active && elsewhere) return (
    <div ref={rootRef} className="@container shrink-0">
      <MissionOrders key={active.id} missionId={active.id} projectId={active.pinned_project_id} place={elsewhere} lastSaid={messages[messages.length - 1]?.id}>
        <MissionElsewhereStrip missionId={active.id} place={elsewhere} lost={lost} draftKept={hasDraft || attached.length > 0}
          onContinued={() => { focusWhenHere.current = true; setMissionPlace?.(active.id, null) }}
          onRefused={(name) => setMissionPlace?.(active.id, { computerId: '', name: name || elsewhere.name })}>
          <MissionPlanPill messages={messages} />
        </MissionElsewhereStrip>
      </MissionOrders>
      {/* As far from the end of the window, and in split view in line with the composers beside it. */}
      <AgentGitBar projectId={null} />
    </div>
  )

  return (
    <div ref={rootRef} className="@container shrink-0">
      {commandPanel && <ComposerCommandPanel view={commandPanel} onClose={() => { setCommandPanel(null); editorRef.current?.focus() }} />}
      {inQueueEdit && editingItem && (
        <div
          data-testid="queue-edit-chip"
          className="mb-1 flex items-center gap-1.5 rounded-md border border-accent-highlight/30 bg-accent-highlight/10 px-2 py-1 text-xs text-accent-highlight"
        >
          <Pencil className="h-3 w-3 shrink-0" />
          <span className="font-medium">{t('queueEdit.editing', { n: editIdx + 1, m: queuedMessages.length })}</span>
          <span className="truncate text-muted-foreground">{t('queueEdit.hint')}</span>
          <button
            type="button"
            onClick={() => exitQueueEdit('restore')}
            aria-label={t('queueEdit.cancel')}
            title={t('queueEdit.cancel')}
            className="-my-1 ml-auto flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}
      {inHistory && (
        <div className="mb-1 flex items-center gap-1.5 px-1 text-xs text-muted-foreground">
          <History className="h-3 w-3" />
          {t('history.hint')}
        </div>
      )}
      {(attached.length > 0 || uploading) && (
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          {uploading && (
            // In-flight uploads live in the attachment row, independent of the + menu.
            <span role="status" data-testid="composer-upload-pending" className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-border/60 px-2 py-0.5 text-caption text-muted-foreground">
              <LiveDot tone="info" size="xs" aria-hidden />
              {t('composer.uploading')}
            </span>
          )}
          {attached.map((a) => (
            <AgentComposerAttachmentChip
              key={a.id}
              conversationId={activeId}
              attachment={a}
              removeLabel={t('attachment.remove', { name: a.filename })}
              onRemove={() => removeAttachment(a.id)}
            />
          ))}
        </div>
      )}
      {(compactProcesses.length > 0) && (
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          {compactProcesses.map((process, index) => (
            <BackgroundProcessChip
              key={backgroundProcessKey(process)}
              process={process}
              accentVariant={backgroundAccentVariants[index % backgroundAccentVariants.length]}
              onKill={killBackgroundProcess}
              onOpen={setSelectedProcess}
            />
          ))}
        </div>
      )}
      <div
        data-testid="agent-composer-box"
        data-mission-composer
        data-drag-over={dragOver || undefined}
        className={`relative flex flex-col gap-2 rounded-panel border bg-surface px-3 py-3 shadow-2 transition-colors ${
          dragOver
            ? 'border-dashed border-accent-primary bg-accent-primary/5'
            : inQueueEdit ? 'border-accent-highlight/50' : inHistory ? 'border-dashed border-foreground/35'
              : 'border-border/30 focus-within:border-accent-primary/50 focus-within:ring-1 focus-within:ring-accent-primary/20'
        }`}
        onDragOver={(e) => {
          if (!canAttach) return
          e.preventDefault()
          const types = Array.from(e.dataTransfer?.types ?? [])
          const isSpec = types.includes(SPEC_DRAG_TYPE)
          if (isSpec || types.includes('Files')) {
            setDragOver(true)
            setSpecDragOver(isSpec)
          }
        }}
        onDragLeave={(e) => {
          // Leaving into a child is not leaving the drop target.
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
          setDragOver(false)
        }}
        onDrop={(e) => {
          setDragOver(false)
          if (!canAttach) return
          e.preventDefault()
          if (Array.from(e.dataTransfer.types).includes(SPEC_DRAG_TYPE)) {
            const chip = readSpecDrag(e.dataTransfer.getData(SPEC_DRAG_TYPE), draftKey, pinnedProjectId)
            if (!chip) return
            const caret = insertDroppedSpec(draftKey, chip, editorRef.current?.selectionStart ?? input.length)
            setHistIndex(null)
            setPaletteTrigger(null)
            focusEditorAt(caret)
            return
          }
          const files = Array.from(e.dataTransfer.files)
          if (files.length) void uploadFiles(files)
        }}
      >
        {dragOver && (
          <div
            aria-hidden
            data-testid="agent-composer-drop-hint"
            className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center gap-2 rounded-3xl bg-card/85 text-sm font-medium text-accent-primary"
          >
            <Paperclip className="h-4 w-4" />
            {t(specDragOver ? 'composer.dropSpec' : 'composer.dropFiles')}
          </div>
        )}
        <AgentThinkingHalo active={isStreaming} radius="calc(var(--radius-panel) + 1px)" inset={-1} />
        {paletteOpen && (
          <AgentContextPalette
            paletteId={paletteId}
            items={visiblePaletteItems}
            mode={paletteTrigger.mode}
            query={paletteTrigger.query}
            activeIndex={activePaletteIndex}
            onActiveIndexChange={setActivePaletteIndex}
            onSelect={selectPaletteItem}
          />
        )}
        {canAttach && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              onChange={(e) => {
                const files = Array.from(e.target.files ?? [])
                if (files.length) void uploadFiles(files)
                e.target.value = ''
              }}
            />
          </>
        )}

        <div className="min-w-0 flex-1">
          <AgentComposerEditor
            key={draftKey}
            ref={editorRef}
            value={input}
            references={inQueueEdit ? [] : inlineReferences}
            autoFocus={autoFocus}
            onChange={(value, references, caret) => {
              // Editing a queued slot: keep the keystrokes OUT of the draft store
              // (it still holds the stashed draft) and stay in the mode — Enter
              // saves, Esc cancels.
              if (inQueueEdit) {
                setQueueEdit((current) => (current ? { ...current, text: value } : current))
                return
              }
              if (inHistory) setHistIndex(null)
              setInput(value, references)
              syncPalette(value, caret, references)
            }}
            onSelect={(start) => {
              // Existing atomic references are already resolved, so placing the
              // cursor next to one must not reopen its autocomplete menu.
              if (!inQueueEdit) syncPalette(editorRef.current?.value ?? input, start)
            }}
            onKeyDown={onKeyDown}
            onPaste={(e) => {
              if (!canAttach) return
              const files = Array.from(e.clipboardData.files)
              if (files.length) { e.preventDefault(); void uploadFiles(files) }
            }}
            disabled={blocked}
            ariaLabel={t('composer.ariaLabel')}
            ariaExpanded={paletteOpen}
            ariaControls={paletteOpen ? paletteId : undefined}
            ariaActiveDescendant={paletteOpen && visiblePaletteItems.length > 0 ? `${paletteId}-opt-${activePaletteIndex}` : undefined}
            placeholder={
              // The block names its real cause: no provider, or another window owns the draft.
              providersReady === false ? t('noProvider.placeholder')
                : blocked ? t('composer.blockedByWindow')
                : steering ? t('steerSend.placeholder')
                  : busy ? t('queue.placeholder')
                    // A mission in progress asks for a reply; only the EMPTY
                    // compose screen invites a new mission.
                    : active && !unstarted ? t('composerReplyPlaceholder') : t(`missionPlaceholders.${welcomeIndex}`, { defaultValue: t('composerPlaceholder') })
            }
            title={inQueueEdit ? t('queueEdit.hint') : inHistory ? t('history.hint') : undefined}
            className={`min-h-[2.5rem] max-h-64 min-w-0 w-full resize-none overflow-y-auto bg-transparent text-sm outline-none ${
              inHistory ? 'italic text-muted-foreground' : 'text-foreground'
            }`}
          />
        </div>
        {/* One row, two groups. The chips on the left name themselves only when the composer is wide enough
            for every name AND the usage, the model and the send controls on the right (`@min-[1120px]`); a
            narrower composer (a split pane, a small window) keeps their icons and counts. One breakpoint for
            all of them: at 640px the names alone took the row and pushed the send button out of the box. */}
        <div className="flex w-full items-center gap-1" data-testid="agent-composer-controls">
        {!inQueueEdit && <AgentPlusMenu
          open={plusOpen}
          canAttach={canAttach}
          uploading={uploading}
          onToggle={() => {
            setPlusOpen((open) => !open)
            setPaletteTrigger(null)
          }}
          onClose={() => setPlusOpen(false)}
          onOpenMode={openPaletteMode}
          onAttachFile={() => {
            setPlusOpen(false)
            fileInputRef.current?.click()
          }}
          canBrowserCapture={isBrowserCaptureEnabled() && !!(pinnedProjectId ?? activeProjectId)}
          onOpenBrowser={() => {
            setPlusOpen(false)
            openBrowser()
          }}
        />}
          {activeId && !unstarted && <MissionPlanPill messages={messages} />}
          {activeId && !unstarted && backgroundProjectId && (
            <HoverPopover
              label={t('backgroundProcess.history.title')}
              description={t('backgroundProcess.history.description')}
              testId="agent-composer-processes-popover"
              trigger={
                <button
                  type="button"
                  aria-label={t('backgroundProcess.history.open')}
                  data-testid="agent-composer-processes"
                  className="relative inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-1.5 text-sm text-muted-foreground hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
                >
                  <ListTree className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="hidden @min-[1120px]:inline">{t('backgroundProcess.history.button')}</span>
                  {backgroundProcesses.length > 0 && (
                    <span aria-hidden className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-accent-info/15 px-1 text-caption font-medium tabular-nums text-accent-info">
                      {backgroundProcesses.length}
                    </span>
                  )}
                </button>
              }
            >
              <BackgroundProcessesPanel processes={backgroundProcessHistory} loading={historyLoading} error={historyError}
                onRefresh={refreshHistory ?? (async () => {})} onSelect={setSelectedProcess}
                onViewAll={() => setProcessHistoryScope({ chatId: activeId, projectId: backgroundProjectId })} />
            </HoverPopover>
          )}
          {activeId && !unstarted && backgroundProjectId && (
            <HoverPopover
              label={t('missionResources.title')}
              description={t('missionResources.description')}
              testId="agent-composer-resources-popover"
              width={420}
              onOpenChange={setResourcesOpen}
              trigger={
                <button
                  type="button"
                  aria-label={t('missionResources.open')}
                  data-testid="agent-composer-resources"
                  className="relative inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-1.5 text-sm text-muted-foreground hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
                >
                  <Activity className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="hidden @min-[1120px]:inline">{t('missionResources.button')}</span>
                </button>
              }
            >
              <Suspense fallback={null}>
                <MissionResourcesPanel projectId={backgroundProjectId} chatId={activeId} snapshot={missionResources.latest} samples={missionResources.samples} error={missionResources.error} onScanned={() => void missionResources.refresh()} />
              </Suspense>
            </HoverPopover>
          )}
          {unstarted ? <MissionComputerSelector computers={otherComputers} chosen={startOn?.id ?? null} busy={submitting && !!startOn} onChoose={(computer) => setStartOnId(computer?.id ?? null)} />
            : active && <MoveMissionSelector missionId={active.id} projectId={active.pinned_project_id} />}
          {unstarted && !hideProjectSelector && (
          <div className="flex min-w-0 items-center overflow-hidden [&_button]:h-8 [&_button]:text-sm [&_button_span]:max-w-20 @max-[640px]:[&_button_span]:hidden"><AgentProjectSelector
            pinnedProjectId={active ? active.pinned_project_id : draftPinnedProjectId}
            onSelect={(id) => void setPinnedProject(id)}
          /></div>
        )}

          <div className="ml-auto flex min-w-0 max-w-[60%] items-center gap-1">
            {active && <AgentUsagePill conversationId={active.id} usage={active.usage} contextUsage={active.contextUsage} busy={isStreaming} modeBlocked={!!conversationMode?.interruptWhileBusy} />}
            <AgentRuntimeSelector provider={provider} providers={selectableProviders.map(value => ({ value, label: providerOptionLabel(value) }))}
              models={models} model={effectiveModel} efforts={efforts} effort={effort}
              defaultEffort={defaultReasoningEffortForProvider(provider, effectiveModel) ?? ''}
              status={providerCatalog.status} customModelAliases={customModelAliases}
              onProvider={value => { void setProvider(value).catch(() => notifyError(t('errors.providerSwitchFailed'))) }}
              onModel={value => { void setModel(value).catch(() => notifyError(t('errors.modelSwitchFailed'))) }}
              onEffort={value => { void setEffort(value).catch(() => notifyError(t('errors.effortSwitchFailed'))) }} />
        {/* Stop remains separate from Send/Save so typing never hides it. */}
        {busy && <StopButton onPress={() => void abort()} />}
        {inQueueEdit ? (
          <button
            type="button"
            onClick={() => void saveQueueEdit()}
            disabled={blocked || !input.trim()}
            aria-label={t('queueEdit.save')}
            title={t('queueEdit.save')}
            className="inline-flex h-8 w-8 items-center justify-center shrink-0 rounded-full bg-accent-highlight p-1.5 text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Check className="h-4 w-4" />
          </button>
        ) : steering ? (
          <>
            {/* Secondary: cut the running step now (the person's explicit choice). */}
            {canInterrupt && <button
              type="button"
              onClick={() => void submit('interrupt')}
              disabled={blocked || !hasDraft || submitting}
              aria-label={t('interrupt.send')}
              title={t('interrupt.sendHint')}
              data-testid="agent-composer-interrupt"
              className="inline-flex h-7 w-7 items-center justify-center shrink-0 rounded-full border border-border/60 p-1 text-muted-foreground transition-colors hover:border-accent-highlight/60 hover:text-accent-highlight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-highlight/50 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Zap className="h-3.5 w-3.5" />
            </button>}
            {/* Primary: the message reaches the running turn at its next step; nothing is cut. */}
            <button
              type="button"
              onClick={() => void submit()}
              disabled={blocked || !hasDraft || submitting}
              aria-label={t('steerSend.send')}
              title={t('steerSend.sendHint')}
              data-testid="agent-composer-steer"
              className="relative inline-flex h-8 w-8 items-center justify-center shrink-0 rounded-full bg-accent-primary p-1.5 text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <SendHorizontal className="h-4 w-4" />
            </button>
          </>
        ) : busy ? (
          <button
            type="button"
            onClick={() => void submit()}
            disabled={blocked || !hasDraft || submitting}
            aria-label={t('queue.send')}
            title={t('queue.sendHint')}
            className="relative inline-flex h-8 w-8 items-center justify-center shrink-0 rounded-full bg-accent-info p-1.5 text-background transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <SendHorizontal className="h-4 w-4" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void submit()}
            disabled={blocked || !hasDraft || submitting}
            aria-label={t('send')}
            title={t('sendHint')}
            className="inline-flex h-8 w-8 items-center justify-center shrink-0 rounded-full bg-accent-primary p-1.5 text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <SendHorizontal className="h-4 w-4" />
          </button>
        )}
          </div>
        </div>
      </div>
      {/* Git strip: current branch (switchable) + last commit of the mission's
          pinned project, or the branch of the Spec the mission builds. */}
      <AgentGitBar projectId={gitProjectId} branchOverride={conversationMode?.gitBranch ?? null} />
      {selectedProcess && selectedProcess.chatId === activeId && selectedProcess.projectId === backgroundProjectId && (
        <BackgroundProcessLogsModal
          process={backgroundProcessHistory.find(process => backgroundProcessKey(process) === backgroundProcessKey(selectedProcess)) ?? selectedProcess}
          onClose={() => setSelectedProcess(null)}
          onKill={killBackgroundProcess}
        />
      )}
      {processHistoryScope && processHistoryScope.chatId === activeId && processHistoryScope.projectId === backgroundProjectId && (
        <BackgroundProcessHistoryModal processes={backgroundProcessHistory} loading={historyLoading} error={historyError} onRefresh={refreshHistory} onClose={() => setProcessHistoryScope(null)} onKill={killBackgroundProcess} />
      )}
    </div>
  )
}
