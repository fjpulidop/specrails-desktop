import { Check, CheckCheck, CircleX, TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { AgentDeliveryReceipt as Receipt, AgentMessage } from '../lib/agent-api'

/** A green receipt requires an explicit read acknowledgement, never just delivery. */
export function AgentDeliveryReceipt({ receipt, status }: {
  receipt?: Receipt
  status?: AgentMessage['delivery_status']
}) {
  const { t } = useTranslation('agent')
  const state = status === 'interrupted' || status === 'cancelled' ? status
    : receipt ?? (status === 'delivered' ? 'received' : 'sent')
  // It has its place and nothing in it: if it takes long, the status line says so.
  if (state === 'sending') return <span className="h-3.5 w-3.5" data-testid="agent-delivery-receipt" data-receipt={state} aria-hidden="true" />
  const label = t(`receipt.${state}`)
  const Icon = state === 'interrupted' ? TriangleAlert : state === 'cancelled' ? CircleX
    : state === 'sent' ? Check : CheckCheck
  return (
    <span role="img" aria-label={label} title={label} data-testid="agent-delivery-receipt" data-receipt={state}
      className={`inline-flex shrink-0 items-center align-middle ${state === 'read' ? 'text-accent-success' : state === 'interrupted' ? 'text-accent-warning' : 'text-muted-foreground'}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" strokeWidth={2} />
    </span>
  )
}
