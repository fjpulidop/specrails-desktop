// ─── Mission opening card (Add project ▸ Talk it through in a mission) ────────
// The app writes the agent's first message of a workspace mission (an
// invitation, plain text for the agent and MCP clients). Here it is drawn as a
// welcome card in the person's language: while the mission waits for their
// idea it feels alive (the agent halo orbits it and a "listening" dot
// breathes); once they reply it settles into a calm card. Motion follows
// Settings ▸ Effects and prefers-reduced-motion.

import { motion } from 'motion/react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, FolderGit2, Rocket, Search, Sparkles } from 'lucide-react'
import { useReducedMotion } from '../../../hooks/useReducedMotion'
import { cn } from '../../../lib/utils'
import { BuilderHalo } from '../../builder/components/project-builder/BuilderHalo'
import { useEffectsPrefs } from '../../settings/lib/effects-prefs'

interface MissionOpeningCardProps {
  /** The mission still waits for the person's first reply. */
  waiting: boolean
}

const STEPS = [
  { key: 'find', icon: Search },
  { key: 'repositories', icon: FolderGit2 },
  { key: 'project', icon: Rocket },
] as const

export function MissionOpeningCard({ waiting }: MissionOpeningCardProps) {
  const { t } = useTranslation('agent')
  const reduced = useReducedMotion()
  const { agentThinkingHalo } = useEffectsPrefs()
  const enter = (delay: number) => (reduced ? {} : { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.35, ease: 'easeOut' as const, delay } })

  return (
    <motion.section
      aria-labelledby="mission-opening-title"
      data-testid="mission-opening-card"
      data-waiting={waiting ? 'true' : undefined}
      {...(reduced ? {} : { initial: { opacity: 0, scale: 0.985 }, animate: { opacity: 1, scale: 1 }, transition: { duration: 0.4, ease: 'easeOut' as const } })}
      className="relative my-2 rounded-panel"
    >
      {agentThinkingHalo && <BuilderHalo active={waiting} radius="var(--radius-panel)" inset={-1} fadeInMs={600} fadeOutMs={900} />}
      <div
        className={cn(
          'relative overflow-hidden rounded-panel border bg-card/85 px-5 py-5 shadow-2 transition-colors duration-700',
          waiting ? 'border-accent-primary/30' : 'border-border/60',
        )}
      >
        {/* A soft wash of the agent's colours behind the greeting. */}
        <div
          aria-hidden
          className="accent-glow pointer-events-none absolute -top-24 left-1/2 h-48 w-[120%] -translate-x-1/2 rounded-[50%] opacity-60 blur-3xl"
          style={{ background: 'radial-gradient(closest-side, color-mix(in srgb, var(--color-accent-primary) 22%, transparent), color-mix(in srgb, var(--color-accent-highlight) 10%, transparent) 60%, transparent)' }}
        />
        <div className="relative space-y-4">
          <motion.div className="flex items-center gap-2.5" {...enter(0.05)}>
            <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent-primary/15 text-accent-primary ring-1 ring-accent-primary/30">
              <Sparkles className="h-4 w-4" aria-hidden />
            </span>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="mission-opening-status">
              <span className="relative flex h-2 w-2" aria-hidden>
                {waiting && !reduced && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent-success/60" />}
                <span className={cn('relative inline-flex h-2 w-2 rounded-full', waiting ? 'bg-accent-success' : 'bg-muted-foreground/50')} />
              </span>
              {waiting ? t('missionOpening.listening') : t('missionOpening.started')}
            </span>
          </motion.div>

          <motion.div className="space-y-1.5" {...enter(0.12)}>
            <h2 id="mission-opening-title" className="text-headline text-foreground">{t('missionOpening.title')}</h2>
            <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">{t('missionOpening.lead')}</p>
          </motion.div>

          <ol className="grid gap-2 sm:grid-cols-3" aria-label={t('missionOpening.stepsLabel')}>
            {STEPS.map(({ key, icon: Icon }, index) => (
              <motion.li
                key={key}
                {...enter(0.2 + index * 0.07)}
                className="flex items-start gap-2 rounded-lg border border-border/50 bg-surface/40 px-3 py-2.5"
              >
                <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent-primary" aria-hidden />
                <span className="space-y-0.5">
                  <span className="block text-xs font-medium text-foreground">{t(`missionOpening.steps.${key}.title`)}</span>
                  <span className="block text-xs leading-snug text-muted-foreground">{t(`missionOpening.steps.${key}.hint`)}</span>
                </span>
              </motion.li>
            ))}
          </ol>

          <motion.p className="flex items-center gap-1.5 text-xs text-muted-foreground" {...enter(0.45)}>
            <Sparkles className="h-3 w-3 shrink-0 text-accent-highlight" aria-hidden />
            {t('missionOpening.newProject')}
          </motion.p>

          {waiting && (
            <motion.p className="flex items-center gap-1.5 text-xs font-medium text-accent-primary" data-testid="mission-opening-prompt" {...enter(0.55)}>
              <ArrowDown className={cn('h-3.5 w-3.5 shrink-0', !reduced && 'animate-bounce')} aria-hidden />
              {t('missionOpening.prompt')}
            </motion.p>
          )}
        </div>
      </div>
    </motion.section>
  )
}

/** The app-written invitation that opens a workspace mission (marked by the server with a `mission-opening` ref). */
export function isMissionOpening(message: { role: string; context_refs?: ReadonlyArray<{ kind: string }> | null }): boolean {
  return message.role === 'assistant' && (message.context_refs ?? []).some((ref) => ref.kind === 'mission-opening')
}
