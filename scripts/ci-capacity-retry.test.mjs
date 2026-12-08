import test from 'node:test'
import assert from 'node:assert/strict'
import { decideRetry, MAX_ATTEMPTS } from './ci-capacity-retry.mjs'

const NOT_ACQUIRED = 'The job was not acquired by Runner of type hosted even after multiple attempts'
const job = (id, name, conclusion) => ({ id, name, conclusion })
const base = [job(1, 'quality', 'success'), job(2, 'skipped-one', 'skipped'), job(9, 'test', 'failure')]

test('retries when every failed job is one GitHub never started', () => {
  const decision = decideRetry({ jobs: [...base, job(3, 'native-macos', 'cancelled'), job(4, 'Paired Core engine (macos-latest 1/2)', 'cancelled')], annotations: { 3: [NOT_ACQUIRED], 4: ['Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.'] }, attempt: 1 })
  assert.equal(decision.retry, true)
  assert.deepEqual(decision.jobs, ['native-macos', 'Paired Core engine (macos-latest 1/2)'])
})

test('never retries a real failure, even next to a capacity cancellation', () => {
  const decision = decideRetry({ jobs: [...base, job(3, 'native-macos', 'cancelled'), job(5, 'Coverage (server 1/3)', 'failure')], annotations: { 3: [NOT_ACQUIRED] }, attempt: 1 })
  assert.equal(decision.retry, false)
  assert.match(decision.reason, /Coverage \(server 1\/3\) \(failure\)/)
})

test('never retries a cancellation without the capacity annotation, or a timeout', () => {
  assert.equal(decideRetry({ jobs: [...base, job(3, 'native-macos', 'cancelled')], annotations: { 3: ['The operation was canceled.'] }, attempt: 1 }).retry, false)
  assert.equal(decideRetry({ jobs: [...base, job(3, 'native-macos', 'timed_out')], annotations: { 3: [NOT_ACQUIRED] }, attempt: 1 }).retry, false)
})

test('stops after the last allowed attempt and when only the gate failed', () => {
  assert.equal(decideRetry({ jobs: [...base, job(3, 'native-macos', 'cancelled')], annotations: { 3: [NOT_ACQUIRED] }, attempt: MAX_ATTEMPTS }).retry, false)
  assert.equal(decideRetry({ jobs: base, annotations: {}, attempt: 1 }).retry, false)
})
