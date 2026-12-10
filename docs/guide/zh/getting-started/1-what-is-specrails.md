# Specrails 是什么

Specrails 是一款应用，能把软件想法变成精确的规格、实现，以及你可以评审的交付。你从“任务”开始，通过与智能体对话来工作。“看板”则把同一个项目显示为规格和轨道。参见[任务和看板](5-the-dashboard-tour.md)。

## 你的第一条路径

1. 安装应用，并登录一个 AI 提供商。
2. 试试[示例项目](3-try-the-sample-project.md)、[添加你自己的项目](4-adding-your-first-project.md)，或从一个想法[创建新产品](8-create-a-new-product.md)。
3. 打开一个任务，描述问题。智能体会先与你商定一个 [Intent](../missions/6-intent-mode.md)，再写规格。
4. 与智能体一起探索这项变更，或把规格交给一条轨道，并查看它的证据。
5. 接受交付之前，逐个评审受影响的仓库。

任务除了实现，还可以探索、查看文件、操作浏览器和监督进程。规格记录必须改什么；循环定义工作如何推进。这是两个相互独立的决定。

## 什么在哪里运行

Specrails 是一个应用。桌面版内置它的引擎 **Specrails Core**：添加项目时，桌面版用 Core 准备你的提供商所需的工作流文件；内置的 Implement 循环用 Core 规划、开发、验证和评审变更，再把结果交还桌面版。围绕它的一切由桌面版负责：任务、看板、worktree、提交、拉取请求和历史记录。

桌面版和 Core 通过你自己安装并登录的编码命令行工具（例如 Claude Code 或 Codex CLI）工作，或通过你连接的本地 OpenAI 兼容引擎工作。项目历史保存在本地，并不意味着模型调用也留在你的电脑上：提供商调用和已配置的集成可能会发送上下文并产生费用。

## Core 内置于桌面版

Core 不是单独的产品。你不需要安装它、在终端里运行它，也不需要把它加进你的仓库。桌面版自带经过测试的版本；**设置 ▸ 更新 ▸ Specrails Core** 显示正在使用的版本，并把 Core 更新应用到你所有的项目。参见[更新](../settings/5-updates.md)。

本指南描述当前产品的工作流程。如果某个控件不可用，请查看你安装的版本和[发行说明](https://github.com/fjpulidop/specrails-desktop/releases)。

继续阅读[安装](2-installing-and-first-run.md)或[你的第一个任务](../missions/1-first-mission.md)。
