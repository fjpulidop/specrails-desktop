import { useTranslation } from 'react-i18next'

/** The letters two computers must show alike: big, one by one, and read out one by one. */
export function Letters({ letters }: { letters: string }) {
  const { t } = useTranslation('cloudProfiles')
  return (
    <p className="py-1" data-testid="letters">
      <span aria-hidden className="font-mono text-headline uppercase tracking-[0.35em] text-foreground">{letters}</span>
      <span className="sr-only">{t('entry.letters', { letters: [...letters.toUpperCase()].filter((letter) => letter.trim()).join(' ') })}</span>
    </p>
  )
}
