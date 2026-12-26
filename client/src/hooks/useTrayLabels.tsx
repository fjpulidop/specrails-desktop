import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { invoke } from '@tauri-apps/api/core'
import { useLanguageOptional } from '../features/settings/context/LanguageContext'

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

/**
 * Push the words that the Rust host says by itself, the labels of the system tray
 * (Open / Exit) and what quitting asks with work running, whenever the app mounts
 * and whenever the UI language changes. The host has English defaults from launch
 * (so both work before the client is ready); this hook puts the active language.
 *
 * No-op outside the Tauri runtime (browser / jsdom tests) and swallows invoke
 * failures so a missing/older `set_tray_labels` command never breaks the app.
 */
export function useTrayLabels(): void {
  const { t } = useTranslation(['mcp', 'commands'])
  // Re-fire on explicit language switches. `useTranslation` already re-renders on
  // `i18n.changeLanguage`, but reading the context id makes the dependency
  // explicit and keeps the effect in sync with the persisted language.
  const lang = useLanguageOptional()?.languageId

  useEffect(() => {
    if (!isTauriRuntime()) return
    const exit = t('tray.exit')
    // How much is running is known only when somebody quits: the host puts it where `{{count}}` and `{{what}}` say.
    const blank = (key: string, count?: number): string => t(`commands:${key}`, { count, skipInterpolation: true })
    const both = (key: string): string[] => [blank(key, 1), blank(key, 2)]
    void invoke('set_tray_labels', {
      open: t('tray.open'),
      exit,
      quit: {
        title: t('commands:update.title.busy'),
        stops: blank('quit.desc'),
        missions: both('update.work.missions'),
        runs: both('update.work.runs'),
        goOn: t('commands:quit.goOn'),
        cancel: t('commands:update.actions.cancelWait'),
        exit,
      },
    }).catch(() => {
      /* command not registered (older host) or transient failure — ignore */
    })
  }, [t, lang])
}
