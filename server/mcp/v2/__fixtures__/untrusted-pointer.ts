/**
 * Test-only: how a client reads a v2 result's `untrusted` patterns. A pattern is
 * a JSON pointer where `*` matches any array index or object key, and it covers
 * everything below the field it names.
 */
export function matchesPointer(pattern: string, pointer: string): boolean {
  const want = pattern.split('/')
  const have = pointer.split('/')
  if (have.length < want.length) return false
  return want.every((segment, index) => segment === '*' || segment === have[index])
}
