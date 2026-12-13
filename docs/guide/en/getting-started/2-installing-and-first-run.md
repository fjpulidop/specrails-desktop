# Install and connect your provider

Install Specrails, check its prerequisites and sign in to the provider you intend to use before asking an agent to work.

## Choose the application

Download an installer for your machine from the [download page](https://specrails.dev/download), which lists the installers published on [GitHub Releases](https://github.com/fjpulidop/specrails-desktop/releases/latest). Native builds target macOS on Apple Silicon (`.dmg`) and Windows on x64 or ARM64 (`.exe`). The native app bundles the Node.js, npm and Git it needs, so a fresh machine usually needs nothing else from Specrails.

The npm distribution serves Specrails in a browser and needs Node.js 20.19+, Git and an authenticated provider CLI:

```sh
npm install -g specrails-desktop
specrails-desktop start
```

Open `http://127.0.0.1:4200`. This does not install the native app or enable separate native mission windows. Avoid running both distributions on the same port.

Either way, Desktop is the only Specrails software you install. The native app includes Specrails Core, its engine; the npm distribution downloads the matching Core version itself when it prepares a project.

## Complete setup

Install and sign in to at least one supported provider with its own CLI, such as Claude Code or Codex CLI. You can also connect a [local engine](../integrations/1-ai-providers.md) instead. Specrails detects the installed CLIs; if a required tool is missing, **More info** shows install commands for your operating system, and you can check again without restarting.

There is no account to create. Specrails opens in Mission, and a short guided tour shows you around with small cards. Its first card lets you choose the language and a light or dark look; **Skip tour** ends it at any time. When you add a project, Desktop uses Core to prepare the workflow files for your project: there is no separate Core package to install or command to run, and Core does not include a model subscription.

If you come from Claude Code or Codex, it starts the same way: a chat with your repository. The second card says what Specrails adds around it (isolated work in parallel, overnight runs, your phone, delivery as a pull request); **Next** moves on. The Board, specs, rails, Intent and loops appear when they become useful, each with a one-line note the first time you meet it. See the [glossary](9-glossary.md), or choose **Show everything** at the bottom of the sidebar to see them all now.

If setup reports a missing runtime or a pending update, resolve that status in Desktop before launching implementations. **Settings ▸ Updates ▸ Specrails Core** shows the Core version in use and offers **Finish updating** after an interrupted update; don't try to install Core by hand. Keep the reported error: an empty view is not proof that your projects were deleted.

Next: [try the sample project](3-try-the-sample-project.md) or [add your project](4-adding-your-first-project.md).
