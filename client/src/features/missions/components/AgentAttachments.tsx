/**
 * The files of a message: what the person attached, what an agent made with its reply and the pictures that its text
 * shows. A picture has its place from the start, whether it has come or not, and pressing it shows it whole.
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Download, File, FileText, Image as ImageIcon, ImageOff, Laptop, Loader2 } from 'lucide-react'
import { MediaLightbox } from '../../../components/AttachmentPreviewLightbox'
import { Button } from '../../../components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { cn } from '../../../lib/utils'
import { useAttachmentPicture, usePictureElsewhere } from '../hooks/useAttachmentPicture'
import { fetchAgentAttachmentBlob, type AgentAttachment, type PictureElsewhere } from '../lib/agent-api'
import { formatBytes, isImageAttachment } from '../lib/attachment-display'
import { fileNameOf } from '../lib/written-pictures'

const FRAME = 'relative max-w-full overflow-hidden border border-border/60 bg-foreground/[0.04]'
const PRESSABLE = 'cursor-zoom-in transition-colors hover:border-accent-primary/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/60'
/** Small, all of the same size: many fit in a row. */
const THUMB = { frame: 'block h-24 w-32 shrink-0 rounded-lg', picture: 'h-full w-full object-cover object-top', empty: 'h-full w-full' }
/** As tall before it comes as when it is there: nothing below it moves. A small one is not made bigger. */
const WHOLE = { frame: 'my-1 block h-60 w-fit rounded-xl', picture: 'h-full w-auto max-w-full object-scale-down', empty: 'aspect-video h-full max-w-full' }

/** What there is in the place of a picture that has not come, or that could not be read: its name. */
function NoPicture({ name, isComing, className }: { name: string; isComing: boolean; className: string }) {
  const Icon = isComing ? ImageIcon : ImageOff
  return (
    <span className={cn('flex flex-col items-center justify-center gap-1.5 px-2 text-center text-xs text-muted-foreground', className)}>
      <Icon className={cn('h-5 w-5 shrink-0', isComing && 'animate-pulse motion-reduce:animate-none')} aria-hidden />
      <span className="line-clamp-2 max-w-full [overflow-wrap:anywhere]">{name}</span>
    </span>
  )
}

/** A picture of the conversation. Inside a link it is the link that is pressed. */
function AttachmentPicture({ conversationId, image, name = image.filename, look, isInLink = false }: { conversationId: string; image: AgentAttachment; name?: string; look: typeof THUMB; isInLink?: boolean }) {
  const { t } = useTranslation('agent')
  const { src, error } = useAttachmentPicture(conversationId, image.id)
  const [isWhole, setIsWhole] = useState(false)
  const picture = src
    ? <img src={src} alt={name} decoding="async" className={cn('block', look.picture)} />
    : <NoPicture name={name} isComing={error === null} className={look.empty} />
  if (isInLink) return <span className={cn(FRAME, look.frame)} title={name}>{picture}</span>
  return (
    <>
      <button type="button" onClick={() => setIsWhole(true)} aria-label={t('attachment.openPreview', { name })} title={name} className={cn(FRAME, PRESSABLE, look.frame)} data-agent-interactive>
        {picture}
      </button>
      {isWhole && (
        <MediaLightbox
          open
          onClose={() => setIsWhole(false)}
          filename={image.filename}
          subtitle={formatBytes(image.size) || image.mimeType}
          src={src}
          mimeType={image.mimeType.startsWith('image/') ? image.mimeType : 'image/*'}
          error={error === null ? null : t('attachment.loadError', { error })}
        />
      )}
    </>
  )
}

/** What is said of one that did not come. The rest are only not here. */
const WHY: Record<string, string> = { computer_off: 'attachment.computerOff', older: 'attachment.olderComputer', offline: 'attachment.notBrought', too_many: 'attachment.notBrought' }
const PICTURE_NAME = /\.(?:png|jpe?g|gif|webp)$/i

