import { describe, expect, it } from 'vitest'
import { passingDeliveryFailure } from './delivery-failure'

describe('why a delivery could not go out', () => {
  it.each([
    ["fatal: unable to access 'https://github.com/example/shop.git/': Could not resolve host: github.com", 'network'],
    ['ssh: connect to host github.com port 22: Operation timed out', 'network'],
    ['fatal: the remote end hung up unexpectedly', 'network'],
    ['Connection closed by 140.82.121.4 port 22', 'network'],
    ['error: RPC failed; curl 56 Recv failure: Operation timed out', 'network'],
    ['git push did not answer in 120 seconds', 'network'],
    ["fatal: unable to access 'https://github.com/example/shop.git/': The requested URL returned error: 502", 'provider'],
    ['GraphQL: API rate limit exceeded for user ID 1.', 'provider'],
    ['HTTP 403: You have exceeded a secondary rate limit. Please wait a few minutes before you try again.', 'provider'],
    ['GraphQL: was submitted too quickly (createPullRequest)', 'provider'],
    ["fatal: could not read Username for 'https://github.com': terminal prompts disabled", 'signin'],
    ['git@github.com: Permission denied (publickey).', 'signin'],
    ['To get started with GitHub CLI, please run:  gh auth login', 'signin'],
    ['error: gpg failed to sign the data', 'signin'],
    // What does not pass by waiting.
    ['remote: error: GH013: Repository rule violations found for refs/heads/spec/1.', null],
    ['! [rejected] spec/1 -> spec/1 (non-fast-forward)', null],
    ["fatal: Unable to create '/repo/.git/index.lock': File exists.", null],
  ])('%s', (said, why) => { expect(passingDeliveryFailure(said)).toBe(why) })
})
