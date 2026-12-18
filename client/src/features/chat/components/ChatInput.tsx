import { useRef, useState, type KeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../components/ui/tooltip'
import { cn } from '../../../lib/utils'
import {
  providerSupportsCustomModelAliases,
  type ProviderId,
} from '../../providers/lib/provider-capabilities'
import { CustomModelAliasInput } from '../../providers/components/CustomModelAliasInput'

const CLAUDE_MODEL_OPTIONS = [
  { value: 'opus', label: 'Claude Opus 5.5' },
  { value: 'sonnet', label: 'Claude Sonnet 5.5' },
  { value: 'fable', label: 'Claude Fable 5.2' },
  { value: 'haiku', label: 'Claude Haiku 5.5' },
]

const CODEX_MODEL_OPTIONS = [
  { value: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
  { value: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
  { value: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' },
  { value: 'gpt-6-sol', label: 'GPT-6 Sol' },
  { value: 'gpt-6-luna', label: 'GPT-6 Luna' },
  { value: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' },
  { value: 'gpt-5.6-terra', label: 'GPT-5.6 Terra' },
  { value: 'gpt-5.6-luna', label: 'GPT-5.6 Luna' },
  { value: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' },
  { value: 'gpt-6-astra', label: 'GPT-6 Astra' },
  { value: 'gpt-6.2-astra', label: 'GPT-6.2 Astra' },
]

const GEMINI_MODEL_OPTIONS = [
  { value: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' },
  { value: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (preview)' },
  { value: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite' },
  { value: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite' },
]

const KIMI_MODEL_OPTIONS = [
  { value: 'k3', label: 'Kimi K3' },
  { value: 'kimi-for-coding', label: 'Kimi for Coding' },
  { value: 'kimi-for-coding-highspeed', label: 'Kimi for Coding Highspeed' },
]

// Per-provider model options; unknown providers intentionally have no catalog.
const MODEL_OPTIONS_BY_PROVIDER: Record<string, { value: string; label: string }[]> = {
  claude: CLAUDE_MODEL_OPTIONS,
  codex: CODEX_MODEL_OPTIONS,
  gemini: GEMINI_MODEL_OPTIONS,
  kimi: KIMI_MODEL_OPTIONS,
}

interface ChatInputProps {
  conversationId: string
  model: string
  hasMessages: boolean
  isStreaming: boolean
  provider?: ProviderId
  onSend: (conversationId: string, text: string) => void
  onAbort: (conversationId: string) => void
  onModelChange: (model: string) => void
}

export function ChatInput({
  conversationId,
  model,
  hasMessages,
  isStreaming,
  provider = 'claude',
  onSend,
  onAbort,
  onModelChange,
}: ChatInputProps) {
  const { t } = useTranslation('chat')
  const MODEL_OPTIONS = MODEL_OPTIONS_BY_PROVIDER[provider] ?? []
  const customModelAliases = providerSupportsCustomModelAliases(provider)
  const [text, setText] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  function handleSend() {
    const trimmed = text.trim()
    if (!trimmed || isStreaming) return
    onSend(conversationId, trimmed)
    setText('')
    // Reset textarea height
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
    }
  }

  function handleInput() {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    // Clamp to ~4 lines (line-height ~20px)
    el.style.height = `${Math.min(el.scrollHeight, 80)}px`
  }

  return (
    <div className="border-t border-border/30 p-2">
      {/* Model selector */}
      <div className="mb-1.5 flex items-center justify-between">
        <Tooltip>
          <TooltipTrigger asChild>
            <span className={hasMessages ? 'cursor-not-allowed' : undefined}>
              {customModelAliases ? (
                <CustomModelAliasInput
                  value={model}
                  options={MODEL_OPTIONS}
                  disabled={hasMessages}
                  ariaLabel="Model"
                  testId="chat-model-alias-input"
                  className="w-52 border-border/20 px-1.5 py-0.5 text-caption text-muted-foreground"
                  onCommit={onModelChange}
                />
              ) : (
                <Select value={model} disabled={hasMessages} onValueChange={onModelChange}>
                  <SelectTrigger
                    size="sm"
                    className={cn(
                      'border-border/20 bg-transparent text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      hasMessages && 'opacity-50 pointer-events-none'
                    )}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MODEL_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </span>
          </TooltipTrigger>
          {hasMessages && (
            <TooltipContent side="top">
              {t('input.modelLocked')}
            </TooltipContent>
          )}
        </Tooltip>
        {isStreaming && (
          <Button
            size="sm"
            variant="ghost"
            className="h-5 px-1.5 text-caption text-destructive hover:text-destructive"
            onClick={() => onAbort(conversationId)}
          >
            {t('input.stop')}
          </Button>
        )}
      </div>

      {/* Text input row */}
      <div className="flex items-end gap-1.5">
        <textarea
          ref={textareaRef}
          rows={1}
          value={text}
          disabled={isStreaming}
          placeholder={t('input.placeholder')}
          className={cn(
            'flex-1 resize-none rounded-md border border-border/30 bg-background/60',
            'px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground',
            'focus:outline-none focus:ring-1 focus:ring-accent-primary/50',
            'disabled:opacity-50',
            'max-h-[80px] overflow-y-auto'
          )}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          onInput={handleInput}
        />
        <Button
          size="sm"
          variant="default"
          disabled={!text.trim() || isStreaming}
          className="h-7 shrink-0 px-2.5 text-xs"
          onClick={handleSend}
        >
          {t('input.send')}
        </Button>
      </div>
    </div>
  )
}