/** The same picture larger, asked for when it is opened. The small one is seen until it comes. */
function WholePictureElsewhere({ conversationId, which, small, onClose }: { conversationId: string; which: PictureElsewhere; small: string; onClose: () => void }) {
  const { src } = usePictureElsewhere(conversationId, which, 'large')
  return <MediaLightbox open onClose={onClose} filename={fileNameOf(which.name)} src={src ?? small} mimeType="image/*" />
}

/** A picture that is on another computer of the person: small in its place, and whole when it is pressed. */
function PictureFromElsewhere({ conversationId, which, name = fileNameOf(which.name), look, isInLink = false, instead }: { conversationId: string; which: PictureElsewhere; name?: string; look: typeof THUMB; isInLink?: boolean; instead: ReactNode }) {
  const { t } = useTranslation('agent')
  const { src, error, retry } = usePictureElsewhere(conversationId, which, 'small')
  const [isWhole, setIsWhole] = useState(false)
  if (error !== null && !WHY[error]) return <>{instead}</>
  const label = error === null ? t('attachment.openPreview', { name }) : t(WHY[error]!, { name })
  const picture = src
    ? <img src={src} alt={name} decoding="async" className={cn('block', look.picture)} />
    : <NoPicture name={error === null ? name : label} isComing={error === null} className={look.empty} />
  if (isInLink) return <span className={cn(FRAME, look.frame)} title={label}>{picture}</span>
  return (
    <>
      <button type="button" onClick={() => { if (src) setIsWhole(true); else if (error !== null) retry() }} aria-label={label} title={error === null ? name : label} className={cn(FRAME, PRESSABLE, look.frame)} data-testid="picture-elsewhere" data-agent-interactive>
        {picture}
      </button>
      {isWhole && src && <WholePictureElsewhere conversationId={conversationId} which={which} small={src} onClose={() => setIsWhole(false)} />}
    </>
  )
}

/** The files of the message whose text is being drawn. A text that is of no message has none. `messageId`: it is written down, so another computer may be asked for them. */
export const MessageFilesContext = createContext<{ conversationId?: string; messageId?: string; attachments?: readonly AgentAttachment[] }>({})

/**
 * A picture that a text shows (`rehypePictures`): the one of its file, which its message has from the words that show it
 * on. One that the message does not have is not there, and it says its name.
 */
export function WrittenPicture({ alt = '', 'data-path': path = '', 'data-in-link': isInLink }: { alt?: string; 'data-path'?: string; 'data-in-link'?: boolean }) {
  const { t } = useTranslation('agent')
  const { conversationId, messageId, attachments } = useContext(MessageFilesContext)
  const file = fileNameOf(path)
  const image = attachments?.find(({ writtenAs }) => writtenAs === path)
  if (conversationId && image) return <AttachmentPicture conversationId={conversationId} image={image} name={alt || file} look={WHOLE} isInLink={isInLink} />
  const name = [...new Set([alt, file])].filter(Boolean).join(' · ')
  if (!name) return null
  const label = t('attachment.notHere', { name })
  const notHere = (
    <span title={label} data-testid="picture-not-here" className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-dashed border-border/60 px-2 py-0.5 align-middle text-xs text-muted-foreground">
      <ImageOff className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 truncate" aria-hidden>{name}</span>
      <span className="sr-only">{label}</span>
    </span>
  )
  if (!conversationId || !messageId || !path) return notHere
  return <PictureFromElsewhere conversationId={conversationId} which={{ message: messageId, name: path, nth: 0 }} name={alt || file} look={WHOLE} isInLink={isInLink} instead={notHere} />
}

