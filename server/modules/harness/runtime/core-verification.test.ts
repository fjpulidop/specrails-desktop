import { describe, expect, it } from 'vitest'
import { checkoutContentRefusal } from './core-verification'

describe('what Core refuses in the checkouts', () => {
  const repositories = [{ name: 'web', path: '/w/spec-20/web' }, { name: 'docs', path: '/w/spec-20/docs' }]
  it('is said as the agent\'s to put right, naming the path in its checkout and the repository when there are several', () => {
    const refusal = checkoutContentRefusal('Candidate contains a directory entry or unsupported file: /w/spec-20/web/.sources/companion/', repositories)
    expect(refusal).toMatchObject({ code: 'checkout-content' })
    expect(refusal!.message).toContain('Your checkout holds .sources/companion in web, which cannot be part of the work')
    expect(checkoutContentRefusal('Candidate has a dangling or cyclic symlink: /w/spec-20/docs/link', [repositories[1]!])!.message).toContain('Your checkout holds link, which')
  })
  it('leaves any other refusal of Core alone', () => {
    expect(checkoutContentRefusal('Verification needs workspace: { id, stateRoot, repositories }', repositories)).toBeUndefined()
  })
})
