import { useState } from 'react'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { AccountCard } from './AccountCard'
import { ComputersCard, UntrustedComputersCard, WaitingComputersCard } from './ComputersCard'
import { ConflictsCard } from './ConflictsCard'
import { EntryCard } from './EntryCard'
import { NoticesCard } from './NoticesCard'
import { OrdersCard, OrdersHistoryCard } from './OrdersCard'
import { ProfileCards } from './ProfileCards'
import { RecoveryCard, RecoveryCodeDialog } from './RecoveryCard'

/** Settings ▸ Profiles: what waits for the person first, then the account, the profiles and their projects, and who can open them. */
export function ProfilesSection() {
  const { enabled, session } = useCloud()
  const { busy, run } = useCloudAction()
  const [code, setCode] = useState<string | null>(null)
  if (!enabled) return null
  const createCode = (): void => { void run('recovery', async () => setCode((await cloudApi.createRecoveryCode()).code)) }
  // Only here: a window that is closed meanwhile takes the code with it, and then nobody has it.
  const codeKept = (kept: string): void => { setCode(null); void run('recovery', () => cloudApi.recoveryCodeKept(kept)) }
  return (
    <>
      {session === 'waiting' && <EntryCard />}
      {session === 'in' && <><WaitingComputersCard /><UntrustedComputersCard /><ConflictsCard /><NoticesCard /></>}
      <AccountCard onCreateCode={createCode} />
      {session === 'in' && <><ProfileCards /><ComputersCard /><OrdersCard /><OrdersHistoryCard /><RecoveryCard creating={busy !== null} onCreate={createCode} /></>}
      {code !== null && <RecoveryCodeDialog code={code} onKept={() => codeKept(code)} />}
    </>
  )
}
