# harness

What stands around the agent that builds a Spec: the checks that are Specrails' own
and not the agent's, and the tools the agent calls to reach them.

- [domain/intent-reader.ts](domain/intent-reader.ts): the fresh reader of an Intent.
  Pure: what it is told and how its answer is read. It marks; it never rewrites.
- [runtime/intent-service.ts](runtime/intent-service.ts): presenting an Intent, having
  it read, and saving it as a Spec. A failure of Specrails itself (`HarnessFailure`)
  is retried once and never looks like a refusal.
- [runtime/pure-model.ts](runtime/pure-model.ts): one model call with no tools, the
  same way for every provider.

The Spec itself is in [`../specs/`](../specs/) (`domain/spec-record.ts`).
