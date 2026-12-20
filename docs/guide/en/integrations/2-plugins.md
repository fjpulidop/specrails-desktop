# Add plugins {#plugins}

Plugins connect Specrails with other tools. Open **Plugins** in the left sidebar to see the ones you have and the ones you can add. They all come with the app.

## The catalog

| Plugin | Scope | What it does |
| --- | --- | --- |
| **Headroom AI** | All of Specrails | Sends Claude and Codex requests through a local proxy that saves tokens |
| **Tapflow** | All of Specrails | Runs iPhone simulators and Android emulators, so agents can test the mobile apps they build |
| **Jira** | One project | Keeps a project's Specs in sync with a [Jira board](3-jira-integration.md) |
| **Serena** | One project | Helps the agent find its way in the code by symbols and references, not just by text |

A **Global** plugin applies everywhere. A **Project** plugin only affects the projects where you set it up.

Each card has one button: **Install**, **Manage** once it is there, or **Review** when something needs your attention.

## Headroom AI

Press **Install** on the card. Then open **Manage** and switch it on for Codex, Claude or both; nothing goes through it until you do. The panel shows the tokens saved on input and output. **Disable all routes** switches it off, and **Uninstall Headroom** removes it. If you already had Headroom installed yourself, **Detach Headroom** stops using it and leaves your copy alone.

## Tapflow

Tapflow streams the iOS Simulator and Android emulators into Specrails. With it on, an agent building a Spec can run the app it builds and its own tests on a device. **Install** runs Tapflow's setup, which may ask for your password and install the Android SDK. Then **Turn Tapflow on** while you test and **Turn Tapflow off** afterwards; devices start when needed. It needs macOS on Apple Silicon.

## Serena

1. Press **Install** on the card and choose the project. It needs Claude or Codex in that project.
2. Choose the **AI provider**, then check **Files** (what will change in the project) and **Prerequisites**. Serena needs `uv`.
3. Press **Install**.

Agents can use it in the next mission turn. If it is installed but not working, the agent goes on without it.

The line **Status** says how Serena is in that project: *installed*, *deactivated* (installed, but switched off), *degraded* (installed, but not working), *orphan* (leftovers of an interrupted install) or *not installed*. To switch it off or uninstall it, ask the agent in a mission of that project.

## Jira

Press **Install** on the card, choose the project and follow the steps. Each project connects to its own board. See [Jira](3-jira-integration.md).
