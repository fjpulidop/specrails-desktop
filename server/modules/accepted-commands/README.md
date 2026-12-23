# accepted-commands

Which commands of a project may run **on this computer**: its checks, what prepares a checkout, and the proofs of its
Specs. They run on the host as the person, and with a project in the cloud, or a phone paired, somebody else can write
them. What was written elsewhere runs here once the person has accepted it here.

| Change | Owner |
| --- | --- |
| What of a command is accepted (its hash), and all the commands that building a Spec or a chain would run | [domain/command-hash.ts](domain/command-hash.ts) (pure) |
| How a command is shown to whoever has to accept it | [domain/command-line.ts](domain/command-line.ts) (pure) |
| The accepted ones, the checks that wait, accepting and changing them | [runtime/project-commands.ts](runtime/project-commands.ts) |

## How it works

- **Accepted** is a set of hashes in the project's database (`accepted_commands`). It never leaves the computer. A hash is
  of the program, its arguments, its folder and the names of its variables. The repository, the name of a check and its time
  limit are not in it. The values of variables are not either, since they do not travel, but for those a phone writes.
- **What is accepted by itself**: what the person writes on this computer, or the agent that builds here registers as a
  proof; all that was here the first time anybody asks (`ready`, also before anything enters from the cloud); what a project
  has when the person opens it from the cloud. Sharing one of this computer that turns out to be there already accepts nothing.
- **What the person accepts**: the checks that wait, in the settings of the project, all of the list that is shown
  (`acceptWaiting` takes the id of that very list, so one that has just changed is not accepted unread); and the commands
  that a launch would use, in its dialog ([launch-commands.ts](../harness/runtime/launch-commands.ts)).
- **Checks that are not accepted** are kept apart. `agent-runtime.json` goes on having the last accepted list, which is
  the one that runs (`inUse`), and `published` is the new one: it is what the person sees and edits, and what goes to the
  other computers. So nobody puts back an older list for not having accepted the newer one. A list that brings
  nothing to accept (one that only takes a check away) is used at once.
- **A proof that is not accepted** does not run, neither in a verification nor in what is measured before the work starts,
  and its criterion counts as unproven here (`unprovenCriteria`), wherever that is said. The delivery says why (`notAccepted`
  in its gap), and the agent that builds here can register its own.
- **A phone never accepts.** What it writes waits as if it came from another computer.

`commandHashes({ settings, specs })` lists what building some Specs would run, from their documents as they travel, and
`accept(hashes)` takes them as they come: a check whose paths are said in another way here is recognised by the hash it came
with (`came`).

## Reviewed public entry points

- [domain/command-hash.ts](domain/command-hash.ts)
- [domain/command-line.ts](domain/command-line.ts)
- [runtime/project-commands.ts](runtime/project-commands.ts)

The [boundary manifest](../boundaries.json) records every production file's dependencies. Run
`npx vitest run server/modules/accepted-commands server/modules/cloud-profiles/runtime/commands-elsewhere.test.ts`: the second one
goes through whole computers, one of them with an older version.
