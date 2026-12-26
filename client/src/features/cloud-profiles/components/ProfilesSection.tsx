import { useState } from 'react'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { comparableComputers } from '../lib/profile-projects'
import type { ComputerView, Named } from '../lib/types'
import { AccountCard } from './AccountCard'
import { KeysCard } from './ChangeKeys'
import { CompareLettersDialog } from './CompareLettersDialog'
import { ComputersCard, UntrustedComputersCard, WaitingComputersCard } from './ComputersCard'
import { ConflictsCard } from './ConflictsCard'
import { EntryCard } from './EntryCard'
import { NoticesCard } from './NoticesCard'
import { OrdersCard, OrdersHistoryCard } from './OrdersCard'
import { LetPhoneInDialog, PhonesCard, WaitingPhonesCard } from './Phones'
import { ProfileCards } from './ProfileCards'
import { RecoveryCard, RecoveryCodeDialog } from './RecoveryCard'
import { RemoveComputerDialog } from './RemoveComputerDialog'

/** Settings ▸ Profiles: what waits for the person first, then the account, the profiles and their projects, and who can open them. */
export function ProfilesSection() {
  const cloud = useCloud(), { enabled, session } = cloud
  const { busy, run } = useCloudAction()
  const [code, setCode] = useState<string | null>(null)
  // Here, because the card that asked goes with the last one of its list, and the question still has something to say.
  const [removing, setRemoving] = useState<Named | null>(null)
  const [phone, setPhone] = useState<ComputerView | null>(null)
  const [offering, setOffering] = useState(false)
  if (!enabled) return null
  const createCode = (): void => { void run('recovery', async () => setCode((await cloudApi.createRecoveryCode()).code)) }
  // Only here: a window that is closed meanwhile takes the code with it, and then nobody has it.
  const codeKept = (kept: string): void => { setCode(null); void run('recovery', () => cloudApi.recoveryCodeKept(kept)) }
  // The code lets it in, and nobody has compared its letters yet: with each of the others, one after another.
  const compare = offering && session === 'in' ? comparableComputers(cloud)[0] : undefined
  return (
    <>
      {session === 'waiting' && <EntryCard onEntered={() => setOffering(true)} />}
      {session === 'in' && <><WaitingComputersCard /><WaitingPhonesCard onLook={setPhone} /><UntrustedComputersCard onRemove={setRemoving} /></>}
      {/* Of the projects of this computer, whoever is signed in. */}
      <ConflictsCard />
      {session === 'in' && <NoticesCard />}
      <AccountCard onCreateCode={createCode} />
      {session === 'in' && <><ProfileCards /><ComputersCard onRemove={setRemoving} /><PhonesCard onRemove={setRemoving} /><KeysCard /><OrdersCard /><OrdersHistoryCard /><RecoveryCard creating={busy !== null} onCreate={createCode} /></>}
      {removing && <RemoveComputerDialog computer={removing} onClose={() => setRemoving(null)} onCode={setCode} />}
      {phone && <LetPhoneInDialog phone={phone} onClose={() => setPhone(null)} onCode={setCode} />}
      {compare && <CompareLettersDialog key={compare.id} computer={compare} onClose={() => setOffering(false)} onCompared={() => setOffering(true)} />}
      {code !== null && <RecoveryCodeDialog code={code} onKept={() => codeKept(code)} />}
    </>
  )
}
