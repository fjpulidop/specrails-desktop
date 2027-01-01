// What the person asks of another of their computers, in their words, and whether it can be asked at all. Every text is in
// `cloudProfiles.json`, under `orders`.

import type { TFunction } from 'i18next'
import i18n from '../../../lib/i18n'
import { humanDetail } from '../../../lib/notify-error'
import { toDate } from '../../../lib/relative-time'
import { namedWords } from './cloud-words'
import type { CloudView, ComputerView, OrderKind, OrderView } from './types'

type T = TFunction<'cloudProfiles'>

export type WhyNotAsked = 'notCompared' | 'older' | 'notAccepting' | 'noProject' | 'noProjects'
/** Why that computer would not do it, as far as is known here; null: it can be asked. `cloudProjectId`: the project it is about. */
export function whyNotAsked({ compared, there }: Pick<ComputerView, 'compared' | 'there'>, cloudProjectId?: string): WhyNotAsked | null {
  return !compared ? 'notCompared' : !there ? 'older' : !there.accepts ? 'notAccepting' : cloudProjectId && !there.projects.includes(cloudProjectId) ? 'noProject' : null
}
/** A computer of the person that is not this one, with why it cannot be asked for something of a project, if it cannot. Null: there is no such computer (a phone is none), the project is in no profile, or the cloud carries no orders. */
export function askable({ computers, projects, orders }: Pick<CloudView, 'computers' | 'projects' | 'orders'>, computerId: string | undefined, projectId: string | null): { computer: ComputerView; why: WhyNotAsked | null } | null {
  const computer = computers.find(({ id, here, phone, state }) => id === computerId && !here && !phone && state === 'approved'), project = projects.find((one) => one.projectId === projectId)
  return orders.ready && computer && project ? { computer, why: whyNotAsked(computer, project.id) } : null
}

/** What is asked: "Stop Spec #7 “Export”". */
export function orderWords(t: T, { kind, item, title }: Pick<OrderView, 'kind' | 'item' | 'title'>): string {
  const [what, key] = (item ?? '').split('/')
  if (!kind || !key || !i18n.exists(`cloudProfiles:orders.kind.${kind}`)) return t('orders.something')
  // The phrases about a chain or a mission say what it is by themselves.
  const name = what === 'mission' ? '' : what === 'chain' && kind !== 'check' ? key : t(`item.${what as 'spec' | 'chain'}`, { key })
  return t(`orders.kind.${kind}`, { item: (title ? t('item.titled', { name, title }) : name).trim() }).trim()
}
/** What it waits for, or how it ended. */
export function orderStateWords(t: T, { state, code, direction, computer, expiresAt }: OrderView): string {
  const until = toDate(expiresAt)
  return t(`orders.state.${code === 'not_sent' ? 'notSent' : state === 'running' && direction === 'in' ? 'runningHere' : state}`, { computer: computer.name || t('mission.other'), time: until ? new Intl.DateTimeFormat(i18n.language, { timeStyle: 'short' }).format(until) : '' })
}
/** Why it was not done; empty when it was, or nobody said. What is not a word of ours is said by the computer that refused it, or where it broke. */
export function orderWhyWords(t: T, { state, code, detail, comes }: Pick<OrderView, 'state' | 'code' | 'detail' | 'comes'>): string {
  if (state === 'done' || code === 'not_sent' || (!code && !detail)) return ''
  const chain = code === 'more_comes' && comes?.[0]?.chain
  if (chain) return t('orders.comes', { chain: namedWords(t, { chain: chain.id }, chain.name), specs: comes!.map(({ spec, title }) => namedWords(t, { spec }, title)).join(', ') })
  const said = humanDetail(detail) ?? '', why = code && i18n.exists(`cloudProfiles:orders.why.${code}`) ? t(`orders.why.${code}`) : state === 'refused' ? t('orders.why.other') : ''
  return why && said ? `${why} (${said})` : why || said
}

/** It can still be taken back: it is not known to have begun. */
export const isWaiting = ({ state }: Pick<OrderView, 'state'>): boolean => state === 'sending' || state === 'waiting'
export const isOpen = (order: Pick<OrderView, 'state'>): boolean => isWaiting(order) || order.state === 'running'
/** What was asked of one thing and goes on, with the last that ended. What only looks is told where it was asked. */
export function ordersOf(sent: readonly OrderView[], projectId: string, item: string): OrderView[] {
  const mine = sent.filter((order) => order.projectId === projectId && order.item === item && order.kind !== 'check'), last = mine.find((order) => !isOpen(order))
  return mine.filter((order) => isOpen(order) || order === last)
}
/** Whether something of that kind has been asked and has not ended: asking again would be asking twice. */
export const isAsked = (orders: readonly OrderView[], ...kinds: OrderKind[]): boolean => orders.some((order) => isOpen(order) && order.kind !== null && kinds.includes(order.kind))
