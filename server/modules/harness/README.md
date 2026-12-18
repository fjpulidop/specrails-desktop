# harness

What stands around the agent that builds a Spec: the checks that are Specrails' own
and not the agent's, and the tools the agent calls to reach them.

- [domain/intent-reader.ts](domain/intent-reader.ts): the fresh reader of an Intent.
  Pure: what it is told and how its answer is read. It marks; it never rewrites.
- [runtime/intent-service.ts](runtime/intent-service.ts): presenting an Intent, having
  it read, and saving it as a Spec. A failure of Specrails itself (`HarnessFailure`)
  is retried once and never looks like a refusal.
- [runtime/build-service.ts](runtime/build-service.ts): what the agent asks for while
  it builds. `specState` (the Spec and what stands between it and a delivery),
  `decide`, `amendByAgent`, `prove` (the proof is run first; one that does not pass is
  not registered) and `verify`.
- [domain/reviewer.ts](domain/reviewer.ts): the independent review. Pure: what the
  reviewer is told (the Spec as agreed and as amended, the work, the tests that
  existed and were touched, the verification) and how its answer is read. One full
  review, then rounds that only check: a new finding then counts only when it names
  a file that changed since. An amendment never blocks.
- [runtime/agent-run.ts](runtime/agent-run.ts): one agent, one task, one answer. A Core
  session of its own, opened, given a single prompt, awaited and closed. Read-only
  the way each driver allows: only the reading tools where tools can be filtered, a
  read-only sandbox otherwise; never sub-agents or connectors.
- [runtime/review-service.ts](runtime/review-service.ts): runs the review that comes
  next and writes its findings into the Spec. The diff is handed over as a file in
  the Spec's folder, so the reviewer needs no shell. An answer that is not the JSON
  asked for is asked for once more, and then it is Specrails that failed.
- [runtime/deliver-service.ts](runtime/deliver-service.ts): the gate. In order: every
  criterion has its proof, the content passes verification, an independent review
  approves it, and only then the commit, the push and a draft pull request whose
  description Specrails writes from the Spec
  ([`../specs/domain/spec-delivery.ts`](../specs/domain/spec-delivery.ts)). It stops at
  the first step that fails and says exactly what. Delivering again adds commits to the
  same pull request. When the reviews run out with findings still open: alone, the
  work goes out as a draft with them in sight; with the person present, it is theirs
  to decide. Also `stop` (a rail ends without a delivery, with its reason) and
  `takeBackDelivery`.
- [runtime/harness-hosts.ts](runtime/harness-hosts.ts): the reference to the server's
  agent session hosts, set at start.
- [domain/supervisor.ts](domain/supervisor.ts): what the supervisor of a rail decides,
  given what it sees. Pure. A rail is a Spec built with nobody present; the supervisor
  is code, not a model. It gives the agent its first turn, tells it to go on when a turn
  ends without a delivery, warns and then stops on the budget and on no progress, stops
  when Specrails itself keeps failing, and after a delivery wakes the agent once per
  failure of the pull request's checks. Every stop names the rule that caused it.
- [runtime/rail-supervisor.ts](runtime/rail-supervisor.ts): the same, running. One pass
  over every rail through ports (the conversation, the checks of a pull request). What
  it knows between passes and one line per thing it did are in the Spec's folder
  (`supervisor.json`), so a restart loses nothing.
- [runtime/change-measure.ts](runtime/change-measure.ts): what the work changed,
  measured from git and never taken from what the agent says. A snapshot is a tree
  built through a temporary index: the working tree and its index are not touched.
- [runtime/start-build.ts](runtime/start-build.ts): building starts. One checkout per
  repository of the Spec, on one branch name; starting again goes on in the same
  checkouts and only changes who is present.
- [runtime/running-jobs.ts](runtime/running-jobs.ts): work that takes minutes behind a
  call that must answer soon. The call starts or joins the work and waits a bounded
  time: it gets the result, or is told it is still running and asks again.
- [runtime/core-verification.ts](runtime/core-verification.ts): runs a verification in
  Core as a process of its own (`specrails-core runtime verify --stdin`). Core
  classifies every command: passed, new, preexisting, flaky, environment, not-run.
- [runtime/spec-workspace.ts](runtime/spec-workspace.ts): where a Spec is being built
  (one checkout per repository) and what its verifications left. All of it in the
  Spec's own folder under the project's home: nothing is written inside a checkout.
- [domain/verification.ts](domain/verification.ts): what a verification says, as Core
  reports it.
- [runtime/pure-model.ts](runtime/pure-model.ts): one model call with no tools, the
  same way for every provider.

The Spec itself is in [`../specs/`](../specs/) (`domain/spec-record.ts`).

Routes: [`project-router-tickets-build.ts`](../../project-router-tickets-build.ts)
(`/tickets/:id/build/*`). Starting a build is the person's; the rest is what the
agent asks for, and is recorded as the agent's. The agent's actions are in
[`server/mcp/v2/tools/mission-spec.ts`](../../mcp/v2/tools/mission-spec.ts).
