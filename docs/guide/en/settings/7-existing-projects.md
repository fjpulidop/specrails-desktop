# Your project's checks and rules {#existing-projects}

A project that already exists has its own tests, builds and written rules. Specrails uses them to verify every Spec, so the agent's work is held to the same bar as yours.

## Verification commands

**Project settings ▸ Verification commands** lists, per repository, the checks that verify a Spec: tests, type checks, a build. Every [verification](../building/3-verification-review-and-delivery.md) runs them on the Spec's checkout, and a failure the change caused holds the delivery back.

- **Detect project checks** fills them in from what the project already defines.
- **Setup commands** run before every verification, in the checkout, for example to install a browser the tests need. Make them safe to run again.
- With no commands, Specrails uses the checks it finds in the repository, and otherwise the ones the agent proposes. The delivery says so, so you can save them here.
- Commands written on [another of your computers](../cloud/2-several-computers.md) do not run on this one until you accept them here.

## Project rules {#project-rules}

**Project settings ▸ Rules ▸ Project rules** lists the checks your project already runs (lint, type checks, tests, CI) and every rule written in files like `CLAUDE.md` or `AGENTS.md`, sorted into:

- **Enforced**: a check already guarantees it.
- **Automatable**: a check could.
- **Human only**: someone has to look.

Rules not classified yet (for example right after adding the project, when the inventory runs without a provider) are listed as **Unclassified**; **Re-run inventory** with a provider configured classifies them. When a project has no verification commands yet, **Verification commands** offers the checks found here first.

The same section holds **Rules of a rail**: the limit and the other rules each new Spec of the project starts with. See [rules and limits](../building/2-rules-and-limits.md).
