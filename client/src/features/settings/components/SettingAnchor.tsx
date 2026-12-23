import { Fragment, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { useDesktopMessage } from '../../../hooks/useDesktopMessage'

/**
 * Marks a settings block as a ⌘K target (`data-setting-id`, see
 * `lib/settings-registry.ts`). It is a plain column that keeps the pane's
 * vertical rhythm (`gap-5`, as `space-y-5` does) for the cards inside it and takes no space when
 * the block renders nothing.
 */
export function SettingAnchor({ id, children, ...props }: Omit<ComponentProps<'div'>, 'id'> & { id: string }) {
  return (
    <div {...props} data-setting-id={id} className="flex flex-col gap-5 scroll-mt-4 [&:empty]:[display:none]">
      {children}
    </div>
  )
}

/**
 * The anchor of a pane that reads its settings when it mounts. When one it `shows` (the keys of the message) changes on
 * another computer of the person while it is open, the pane is mounted again, unless they have already used it: what they
 * are writing is never replaced. With a `projectId` they are that project's settings; without it, the app's.
 */
export function LiveSettingAnchor({ id, shows, projectId, children }: { id: string; shows: readonly string[]; projectId?: string | null; children: ReactNode }) {
  const [reading, setReading] = useState(0)
  const whose = projectId ?? ''
  /** Whose settings it was used for. */
  const usedFor = useRef<string | null>(null)
  useDesktopMessage(projectId === undefined ? 'desktop.settings_changed' : 'project.settings_changed', (message) => {
    if (message.projectId !== projectId || usedFor.current === whose || !Array.isArray(message.keys)) return
    // `terminal` also stands for `terminal.fontSize`: the app's come one by one.
    if (message.keys.some((key) => shows.includes(String(key).split('.')[0]!))) setReading((times) => times + 1)
  })
  const markUsed = (): void => { usedFor.current = whose }
  return <SettingAnchor id={id} onClickCapture={markUsed} onFocusCapture={markUsed}><Fragment key={reading}>{children}</Fragment></SettingAnchor>
}
