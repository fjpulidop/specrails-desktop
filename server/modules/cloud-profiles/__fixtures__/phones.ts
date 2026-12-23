/** A phone for tests, as the web app on it does things: it asks to come in, shows its letters, and reads what it was given. */
import { createHash, randomBytes } from 'crypto'
import type { SealedContent } from '../domain/contract'
import { createKeyPair, enteringLetters, openProfileKeys, phoneCipher, type ProfileKeys } from '../domain/encryption'
import { createCloudApi } from '../runtime/cloud-api'
import { readSealed } from '../runtime/sealed'
import { WEB_APP, type FakeCloud } from './fake-cloud'

const bytes = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(text, 'base64'))

export interface TestPhone {
  id: string
  /** The ones it shows for a computer that could let it in. */
  letters(computerId: string): Promise<string>
  /** The person compared on it the letters of a computer that is in, or came in later. */
  compared(computerId: string, publicKey: string): void
  /** What it was given of a profile, by a computer whose letters were compared. Null: nothing. */
  keys(profileId: string, computerId: string): Promise<ProfileKeys | null>
  /** Everything in a profile, as it reads it. */
  read(profileId: string, computerId: string): Promise<SealedContent[]>
}
export async function phone(cloud: FakeCloud, name = 'Phone', person?: string): Promise<TestPhone> {
  const own = await createKeyPair(), verifier = randomBytes(32).toString('base64url')
  const asked = new URLSearchParams({ redirect_uri: WEB_APP, state: randomBytes(16).toString('hex'), code_challenge: createHash('sha256').update(verifier).digest('base64url') })
  const { code } = cloud.signIn(`${cloud.url}/v1/auth/authorize?${asked}`, person)
  let token: string | null = null
  const api = createCloudApi({ server: () => cloud.url, token: () => token, fetch: cloud.fetch })
  const given = await api.token({ code: code!, codeVerifier: verifier, redirectUri: WEB_APP, device: { name, platform: 'web', publicKey: Buffer.from(own.publicKey).toString('base64') } })
  token = given.token
  /** The first key seen of each computer, as the person compared it. */
  const seen = new Map<string, string>()
  const keyOf = async (id: string): Promise<Uint8Array> => {
    for (const { id, publicKey } of (await api.me()).approvers ?? []) if (!seen.has(id)) seen.set(id, publicKey)
    return bytes(seen.get(id)!)
  }
  const self: TestPhone = {
    id: given.device.id,
    letters: async computerId => enteringLetters({ publicKey: await keyOf(computerId) }, { publicKey: own.publicKey, kind: 'phone' }, given.account.id),
    compared: (id, publicKey) => { seen.set(id, publicKey) },
    async keys(profileId, computerId) {
      const listed = (await api.profiles()).find(({ id }) => id === profileId)
      return listed?.sealedKey ? openProfileKeys(bytes(listed.sealedKey), { ...own, recipientId: given.device.id, kind: 'phone' }, { publicKey: await keyOf(computerId) }, profileId, listed.keyVersion) : null
    },
    async read(profileId, computerId) {
      const cipher = await phoneCipher(profileId, (await self.keys(profileId, computerId))!), { records } = await api.changes(profileId, 0, null)
      return Promise.all(records.map(async ({ id, rev, body, keyVersion }) => readSealed(new TextDecoder().decode(await cipher.open(id, rev, bytes(body), keyVersion)))))
    },
  }
  return self
}
