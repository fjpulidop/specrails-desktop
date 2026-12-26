import { Children, isValidElement, memo, useEffect, useMemo, useRef, useState, type ComponentProps, type ComponentType, type ReactNode, useContext } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { AlertCircle, AtSign, Bot, BriefcaseBusiness, Check, Copy, Download, File, FileText, GitPullRequest, Hash, Image as ImageIcon, Laptop, Loader2, Paperclip, Play, Sparkles, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { format, isToday } from 'date-fns'
import { getDateFnsLocale } from '../../../lib/i18n'
import { shortDay, toDate } from '../../../lib/relative-time'
import { paintable } from '../lib/live-markdown'
import { isReadWhole, rehypeSteadyText, splitStreamedMarkdown } from '../lib/stream-markdown-blocks'
import { cn } from '../../../lib/utils'
import { keyboardLabel } from '../../../lib/keyboard-label'
import { useWebViewModal } from '../../browser/context/WebViewModalContext'
import { MediaLightbox } from '../../../components/AttachmentPreviewLightbox'
import { formatBytes, isImageAttachment } from '../lib/attachment-display'
import { Button } from '../../../components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { extractAgentOptions } from './agent-options'
import { promoteAgentProtocolFences } from './agent-fence-promotion'
import { FEATURE_TERMINAL_PANEL } from '../../../lib/feature-flags'
import { useDesktop } from '../../../hooks/useDesktop'
import { MissionTerminalHostContext } from '../lib/mission-terminal-tabs'
import { commandRunKey, CommandMessageContext, startCommandRun } from '../lib/mission-command-runs'
import { MissionCommandOutput } from './MissionCommandOutput'
import { useCopyFeedback } from '../hooks/useCopyFeedback'
import { useTerminals } from '../../terminals/context/TerminalsContext'
import { useMissionCommandTarget } from '../context/MissionCommandContext'
import { commandTerminalName, runnableCommand } from '../lib/run-command'
import type { AgentMessageIntent } from '../lib/agent-api'
import { parseAgentRefHref, remarkAgentRefs, type AgentRefTarget } from '../lib/agent-refs'
import { fetchAgentAttachmentBlob, type AgentAttachment, type AgentContextReference } from '../lib/agent-api'
import { MessageSentFrom } from '../../cloud-profiles/components/MissionElsewhere'
import { AgentRefChip } from './AgentRefChip'
import { AgentDeliveryReceipt } from './AgentDeliveryReceipt'
import { extractExtensionFences } from './agent-extension-fences'
import { AgentWorkspacePlanCard } from './AgentWorkspacePlanCard'
import { WORKSPACE_PLAN_TAG } from '../lib/workspace-plan'
import { useIsConversationStreaming } from '../hooks/useAgentLive'
import type { MissionFenceCardProps } from '../context/MissionExtensionsContext'
import { LiveDot } from '../../../components/ui/live-dot'

// Token-based markdown styling — works across ALL themes (no prose-invert, which
// would break light themes). Tables, bold, code, lists, blockquotes, links.
/** Mission markdown styling, shared with the "Ask about this" side thread. */
export const MISSION_MARKDOWN_CLASS = cn(
  'max-w-[72ch] text-body leading-relaxed text-foreground [overflow-wrap:anywhere]',
  '[&>:first-child]:mt-0 [&>:last-child]:mb-0',
  '[&_p]:my-3.5 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0',
  '[&_h1]:mt-5 [&_h1]:mb-2 [&_h1]:text-title [&_h1]:font-semibold',
  '[&_h2]:mt-5 [&_h2]:mb-2 [&_h2]:text-strong [&_h2]:font-semibold',
  '[&_h3]:mt-4 [&_h3]:mb-1.5 [&_h3]:text-sm [&_h3]:font-semibold',
  '[&_strong]:font-semibold [&_strong]:text-foreground',
  '[&_em]:italic',
  '[&_a[href]]:text-accent-info [&_a[href]]:underline [&_a[href]]:underline-offset-2',
  '[&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-1',
  // Two parts of a list that is written in chunks (`splitStreamedMarkdown`) are as close as two of its items.
  '[&_ul+ul]:mt-0 [&_ul:has(+ul)]:mb-0 [&_ol+ol]:mt-0 [&_ol:has(+ol)]:mb-0',
  '[&_code]:rounded-control [&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.85em] [&_code]:text-foreground',
  '[&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-surface [&_pre]:p-3',
  '[&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-foreground',
  '[&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-accent-primary/40 [&_blockquote]:pl-3 [&_blockquote]:text-foreground',
  '[&_hr]:my-3 [&_hr]:border-border/60',
  // Premium tables. A column is never narrower than its longest word: the table moves sideways in its frame instead.
  '[&_table]:w-full [&_table]:border-collapse [&_table]:rounded-lg [&_table]:[overflow-wrap:break-word]',
  '[&_th]:border [&_th]:border-border [&_th]:bg-surface [&_th]:px-2.5 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-semibold',
  '[&_td]:border [&_td]:border-border [&_td]:px-2.5 [&_td]:py-1.5',
  '[&_tr:nth-child(even)]:bg-surface/40',
)

/** What is drawn in its own way wherever a text has those styles. */
export const MISSION_MARKDOWN_PARTS = {
  // A wide table scrolls inside the column instead of pushing the thread sideways.
  table: ({ children }: { children?: ReactNode }) => (
    <div className="my-2 max-w-full overflow-x-auto" data-testid="agent-md-table-wrap">
      <table>{children}</table>
    </div>
  ),
}

const MD = MISSION_MARKDOWN_CLASS

function CopyButton({ text, timestampIso, className }: { text: string; timestampIso?: string; className?: string }) {
  const { t } = useTranslation('agent')
  const { copied, failed, copy } = useCopyFeedback()
  const onCopy = () => {
    // Include the full `yyyy-MM-dd HH:mm:ss` as a header line, so a copied
    // message carries its timestamp (the bubble shows a compact form).
    let payload = text
    if (timestampIso) {
      const d = toDate(timestampIso)
      if (d) payload = `[${format(d, 'yyyy-MM-dd HH:mm:ss')}]\n${text}`
    }
    void copy(payload)
  }
  const label = copied ? t('copied') : t('copy')
  return (
    <button
      type="button"
      onClick={onCopy}
      aria-label={label}
      title={label}
      className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-surface hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary group-hover:opacity-100', className)}
      data-agent-interactive
    >
      {copied ? <Check className="h-3 w-3 text-accent-success" aria-hidden /> : <Copy className={cn('h-3 w-3', failed && 'text-destructive')} aria-hidden />}
      <span className="sr-only" role="status">{copied ? t('copied') : failed ? t('header.copyFailed') : ''}</span>
    </button>
  )
}

/**
 * Run for a one-command shell block in a mission with a project: a new terminal of that project (its
 * Intent worktree while one is active) opens in the panel with the command typed and started, so the
 * person sees its output and can answer its prompts (a password, a confirmation). Only on their click.
 */
function RunCommandButton({ command }: { command: string }) {
  const { t } = useTranslation('agent')
  const target = useMissionCommandTarget()
  const { activeProjectId } = useDesktop()
  const terminals = useTerminals()
  const inMissionColumn = useContext(MissionTerminalHostContext)
  const messageId = useContext(CommandMessageContext)
  const [state, setState] = useState<'idle' | 'busy' | 'started'>('idle')
  // The terminal panel shows the active project's terminals: run only where the person will see it.
  if (!FEATURE_TERMINAL_PANEL || !target || target.projectId !== activeProjectId) return null
  const run = async () => {
    setState('busy')
    // In a mission column the output shows in a box under the block; elsewhere in the bottom panel.
    if (inMissionColumn) {
      await startCommandRun(terminals, commandRunKey(target.conversationId, messageId ?? '', command), target.conversationId, target.projectId, command)
      setState('idle')
      return
    }
    const session = await terminals.createAndType(target.projectId, `${command}\n`, { name: commandTerminalName(command), conversationId: target.conversationId })
    if (session) terminals.setVisibility(target.projectId, 'restored')
    setState(session ? 'started' : 'idle')
    if (session) window.setTimeout(() => setState('idle'), 2500)
  }
  const label = state === 'started' ? t('runCommand.started') : t('runCommand.run', { command })
  return (
    <button
      type="button"
      onClick={() => void run()}
      disabled={state === 'busy'}
      aria-label={label}
      title={label}
      data-testid="agent-code-run"
      className="absolute right-8 top-1 flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-background/60 hover:text-foreground disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
      data-agent-interactive
    >
      {state === 'busy' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : state === 'started' ? <Check className="h-3.5 w-3.5 text-accent-success" aria-hidden /> : <Play className="h-3.5 w-3.5" aria-hidden />}
      <span className="sr-only" role="status">{state === 'started' ? t('runCommand.started') : ''}</span>
    </button>
  )
}

/**
 * Fenced code block: the language as a quiet label and a copy button, both in
 * a top band so neither covers the code. A block that names no language has no
 * band: its copy button keeps a gutter of its own beside the code. The copy reads the rendered text, so
 * it matches exactly what the reader sees.
 */
function AgentCodeBlock({ children }: { children?: ReactNode }) {
  const { t } = useTranslation('agent')
  const preRef = useRef<HTMLPreElement>(null)
  const { copied, failed, copy } = useCopyFeedback()
  const child = Children.toArray(children)[0]
  const codeClass = isValidElement<{ className?: string; children?: ReactNode }>(child) ? child.props.className ?? '' : ''
  const language = /language-([\w+#.-]+)/.exec(codeClass)?.[1] ?? null
  const source = isValidElement<{ children?: ReactNode }>(child) ? Children.toArray(child.props.children).map((part) => (typeof part === 'string' ? part : '')).join('') : ''
  const messageId = useContext(CommandMessageContext)
  // While the message is being written, a command can still be half of one.
  const command = messageId === null ? null : runnableCommand(language, source)
  const band = language !== null
  const target = useMissionCommandTarget()
  const inMissionColumn = useContext(MissionTerminalHostContext)
  const label = copied ? t('copied') : failed ? t('header.copyFailed') : t('copyCode')
  return (
    <div className={cn('group/code relative', !band && 'rounded-lg bg-surface pr-9')} data-testid="agent-code-block">
      {command && <RunCommandButton command={command} />}
      {language && (
        <span className="pointer-events-none absolute left-3 top-1.5 select-none font-mono text-xs text-muted-foreground" data-testid="agent-code-language">
          {language}
        </span>
      )}
      <button
        type="button"
        onClick={() => void copy(preRef.current?.textContent ?? '')}
        aria-label={label}
        title={label}
        // A command's copy sits beside its Run button and stays in view; other blocks show it on hover.
        className={cn(
          'absolute right-1.5 flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-opacity hover:bg-background/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary',
          band ? 'top-1' : 'top-2.5',
          !command && 'opacity-0 focus-visible:opacity-100 group-hover/code:opacity-100',
        )}
        data-agent-interactive
      >
        {copied ? <Check className="h-3.5 w-3.5 text-accent-success" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
        <span className="sr-only" role="status">{copied ? t('copied') : ''}</span>
      </button>
      <pre ref={preRef} style={band ? { paddingTop: '1.75rem' } : { background: 'transparent' }}>{children}</pre>
      {command && inMissionColumn && target && (
        <MissionCommandOutput runKey={commandRunKey(target.conversationId, messageId ?? '', command)} conversationId={target.conversationId} />
      )}
    </div>
  )
}

/**
 * Quiet per-bubble timestamp (messaging-app convention). 12px at 60% (75% on
 * hover of the bubble group) — readable without competing with the message.
 * Today shows `HH:mm`, older messages `MMM d, HH:mm` (locale-aware); the full
 * locale date+time is the tooltip and the copy payload keeps the sortable
 * `yyyy-MM-dd HH:mm:ss`. Renders nothing without a valid timestamp.
 */
function MessageTime({ iso }: { iso?: string }) {
  if (!iso) return null
  const d = toDate(iso)
  if (!d) return null
  const locale = getDateFnsLocale()
  return (
    <time
      dateTime={d.toISOString()}
      title={format(d, 'PPpp', { locale })}
      className="shrink-0 select-none text-xs leading-none tabular-nums text-muted-foreground transition-colors duration-200 group-hover:text-muted-foreground"
    >
      {isToday(d) ? format(d, 'HH:mm') : shortDay(d, { withTime: true })}
    </time>
  )
}


function AgentAttachmentDialog({
  conversationId,
  attachment,
  onClose,
}: {
  conversationId: string
  attachment: AgentAttachment | null
  onClose: () => void
}) {
  const { t } = useTranslation('agent')
  const [objectUrl, setObjectUrl] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    if (!attachment) {
      setObjectUrl(null)
      setLoadError(null)
      return
    }
    let disposed = false
    setObjectUrl(null)
    setLoadError(null)
    fetchAgentAttachmentBlob(conversationId, attachment.id)
      .then((blob) => {
        if (disposed) return
        setObjectUrl(URL.createObjectURL(blob))
      })
      .catch((err) => {
        if (disposed) return
        setLoadError(err instanceof Error ? err.message : t('attachment.loadFailed'))
      })
    return () => {
      disposed = true
    }
  }, [attachment, conversationId, t])

  useEffect(() => {
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [objectUrl])

  if (!attachment) return null

  if (isImageAttachment(attachment)) {
    // One lightbox for the whole app (modal standard): Radix on the media layer.
    return (
      <MediaLightbox
        open
        onClose={onClose}
        filename={attachment.filename}
        subtitle={formatBytes(attachment.size) || attachment.mimeType}
        src={objectUrl}
        mimeType={attachment.mimeType}
        error={loadError ? t('attachment.loadError', { error: loadError }) : null}
      />
    )
  }

  // Non-image attachment: a short download confirm on the modal standard.
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="confirm" layer="media" showCloseButton={false}>
        <DialogHeader icon={<File />}>
          <DialogTitle>{t('attachment.downloadTitle')}</DialogTitle>
          <DialogDescription>{t('attachment.downloadPrompt')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-3">
          <div className="min-w-0">
            <p className="truncate text-body font-medium text-foreground">{attachment.filename}</p>
            <p className="text-xs text-muted-foreground">{[formatBytes(attachment.size), attachment.mimeType].filter(Boolean).join(' · ')}</p>
          </div>
          {loadError && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{t('attachment.loadError', { error: loadError })}</span>
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} data-agent-interactive>
            {t('attachment.cancelDownload')}
          </Button>
          {objectUrl ? (
            <Button asChild data-agent-interactive>
              <a href={objectUrl} download={attachment.filename}>
                <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                {t('attachment.download')}
              </a>
            </Button>
          ) : (
            <Button type="button" disabled>
              {loadError ? <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden /> : <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" aria-hidden />}
              {t('attachment.download')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Files the agent produced with its reply (e.g. images Codex generated): images
 * render inline and open the lightbox; any other file falls back to a chip.
 */
export function AgentReplyAttachments({ conversationId, attachments = [], remoteFiles }: { conversationId?: string; attachments?: AgentAttachment[]; remoteFiles?: string[] }) {
  const [selected, setSelected] = useState<AgentAttachment | null>(null)
  if (!conversationId || (attachments.length === 0 && !remoteFiles?.length)) return null
  const images = attachments.filter(isImageAttachment)
  const files = attachments.filter((attachment) => !isImageAttachment(attachment))
  return (
    <>
      {images.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-2" data-testid="agent-reply-images">
          {images.map((image) => (
            <AgentReplyImage key={image.id} conversationId={conversationId} image={image} onOpen={() => setSelected(image)} />
          ))}
        </div>
      )}
      <AgentAttachmentChips conversationId={conversationId} attachments={files} remoteFiles={remoteFiles} />
      <AgentAttachmentDialog conversationId={conversationId} attachment={selected} onClose={() => setSelected(null)} />
    </>
  )
}

function AgentReplyImage({ conversationId, image, onOpen }: { conversationId: string; image: AgentAttachment; onOpen: () => void }) {
  const { t } = useTranslation('agent')
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let disposed = false
    let url: string | null = null
    setSrc(null)
    setFailed(false)
    fetchAgentAttachmentBlob(conversationId, image.id)
      .then((blob) => {
        if (disposed) return
        url = URL.createObjectURL(blob)
        setSrc(url)
      })
      .catch(() => { if (!disposed) setFailed(true) })
    return () => {
      disposed = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [conversationId, image.id])
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t('attachment.openPreview', { name: image.filename })}
      title={image.filename}
      // As tall while it loads as when it is there: nothing below it moves.
      className="group/image relative block h-60 max-w-full overflow-hidden rounded-xl border border-border/60 bg-foreground/[0.04] transition-colors hover:border-accent-primary/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/60"
      data-agent-interactive
    >
      {src
        ? <img src={src} alt={image.filename} className="block h-full w-auto max-w-full object-contain" />
        : <div className="flex aspect-video h-full max-w-full items-center justify-center text-xs text-muted-foreground">
            {failed ? t('attachment.loadFailed') : <ImageIcon className="h-6 w-6 animate-pulse text-muted-foreground" aria-hidden />}
          </div>}
    </button>
  )
}

export function AgentAttachmentChips({
  conversationId,
  attachments = [],
  remoteFiles = [],
}: {
  conversationId?: string
  attachments?: AgentAttachment[]
  /** The names of files that are only on the computer they were attached on: there is nothing to open here. */
  remoteFiles?: string[]
}) {
  const { t } = useTranslation('agent')
  const [selected, setSelected] = useState<AgentAttachment | null>(null)
  if (!conversationId || attachments.length + remoteFiles.length === 0) return null
  return (
    <>
      <div className="mt-2 flex flex-wrap gap-1.5 border-t border-border/40 pt-2">
        {attachments.map((attachment) => {
          const image = isImageAttachment(attachment)
          const Icon = image ? ImageIcon : FileText
          return (
            <button
              key={attachment.id}
              type="button"
              onClick={() => setSelected(attachment)}
              title={attachment.filename}
              aria-label={image ? t('attachment.openPreview', { name: attachment.filename }) : t('attachment.openDownload', { name: attachment.filename })}
              className="inline-flex max-w-[12rem] items-center gap-1.5 rounded-lg border border-border/60 bg-background/45 px-2 py-1 text-left text-xs text-muted-foreground transition-colors hover:border-accent-primary/45 hover:bg-accent-primary/10 hover:text-foreground"
              data-agent-interactive
            >
              <Icon className="h-3.5 w-3.5 shrink-0 text-accent-primary" />
              <span className="min-w-0 flex-1 truncate">{attachment.filename}</span>
              {attachment.size > 0 && <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(attachment.size)}</span>}
            </button>
          )
        })}
        {remoteFiles.map((name, index) => {
          const label = t('attachment.elsewhere', { name })
          return (
            <span key={`${index}:${name}`} title={label} data-testid="remote-file" className="inline-flex max-w-[12rem] items-center gap-1.5 rounded-lg border border-dashed border-border/60 px-2 py-1 text-xs text-muted-foreground">
              <Laptop className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate" aria-hidden>{name}</span>
              <span className="sr-only">{label}</span>
            </span>
          )
        })}
      </div>
      <AgentAttachmentDialog conversationId={conversationId} attachment={selected} onClose={() => setSelected(null)} />
    </>
  )
}

function contextIcon(kind: string): LucideIcon {
  if (kind === 'project' || kind === 'alias') return BriefcaseBusiness
  if (kind === 'spec') return FileText
  if (kind === 'trace') return Hash
  if (kind === 'conversation') return Bot
  if (kind === 'file') return Paperclip
  if (kind === 'pr') return GitPullRequest
  if (kind === 'action') return Sparkles
  return AtSign
}

function contextTone(kind: string): string {
  if (kind === 'action') return 'border-accent-highlight/30 bg-accent-highlight/10 text-accent-highlight'
  if (kind === 'trace') return 'border-accent-info/30 bg-accent-info/10 text-accent-info'
  if (kind === 'spec') return 'border-accent-highlight/30 bg-accent-highlight/10 text-accent-highlight'
  if (kind === 'project' || kind === 'alias') return 'border-accent-primary/30 bg-accent-primary/10 text-accent-primary'
  return 'border-border/60 bg-surface/70 text-foreground'
}

function AgentContextInlineChip({ refItem }: { refItem: AgentContextReference }) {
  const Icon = contextIcon(refItem.kind)
  const title = [refItem.label, refItem.scope?.projectName, refItem.status].filter(Boolean).join(' · ')
  return (
    <span
      title={title || refItem.token}
      className={cn(
        'mx-0.5 inline-flex max-w-[16rem] translate-y-[2px] items-center gap-1 rounded-full border px-2 py-0.5 text-caption font-medium leading-4 shadow-sm shadow-black/5',
        contextTone(refItem.kind),
      )}
      data-agent-context-token={refItem.kind}
    >
      <Icon className="h-3 w-3 shrink-0" />
      <span className="truncate">{refItem.label || refItem.token}</span>
    </span>
  )
}

export function AgentContextInlineTokens({
  content,
  contextRefs,
}: {
  content: string
  contextRefs?: AgentContextReference[]
}) {
  if (!contextRefs || contextRefs.length === 0) return <>{content}</>
  const nodes: React.ReactNode[] = []
  let cursor = 0
  let matched = 0
  const matchedIndexes = new Set<number>()
  const ordered = contextRefs
    .map((ref, originalIndex) => ({ ref, originalIndex, index: ref.token ? content.indexOf(ref.token) : -1 }))
    .filter((entry) => entry.index >= 0)
    .sort((a, b) => a.index - b.index || a.originalIndex - b.originalIndex)
  for (const entry of ordered) {
    const index = content.indexOf(entry.ref.token, cursor)
    if (index < cursor || index === -1) continue
    if (index > cursor) nodes.push(content.slice(cursor, index))
    nodes.push(<AgentContextInlineChip key={`${entry.ref.kind}:${entry.ref.id}:${index}:${entry.originalIndex}`} refItem={entry.ref} />)
    cursor = index + entry.ref.token.length
    matchedIndexes.add(entry.originalIndex)
    matched++
  }
  if (cursor < content.length) nodes.push(content.slice(cursor))
  const unmatched = contextRefs.filter((_, index) => !matchedIndexes.has(index))
  if (unmatched.length === 0) return <>{matched ? nodes : content}</>
  return (
    <>
      {unmatched.map((ref, index) => (
        <AgentContextInlineChip key={`unmatched:${ref.kind}:${ref.id}:${index}`} refItem={ref} />
      ))}
      {content.trim() && <span className="mx-0.5" />}
      {matched ? nodes : content}
    </>
  )
}

/** Streaming placeholder while an extension card block is still arriving. */
function AgentExtensionPending() {
  const { t } = useTranslation('agent')
  return (
    <div data-testid="agent-extension-card-pending" className="my-1 inline-flex items-center gap-1.5 rounded-full border border-border/50 bg-surface/60 px-2.5 py-1 text-label text-foreground">
      <LiveDot tone="info" size="xs" aria-hidden />
      {t('cardPending')}
    </div>
  )
}

interface Props {
  /** The person wrote it from an external MCP client: the bubble says so. */
  viaMcp?: boolean
  /** The other computer it was written on. */
  sentFrom?: string
  /** `system` rows are app-authored records: the conversation view renders their
   *  cards itself, and one that reaches here renders through the assistant path. */
  role: 'user' | 'assistant' | 'system'
  content: string
  /** ISO creation time — rendered as a subtle per-bubble timestamp. */
  createdAt?: string
  /** More of its text is still coming out: `content` is what is seen of it so far. */
  streaming?: boolean
  /** The time and the actions go under it. One turn says several things: only
   *  the last of them has it, and the others show their copy on hover or focus. */
  hasFooter?: boolean
  /** True only for the newest message while no turn is streaming — gates chips. */
  isLast?: boolean
  /** True for the newest message in the thread, streaming or not. Unlike
   *  `isLast` this survives an in-flight turn, so a card of the message can
   *  stay in place (disabled) instead of silently going static. */
  isLatest?: boolean
  /** A turn is in flight anywhere in the conversation: disables a card's
   *  actions so a click can't queue a duplicate concurrent reply. */
  isStreaming?: boolean
  /** Sends the clicked option label as the user's reply (the same send() the
   *  composer's submit() calls). `messageId`: the message that asks. */
  onPickOption?: (option: string, messageId: string) => void
  /** Project scope for Spec ref chips: the mission's pinned project.
   *  null/undefined (Home / app-global conversations) ⇒ refs stay plain text. */
  refsProjectId?: string | null
  /** Opens a clicked ref chip (a Spec: its document). */
  onOpenRef?: (ref: AgentRefTarget) => void
  /** Structured refs selected in the composer. User messages render them as chips. */
  contextRefs?: AgentContextReference[]
  /** Attachments persisted with a user message. */
  attachments?: AgentAttachment[]
  /** The names of the files it had on another computer. */
  remoteFiles?: string[]
  /** Another computer has the mission: its cards are read here and decided there. */
  elsewhere?: boolean
  deliveryStatus?: 'delivered' | 'interrupted' | 'cancelled'
  deliveryReceipt?: 'sent' | 'received' | 'read'
  /** Conversation id needed to fetch the attachment blob for preview/download. */
  conversationId?: string
  /** Local (OpenAI-compatible) engines only: re-tag ```json protocol blocks. CLI providers stay strict. */
  tolerantFences?: boolean
  /** The message row id: needed to persist the decision taken on one of its cards. */
  messageId?: string
  /** Persisted card decisions on this row, one per card. */
  intents?: readonly AgentMessageIntent[] | null
}

type MarkdownPlugins = ComponentProps<typeof ReactMarkdown>['remarkPlugins']
type MarkdownComponents = ComponentProps<typeof ReactMarkdown>['components']
const STEADY: MarkdownPlugins = [rehypeSteadyText]

/** A chunk of a message: parsed once, unless it is the one that is being written. */
const MarkdownChunk = memo(function MarkdownChunk({ text, isSteady, remarkPlugins, components }: { text: string; isSteady: boolean; remarkPlugins: MarkdownPlugins; components: MarkdownComponents }) {
  return <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={isSteady ? STEADY : undefined} components={components}>{text}</ReactMarkdown>
})

/**
 * The message body. One that is seen while it is written is painted in chunks,
 * of which only the last is parsed again in each frame, and stays as it was
 * painted when it is over: nothing in it moves, and what the person selected
 * stays selected. The others are painted whole.
 */
function MessageMarkdown({ body, isGrowing, remarkPlugins, components }: { body: string; isGrowing: boolean; remarkPlugins: MarkdownPlugins; components: MarkdownComponents }) {
  const [wasGrowing] = useState(isGrowing)
  const isInChunks = isGrowing || (wasGrowing && !isReadWhole(body))
  const { stable, tail } = useMemo(() => (isInChunks ? splitStreamedMarkdown(body) : { stable: [], tail: body }), [body, isInChunks])
  return [...stable, isGrowing ? paintable(tail) : tail].map((text, index) => (
    <MarkdownChunk key={index} text={text} isSteady={wasGrowing} remarkPlugins={remarkPlugins} components={components} />
  ))
}

/** A single agent chat message: markdown-rendered, with a subtle per-bubble copy. */
/**
 * Settled rows far from the end ignore "a turn is in flight" on purpose (a turn
 * starting would re-parse the whole transcript). Their INTERACTIVE cards still
 * must not be clickable mid-turn, so each reads the conversation's streaming
 * flag itself through a boolean selector: only rows that hold such a card
 * re-render when a turn starts or ends.
 */
function useConversationBusy(conversationId: string | null, rowStreaming: boolean): boolean {
  const live = useIsConversationStreaming(conversationId)
  return rowStreaming || live
}
/** The cards that replace a fenced protocol block of an assistant message, by fence tag. */
const MISSION_FENCE_CARDS: Readonly<Record<string, ComponentType<MissionFenceCardProps>>> = Object.freeze({ [WORKSPACE_PLAN_TAG]: AgentWorkspacePlanCard })
const FENCE_CARD_TAGS: readonly string[] = Object.freeze(Object.keys(MISSION_FENCE_CARDS).sort())

function LiveBusyFenceCard({ Card, ...props }: { Card: ComponentType<MissionFenceCardProps> } & MissionFenceCardProps) {
  const busy = useConversationBusy(props.conversationId, props.isStreaming)
  return <Card {...props} isStreaming={busy} />
}

export function AgentMessage({ role, content, createdAt, streaming, isLast, isLatest, isStreaming, onPickOption, refsProjectId, onOpenRef, contextRefs, attachments, conversationId, deliveryStatus, deliveryReceipt, tolerantFences = false, messageId, intents = null, viaMcp = false, sentFrom, remoteFiles, elsewhere = false, hasFooter = true }: Props) {
  const { t } = useTranslation('agent')
  const isUser = role === 'user'
  const { openWebView, canOpenWebView } = useWebViewModal()

  const refsEnabled = !isUser && !!refsProjectId && !!onOpenRef
  const remarkPlugins = useMemo(
    () => (refsEnabled ? [remarkGfm, remarkAgentRefs] : [remarkGfm]),
    [refsEnabled],
  )

  // http(s) links open in the app's embedded browser (same pattern as spec
  // descriptions) instead of navigating the whole webview away. When the
  // embedded browser can't open (no project / feature off), keep target=_blank.
  const markdownComponents = useMemo(() => ({
    ...MISSION_MARKDOWN_PARTS,
    pre: AgentCodeBlock,
    a: ({ href, children }: { href?: string; children?: React.ReactNode }) => {
      // `#agentref:` fragments are emitted by remarkAgentRefs — render them as
      // clickable Spec / pull request chips instead of anchors.
      const refTarget = parseAgentRefHref(href)
      if (refTarget && onOpenRef) {
        return (
          <AgentRefChip refTarget={refTarget} onOpen={onOpenRef}>
            {children}
          </AgentRefChip>
        )
      }
      // Its address is still coming: its words are read already, and this same element becomes the link.
      if (!href) return <a>{children}</a>
      return (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          data-agent-interactive
          onClick={(e) => {
            if (canOpenWebView && /^https?:\/\//i.test(href)) {
              e.preventDefault()
              e.stopPropagation()
              openWebView(href)
            }
          }}
        >
          {children}
        </a>
      )
    },
  }), [openWebView, canOpenWebView, onOpenRef])

  if (isUser) {
    return (
      <article aria-label={t('message.you')} className="group flex flex-col items-end gap-0.5">
        <div className="flex max-w-[85%] items-start justify-end gap-1">
          <CopyButton text={content} timestampIso={createdAt} />
          <div className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] rounded-2xl rounded-br-sm border border-border/50 bg-foreground/[0.06] px-3.5 py-2 text-sm text-foreground">
            <AgentContextInlineTokens content={content} contextRefs={contextRefs} />
            <AgentAttachmentChips conversationId={conversationId} attachments={attachments} remoteFiles={remoteFiles} />
            {(deliveryStatus || deliveryReceipt) && <div className="mt-1 flex justify-end"><AgentDeliveryReceipt receipt={deliveryReceipt} status={deliveryStatus} /></div>}
          </div>
        </div>
        {(createdAt || viaMcp || sentFrom) && (
          <div className="flex items-center gap-1.5 pr-1.5">
            {viaMcp && <span className="text-caption text-muted-foreground" data-testid="agent-message-via-mcp">{t('mcp.viaMcp')}</span>}
            {sentFrom && <MessageSentFrom computerId={sentFrom} />}
            {createdAt && <MessageTime iso={createdAt} />}
          </div>
        )}
      </article>
    )
  }

  // Assistant messages are always markdown-rendered, also while they are being
  // written. The copy button appears once all of the text is there.
  //
  // A valid trailing ```options block (the agent asking the user to choose) is
  // ALWAYS stripped from the rendered markdown; the chips themselves render only
  // on the last settled message — older questions keep just their prose.
  //
  // A fenced block of a card missions renders (a workspace plan) is stripped
  // too and its card renders below the prose; while it is still streaming in,
  // the raw JSON tail is cut and a small "preparing" chip shows instead.
  const { body, options, cardBlocks, cardPending } = useMemo(() => {
    // Small/local models emit protocol JSON under ```json: re-tag first.
    const promoted = tolerantFences ? promoteAgentProtocolFences(content) : content
    const withoutOptions = extractAgentOptions(promoted, streaming)
    const withoutCards = extractExtensionFences(withoutOptions.body, FENCE_CARD_TAGS, streaming)
    return {
      body: withoutCards.body,
      options: withoutOptions.options,
      cardBlocks: withoutCards.blocks,
      cardPending: withoutCards.pending.length > 0,
    }
  }, [content, streaming, tolerantFences])
  const showChips = !!options && !!isLast && !streaming && !!onPickOption
  return (
    <article aria-label={t('message.agent')} aria-busy={streaming || undefined} className="group relative flex flex-col gap-1">
      {/* As wide as the text and, beside it, the copy of a message that has no footer. */}
      <div className="relative max-w-[calc(72ch+2rem)] text-body">
        <div className={cn('max-w-full', MD)}>
          <CommandMessageContext.Provider value={streaming ? null : messageId ?? ''}>
            <MessageMarkdown body={body} isGrowing={!!streaming} remarkPlugins={remarkPlugins} components={markdownComponents} />
          </CommandMessageContext.Provider>
        </div>
        {!streaming && !hasFooter && body.trim() && <CopyButton text={body} timestampIso={createdAt} className="absolute right-0 top-0 h-5 w-5 border border-border/60 bg-card hover:bg-surface" />}
      </div>
      <AgentReplyAttachments conversationId={conversationId} attachments={attachments} remoteFiles={remoteFiles} />
      {!streaming && cardBlocks.map((block) => {
        const Card = MISSION_FENCE_CARDS[block.tag]
        return Card ? (
          <LiveBusyFenceCard
            Card={Card}
            key={`${messageId ?? 'live'}:${block.tag}:${block.index}`}
            tag={block.tag}
            payload={block.payload}
            index={block.index}
            messageId={messageId ?? null}
            conversationId={conversationId ?? null}
            projectId={refsProjectId ?? null}
            intents={intents}
            isLatest={!!isLatest}
            isStreaming={!!isStreaming}
            elsewhere={elsewhere}
          />
        ) : null
      })}
      {cardPending && <AgentExtensionPending />}
      {showChips && (
        <div role="group" aria-label={t('options.groupLabel')} className="flex flex-wrap gap-1.5 pt-1" data-testid="agent-option-chips">
          {options.map((option, i) => (
            <button
              key={`${i}-${option}`}
              type="button"
              onClick={() => onPickOption?.(option, messageId ?? '')}
              title={i < 9 ? keyboardLabel(`⌥${i + 1}`) : undefined}
              aria-keyshortcuts={i < 9 ? `Alt+${i + 1}` : undefined}
              className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-surface/70 px-3 py-1 text-xs text-foreground transition-colors hover:border-accent-primary/45 hover:bg-accent-primary/15 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50"
              data-agent-interactive
            >
              {i < 9 && <span aria-hidden className="text-xs tabular-nums text-muted-foreground">{i + 1}</span>}
              {option}
            </button>
          ))}
        </div>
      )}
      {!streaming && hasFooter && (body.trim() || createdAt) && (
        <div className="flex h-6 items-center gap-2">
          {createdAt && <MessageTime iso={createdAt} />}
          {body.trim() && <CopyButton text={body} timestampIso={createdAt} />}
        </div>
      )}
    </article>
  )
}
