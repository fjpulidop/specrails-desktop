import { Component, type ReactNode, type ErrorInfo } from 'react'
import { useTranslation, Trans } from 'react-i18next'
import { RefreshCw } from 'lucide-react'
import { Button } from './ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui/dialog'

interface Props {
  children: ReactNode
  projectName?: string
  /** Where the person is. Going somewhere else leaves the failure behind. */
  place?: string
  /** What fails opens over the app (Settings, the guides…): the message opens in its place, and opening it again tries again. */
  dialog?: { open: boolean; onClose: () => void }
}

interface State {
  hasError: boolean
  error: Error | null
}

// Function-component fallback so the error UI can use i18n hooks (and
// re-render on hot language switch) while the boundary stays a class.
function ErrorFallback({
  projectName,
  errorMessage,
  onRetry,
  inDialog,
}: {
  projectName?: string
  errorMessage: string | null
  onRetry: () => void
  inDialog: boolean
}) {
  const { t } = useTranslation('nav')
  const Title = inDialog ? DialogTitle : 'h2'
  const Description = inDialog ? DialogDescription : 'p'
  return (
    <div className="flex flex-col items-center justify-center h-full gap-4 p-8">
      <div className="text-center space-y-2">
        <Title className="text-title">{t('errorBoundary.title')}</Title>
        {projectName && (
          <p className="text-sm text-muted-foreground">
            <Trans
              ns="nav"
              i18nKey="errorBoundary.occurredIn"
              values={{ name: projectName }}
              components={{ strong: <span className="font-medium" /> }}
            />
          </p>
        )}
        <Description className="max-w-md text-sm text-muted-foreground">{t('errorBoundary.description')}</Description>
      </div>
      {errorMessage && (
        <details className="w-full max-w-md rounded-md border border-border bg-muted/20 px-3 py-2 text-xs">
          <summary className="cursor-pointer rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {t('errorBoundary.details')}
          </summary>
          <p className="mt-2 break-words font-mono text-muted-foreground">{errorMessage}</p>
        </details>
      )}
      <Button onClick={onRetry} className="gap-2">
        <RefreshCw className="w-3.5 h-3.5" aria-hidden />
        {t('common:actions.retry')}
      </Button>
    </div>
  )
}

/** Keeps a failure where it happens: the rest of the window goes on. */
export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack)
  }

  componentDidUpdate(previous: Props) {
    const { place, dialog } = this.props
    if (this.state.hasError && (previous.place !== place || (dialog?.open && !previous.dialog?.open))) this.handleRetry()
  }

  handleRetry = () => {
    this.setState({ hasError: false, error: null })
  }

  render() {
    if (!this.state.hasError) return this.props.children
    const { projectName, dialog } = this.props
    const fallback = <ErrorFallback projectName={projectName} errorMessage={this.state.error?.message ?? null} onRetry={this.handleRetry} inDialog={!!dialog} />
    if (!dialog) return fallback
    return (
      <Dialog open={dialog.open} onOpenChange={(open) => { if (!open) dialog.onClose() }}>
        <DialogContent size="form">{fallback}</DialogContent>
      </Dialog>
    )
  }
}
