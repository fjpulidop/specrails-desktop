# 什么是 Specrails

Specrails 把你想要的东西变成一个你可以检查的改动。你在一个**任务**里和代理交谈，直到想要的内容清晰明确，把它保存为一份 **Spec**，然后由一个代理在你代码的独立副本中构建它，直到以拉取请求的形式交付。

## 一个改动的路径

1. **交谈。** 打开一个任务，说出你想要什么。代理会阅读你的项目，并询问它需要知道的内容。参见[你的第一个任务](../missions/1-first-mission.md)。
2. **定义。** 代理把它写成一份 **Intent**：问题、结果和验收标准。你逐条接受这些标准，并把它保存为 **Spec**。参见[从 Intent 到 Spec](../missions/2-from-intent-to-spec.md)。
3. **构建。** 一个代理在自己的分支、自己的工作副本中构建这份 Spec：**实时**进行，你就在对话里；或者**独自在 Rail 上**进行，遵守你设定的规则。参见[实时或独自](../building/1-live-or-alone.md)。
4. **交付。** 代理证明每一条标准，Specrails 运行项目的检查，另一个代理评审这个改动，然后工作以草稿拉取请求的形式交付。参见[验证、评审和交付](../building/3-verification-review-and-delivery.md)。
5. **决定。** 由你合并拉取请求，或者关闭、丢弃这份 Spec。等你处理的事项显示在[收件箱](7-the-inbox.md)中。

代理在自己的工作副本中工作，从不在你的项目文件夹中工作；除非你合并，否则什么都不会进入你的主分支。

## 什么在哪里运行

Specrails 是一个应用。它通过你安装并登录的编码 CLI（Claude Code、Codex、Gemini 或 Kimi）或你连接的本地引擎来工作。它的引擎 **Specrails Core** 是内置的：你从不需要安装它，也不需要把它加到你的仓库中。**设置 ▸ 更新 ▸ Specrails Core** 显示正在使用的版本。参见[更新](../settings/5-updates.md)。

你的项目、任务和 Spec 都保存在你的电脑上。模型调用会发送到你选择的提供商，并且可能产生费用。参见[你的数据存放在哪里](../settings/4-where-your-data-lives.md)。

接下来请看[安装](2-installing-and-first-run.md)。
