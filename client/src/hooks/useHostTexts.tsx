import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { invoke } from '@tauri-apps/api/core'
import type { TFunction } from 'i18next'
import { useLanguageOptional } from '../features/settings/context/LanguageContext'

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

/** What the host's dialog says when the local server stays stopped. Between braces, what only the host knows (`StoppedTexts` in `src-tauri/src/sidecar_supervisor.rs`). */
export function serverStoppedTexts(t: TFunction<'diagnostics'>) {
  const retry = t('report.retry')
  return {
    title: t('stoppedDialog.title'),
    message: t('stoppedDialog.message', { exit: '{exit}', logs: '{logs}', retry, report: [t('settings:desktop.title'), t('settings:desktop.nav.about'), t('report.title')].join(' ▸ ') }),
    retry,
    close: t('common:actions.close'),
    failed: t('stoppedDialog.failed', { error: '{error}', logs: '{logs}' }),
    exitCode: t('banner.exitCode', { code: '{code}' }),
    signal: t('banner.signal', { signal: '{signal}' }),
    unknownCause: t('banner.unknownCause'),
  }
}

/** What quitting asks with work running (`QuitWords` in `src-tauri/src/quit.rs`). How much is running is known only when somebody quits: the host puts it where `{{count}}` and `{{what}}` say. */
export function quitTexts(t: TFunction<'diagnostics'>) {
  const blank = (key: 'quit.desc' | 'update.work.missions' | 'update.work.runs', count?: number): string => String(t(`commands:${key}`, { count, skipInterpolation: true }))
  return {
    title: t('commands:update.title.busy'),
    stops: blank('quit.desc'),
    missions: [blank('update.work.missions', 1), blank('update.work.missions', 2)],
    runs: [blank('update.work.runs', 1), blank('update.work.runs', 2)],
    goOn: t('commands:quit.goOn'),
    cancel: t('commands:update.actions.cancelWait'),
    exit: t('mcp:tray.exit'),
  }
}

/**
 * Give the Rust host what it says by itself (the tray menu, what quitting asks, and the dialog of a
 * local server that stays stopped) whenever the app mounts and whenever the UI
 * language changes. The host starts with English defaults, so both work before
 * the client is ready. It keeps the language too, for what it says before there
 * is any window the next time (`src-tauri/src/host_words.rs`).
 *
 * No-op outside the Tauri runtime (browser / jsdom tests) and swallows invoke
 * failures so a missing/older command never breaks the app.
 */
export function useHostTexts(): void {
  const { t, i18n } = useTranslation('diagnostics')
  // Re-fire on explicit language switches. `useTranslation` already re-renders on
  // `i18n.changeLanguage`, but reading the context id makes the dependency
  // explicit and keeps the effect in sync with the persisted language.
  const lang = useLanguageOptional()?.languageId

  useEffect(() => {
    if (!isTauriRuntime()) return
    const give = (command: string, args: Record<string, unknown>) => void invoke(command, args).catch(() => {
      /* command not registered (older host) or transient failure — ignore */
    })
    // The tray menu has Open and Exit only; what quitting asks goes with them.
    give('set_tray_labels', { open: t('mcp:tray.open'), exit: t('mcp:tray.exit'), quit: quitTexts(t) })
    give('set_server_stopped_texts', { texts: serverStoppedTexts(t) })
    give('set_host_language', { language: i18n.language })
  }, [t, i18n, lang])
}
