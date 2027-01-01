// What the page can ask for. The page has them once and hands them to its rows.
import type { GroupView, ItemView, Lack, SpecView } from './view'

export interface Acts {
  /** It is of another computer: what has to be done sitting at it (its terminal, its settings, its agents) has no button here. */
  isThere: boolean
  openMission: (id: string) => void
  openSpec: (item: ItemView, spec: SpecView) => void
  /** What the person can put right, from its own row. */
  fix: (item: ItemView, lack: Lack, group: GroupView) => void
  /** Whether what they lack is there now. It ends when they have been looked at. */
  look: (items: ItemView[]) => Promise<void>
  /** One on its rail, and with it every one that waits for the same. False: there was nothing to try, or it could not be asked. */
  retry: (item: ItemView, spec: SpecView) => Promise<boolean>
  resume: (item: ItemView, spec: SpecView) => void
  relaunch: (item: ItemView, spec: SpecView) => void
  launchNow: (items: ItemView[], group: GroupView) => void
  /** What was left halfway goes on, now. */
  goOnNow: (item: ItemView) => void
  /** Two in a row stopped for the same: the next one starts all the same. */
  goOn: (group: GroupView) => void
  /** `projectId`: whose terminal it is written in, when no project is open. */
  signIn: (projectId: string, agent: string | undefined, command: string) => void
  move: (items: ItemView[], group: GroupView) => void
  /** One that stopped, or that a night left: the dialog of a new one, with it chosen. */
  again: (item: ItemView) => void
  /** With what there is for tonight or, without anything, at the hour of their own list: one press. */
  tonight: (items: ItemView[], group: GroupView) => void
  reorder: (group: GroupView, item: ItemView, by: number) => void
  remove: (item: ItemView) => void
  removeAll: (group: GroupView) => void
  change: (group: GroupView) => void
  add: (group: GroupView) => void
  raise: (group: GroupView) => void
  keepAwake: () => void
}
/** The button of each thing that is missing. What has none is looked at again. */
export const FIX = { signin: 'act.signin', cloud: 'act.signin', agent: 'act.agent', commands: 'act.commands', repository: 'act.project', no_repository: 'act.project', base_branch: 'act.project', no_access: 'act.recheck', push: 'act.recheck', disk: 'act.recheck', own_limit: 'act.moreMargin', question: 'act.answer' } as const
/** Where in the settings of its project it is put right, when it is there: the section, and the block in it. */
export const SETTINGS = { repository: ['general', 'repositories'], no_repository: ['general', 'repositories'], base_branch: ['branch', undefined] } as const
