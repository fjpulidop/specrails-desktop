# 安装并连接你的提供商

在让代理开始工作之前，请先安装 Specrails、检查它的前置条件，并登录你打算使用的提供商。

## 选择应用

从[下载页面](https://specrails.dev/download)下载适合你电脑的安装程序，该页面列出了发布在 [GitHub Releases](https://github.com/fjpulidop/specrails-desktop/releases/latest) 上的安装程序。原生版本面向 Apple Silicon 的 macOS（`.dmg`）以及 x64 或 ARM64 的 Windows（`.exe`）。原生应用自带它需要的 Node.js、npm 和 Git，所以在一台全新的电脑上，通常不需要从 Specrails 额外安装任何东西。

npm 发行版在浏览器中提供 Specrails，需要 Node.js 20.19+、Git 以及一个已登录的提供商 CLI：

```sh
npm install -g specrails-desktop
specrails-desktop start
```

打开 `http://127.0.0.1:4200`。这种方式不会安装原生应用，也不支持独立的任务窗口。不要在同一个端口上同时运行两种发行版。

无论哪种方式，Desktop 都是你唯一需要安装的 Specrails 软件。它的引擎 Specrails Core 随它一起提供。

## 完成设置

用各自的 CLI 安装并登录至少一个受支持的提供商：Claude Code、Codex、Gemini 或 Kimi。你也可以改为连接一个[本地引擎](../integrations/1-ai-providers.md)。Specrails 会检测已安装的 CLI；如果缺少必需的工具，**更多信息** 会显示适用于你操作系统的安装命令，你无需重启就可以重新检查。

不需要创建账户。Specrails 会在任务模式中打开，一段简短的导览会用小卡片带你四处看看。第一张卡片让你选择语言以及浅色或深色外观；**跳过** 可以随时结束导览。

如果你的项目已经在另一台电脑的云端配置档中，请[把这台电脑也添加进去](../cloud/1-profiles.md#second-computer)。

如果你习惯使用 Claude Code 或 Codex，开始的方式是一样的：和你的仓库聊天。看板、Spec 和 Rail 会在用得上时才出现，每个在你第一次遇到时都附有一行说明。参见[术语表](8-glossary.md)，或者选择侧边栏底部的 **显示全部**，现在就看到全部内容。

如果设置提示缺少运行时或有待完成的更新，请在构建任何东西之前先在 Desktop 中解决。**设置 ▸ 更新 ▸ Specrails Core** 显示正在使用的 Core 版本，并在更新被中断后提供 **完成更新**；不要尝试手动安装 Core。请保留报告的错误：一个空白视图并不能证明你的项目已被删除。

下一步：[试用示例项目](3-try-the-sample-project.md)或[添加你的项目](4-adding-your-first-project.md)。
