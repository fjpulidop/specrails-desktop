# 安装并连接你的提供商

先安装 Specrails、检查前提条件，并登录你打算使用的提供商，然后再让智能体开始工作。

## 选择应用

从[下载页面](https://specrails.dev/download)下载适合你电脑的安装包，页面列出了发布在 [GitHub Releases](https://github.com/fjpulidop/specrails-desktop/releases/latest) 上的安装包。原生版本面向搭载 Apple 芯片的 macOS（`.dmg`），以及 x64 或 ARM64 的 Windows（`.exe`）。原生应用自带它需要的 Node.js、npm 和 Git，所以全新的电脑通常不需要为 Specrails 再装别的东西。

npm 发行版在浏览器中提供 Specrails，需要 Node.js 20.19+、Git 和已登录的提供商命令行工具：

```sh
npm install -g specrails-desktop
specrails-desktop start
```

打开 `http://127.0.0.1:4200`。这不会安装原生应用，也不会启用独立的原生任务窗口。请避免在同一个端口上同时运行两种发行版。

无论哪种方式，桌面版都是你唯一需要安装的 Specrails 软件。原生应用包含它的引擎 Specrails Core；npm 发行版会在准备项目时自行下载匹配的 Core 版本。

## 完成设置

用提供商自己的命令行工具，至少安装并登录一个受支持的提供商，例如 Claude Code 或 Codex CLI。你也可以改为连接[本地引擎](../integrations/1-ai-providers.md)。Specrails 会检测已安装的命令行工具；如果缺少必需的工具，**更多信息**会显示适用于你操作系统的安装命令，你可以无需重启直接再检查一次。

不需要创建账户。Specrails 在“任务”中打开，一段简短的引导导览用小卡片带你熟悉。第一张卡片让你选择语言和浅色或深色外观；你随时可以用**跳过**结束导览。添加项目时，桌面版会用 Core 为你的项目准备工作流文件：没有单独的 Core 包要安装，也没有命令要运行，而且 Core 不包含模型订阅。

如果你来自 Claude Code 或 Codex，开始的方式是一样的：和你的仓库聊天。第二张卡片会说明 Specrails 在周围增加了什么（隔离的并行工作、夜间继续的工作、你的手机、以 pull request 交付）；选择**下一步**继续。看板、规格、轨道、Intent 和循环会在有用时出现，第一次遇到时各附一行说明。参见[术语表](9-glossary.md)，或在侧边栏底部选择**显示全部**立即查看全部。

如果设置提示缺少运行时或有待处理的更新，请先在桌面版中解决，再启动实现。**设置 ▸ 更新 ▸ Specrails Core** 显示正在使用的 Core 版本，并在更新中断后提供**完成更新**；不要尝试手动安装 Core。请保留报告的错误信息：视图为空并不能证明你的项目被删除了。

下一步：[试试示例项目](3-try-the-sample-project.md)或[添加你的项目](4-adding-your-first-project.md)。