/** A file that is not seen here: whether to download it. */
function AgentFileDialog({ conversationId, attachment, onClose }: { conversationId: string; attachment: AgentAttachment; onClose: () => void }) {
  const { t } = useTranslation('agent')
  const [objectUrl, setObjectUrl] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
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

/** What an agent made with its reply: its pictures are seen, and any other file is a chip. */
export function AgentReplyAttachments({ conversationId, messageId, attachments = [], remoteFiles }: { conversationId?: string; messageId?: string; attachments?: readonly AgentAttachment[]; remoteFiles?: string[] }) {
  if (!conversationId) return null
  // The ones that its text shows are in the text.
  const images = attachments.filter((one) => one.writtenAs === undefined && isImageAttachment(one))
  return (
    <>
      {images.length > 0 && (
        <div className="flex flex-wrap gap-2" data-testid="agent-reply-images">
          {images.map((image) => <AttachmentPicture key={image.id} conversationId={conversationId} image={image} look={WHOLE} />)}
        </div>
      )}
      <AgentAttachmentChips conversationId={conversationId} messageId={messageId} attachments={attachments.filter((one) => !isImageAttachment(one))} remoteFiles={remoteFiles} />
    </>
  )
}

function RemoteFile({ name }: { name: string }) {
  const { t } = useTranslation('agent')
  const label = t('attachment.elsewhere', { name })
  return (
    <span title={label} data-testid="remote-file" className="inline-flex max-w-[12rem] items-center gap-1.5 rounded-lg border border-dashed border-border/60 px-2 py-1 text-xs text-muted-foreground">
      <Laptop className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate" aria-hidden>{name}</span>
      <span className="sr-only">{label}</span>
    </span>
  )
}

export function AgentAttachmentChips({
  conversationId,
  messageId,
  attachments = [],
  remoteFiles = [],
}: {
  conversationId?: string
  messageId?: string
  attachments?: readonly AgentAttachment[]
  /** The names of files that are only on the computer they were attached on. Its pictures are asked for. */
  remoteFiles?: string[]
}) {
  const { t } = useTranslation('agent')
  const [selected, setSelected] = useState<AgentAttachment | null>(null)
  if (!conversationId || attachments.length + remoteFiles.length === 0) return null
  const images = attachments.filter(isImageAttachment)
  const files = attachments.filter((one) => !isImageAttachment(one))
  const isAsked = (name: string): boolean => messageId !== undefined && PICTURE_NAME.test(name)
  const others = remoteFiles.map((name, index) => ({ name, index, nth: remoteFiles.slice(0, index).filter((one) => one === name).length }))
  const pictures = others.filter(({ name }) => isAsked(name))
  const names = others.filter(({ name }) => !isAsked(name))
  return (
    <>
      {images.length + pictures.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5" data-testid="agent-attached-images">
          {images.map((image) => <AttachmentPicture key={image.id} conversationId={conversationId} image={image} look={THUMB} />)}
          {pictures.map(({ name, index, nth }) => <PictureFromElsewhere key={`${index}:${name}`} conversationId={conversationId} which={{ message: messageId!, name, nth }} look={THUMB} instead={<RemoteFile name={name} />} />)}
        </div>
      )}
      {files.length + names.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5 border-t border-border/40 pt-2">
          {files.map((attachment) => (
            <button
              key={attachment.id}
              type="button"
              onClick={() => setSelected(attachment)}
              title={attachment.filename}
              aria-label={t('attachment.openDownload', { name: attachment.filename })}
              className="inline-flex max-w-[12rem] items-center gap-1.5 rounded-lg border border-border/60 bg-background/45 px-2 py-1 text-left text-xs text-muted-foreground transition-colors hover:border-accent-primary/45 hover:bg-accent-primary/10 hover:text-foreground"
              data-agent-interactive
            >
              <FileText className="h-3.5 w-3.5 shrink-0 text-accent-primary" />
              <span className="min-w-0 flex-1 truncate">{attachment.filename}</span>
              {attachment.size > 0 && <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(attachment.size)}</span>}
            </button>
          ))}
          {names.map(({ name, index }) => <RemoteFile key={`${index}:${name}`} name={name} />)}
        </div>
      )}
      {selected && <AgentFileDialog conversationId={conversationId} attachment={selected} onClose={() => setSelected(null)} />}
    </>
  )
}
