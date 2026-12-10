import { useTranslation } from 'react-i18next'

/**
 * Where the agent started writing while the person was away. A quiet hairline
 * that fades out to both sides, with the word in the middle: it stays in the
 * transcript (it marks a place, not a moment) until the person writes again.
 */
export function NewSinceAwayDivider() {
  const { t } = useTranslation('agent')
  return (
    <div role="separator" aria-label={t('newSinceAway.label')} data-testid="new-since-away" className="my-3 flex items-center gap-3 px-1">
      <span aria-hidden className="h-px flex-1 bg-gradient-to-r from-transparent to-foreground/35" />
      <span aria-hidden className="flex items-center gap-1.5 text-caption font-medium text-foreground">
        <span className="h-1.5 w-1.5 rounded-full bg-foreground/80" />
        {t('newSinceAway.short')}
      </span>
      <span aria-hidden className="h-px flex-1 bg-gradient-to-l from-transparent to-foreground/35" />
    </div>
  )
}
