# 使用 Profile

Profile 保存每个智能体角色使用哪个模型，这样你可以为每条轨道选择一组模型。Profile 是可选的：没有 Profile 时，每个角色使用它通常的模型。

## 创建第一个 Profile

打开[“智能体”页面](1-meet-the-agents.md)的 **Profile** 标签页。还没有 Profile 时，请选择一项：

- **从当前 Agent 迁移**会创建一个名为 `default` 的 Profile，包含三个角色和你的提供商的默认模型。建议从这里开始。
- **空白 Profile** 从空白开始。

Profile 适用于 Claude。Codex 和本地引擎不使用它们。

## 在轨道上使用

项目有了 Profile 后，轨道用 Claude 运行 Implement 时会出现 Profile 选择器。选择一个 Profile，或选择**无 Profile**；轨道会记住你的选择。

选择在启动时就确定了。之后编辑或删除 Profile，不会影响已经开始的运行。

如果你一个都不选，Specrails 会使用名为 `default` 的 Profile（如果有的话）。

## 对比它们

用不同的 Profile 运行相似的规格，然后打开**用量**标签页。它会显示每个 Profile 的作业数、成功数、耗时和使用的令牌数。更便宜的模型如果需要更多次重试，可能并不省钱。

下一步：[为每个角色选择模型](3-customizing-models-per-agent.md)。
