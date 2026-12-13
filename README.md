# dsh Durable Workflow

**让多智能体脚本在重启后接着跑，让审核决定只对看过的版本生效。**

这是一个可独立安装的 DeepSeek Harness Web 插件，使用 dsh 原生工作流引擎执行 JavaScript。三个调研阶段可以并行跑，汇总报告留给你审核。单个分支失败时，只需重试该分支。

插件的设计源自我在 DeerFlow 中已合并的四个 PR，分别实现了[后台脚本执行 #6858](https://github.com/bytedance/deer-flow/pull/6858)、[版本管理与人工审核 #6920](https://github.com/bytedance/deer-flow/pull/6920)、[重启恢复 #7075](https://github.com/bytedance/deer-flow/pull/7075) 和[跨网关接管 #7138](https://github.com/bytedance/deer-flow/pull/7138)。最初的需求讨论见 [DeerFlow Issue #6837](https://github.com/bytedance/deer-flow/issues/6837)。

![开源项目调研的三个分支已完成，汇总等待人工审核，交付仍被阻塞。离线演示截图](docs/media/run.png)

[快速预览](#先看效果) · [安装](#安装到-dsh-web) · [架构与脚本约定](docs/architecture.md) · [验收记录](docs/testing.md) · [演示路线](docs/presentation.md) · [规格](.scratch/durable-workflow/spec.md)

## 界面截图

| 在 dsh Web 中编排脚本 | 对照反馈审核新版本 |
| --- | --- |
| [![深色主题下的脚本编辑器、阶段依赖图与输入参数](docs/media/host-zh-editor.png)](docs/media/host-zh-editor.png) | [![论文简报的驳回意见、V1 与 V2 对照](docs/media/compare.png)](docs/media/compare.png) |
| **核对图表与引用来源** | **重启后查看可复用的检查点** |
| [![报告中的引用数量和六条来源链接](docs/media/chart.png)](docs/media/chart.png) | [![dsh 重启后保留已批准的输入和待审报告](docs/media/host-restored.png)](docs/media/host-restored.png) |

点击截图可查看原图。编辑器和重启恢复画面来自安装后的 dsh Web，恢复测试使用本机模拟模型回复。调研、论文和图表展示的是离线示例。

## 先看效果

从源码生成单文件演示，无需先安装 dsh。已有演示文件时，直接用浏览器打开 `dist/preview.html`。

```sh
git clone https://github.com/GodBlf/dsh-durable-workflow.git
cd dsh-durable-workflow
npm ci
npm run preview
open dist/preview.html
```

`open` 适用于 macOS，其他平台可双击 HTML。可在地址末尾加 `?dark=1` 或 `?lang=en&dark=1`。这是单文件、只读演示，包含完整交互图和报告。它不执行脚本、不访问宿主、不需要模型密钥。点击外部资料链接才需要网络。

| 打开模板 | 建议演示 |
| --- | --- |
| 开源项目深度调研 | 点击汇总节点 → 查看产物 → 全屏阅读，查看 React、Vue、Svelte 的对照表和原始资料 |
| AI 论文研究助手 | 查看产物 → 版本对比，定位 Transformer 论文简报中根据反馈补充的实验依据 |
| 产品合规检查 | 恢复摘要 → 时间线，指出复用的检查点和仍需人判断的内容 |

## 安装到 dsh Web

验证版本为 `@deepseek-ai/dsh@0.3.0-rc.1`、Node.js 24.24.0 和 pnpm 11.25.0。该版 dsh 要求 Node.js `^24.22.3 || >=26.13.1`。准备好 npm、pnpm、tar 和 dsh 命令。若未安装 dsh，可在本项目下准备独立的 CLI。

```sh
npm install --prefix .tmp/dsh @deepseek-ai/dsh@0.3.0-rc.1 node@24
export PATH="$PWD/.tmp/dsh/node_modules/.bin:$PATH"
```

从源码构建时，在仓库根目录运行 `npm ci` 和 `npm pack`。已拿到 tgz 可直接在包所在目录执行以下命令。安装会修改所选 web 配置，插件管理器会链接解包目录，请保留它。

```sh
mkdir -p "$PWD/plugins/durable-workflow"
tar -xzf dsh-durable-workflow-0.1.0.tgz -C "$PWD/plugins/durable-workflow"
dsh plugin --profile web add "$PWD/plugins/durable-workflow/package" --offline --ignore-scripts
dsh --profile web
```

在插件管理器里确认已启用，侧栏找到 **工作流**。如果已有同一配置的实例在运行，重启该实例即可。仅想验证安装又不动日常配置，使用 [隔离宿主测试](docs/testing.md)。

## 第一次真实运行

1. 在 dsh 里打开有可用父智能体的会话。没有会话时，先发送一条消息。要用模板，请先设置好可用模型。
2. 进入 **工作流 → 新建工作流**。保留默认的 `return args.inputs`，勾选人工审核。也可以选模板，查看并修改输入、依赖关系和各阶段脚本。
3. 点击 **保存并运行**，选择原会话，再点 **核对运行信息**。检查版本、参数、每段代码和限制，点击 **确认执行**。只点 **保存草稿** 可稍后从工作流库找回。
4. 在运行图上选择节点，查看日志、输入和输出。打开产物，批准当前版本，或写明意见再驳回。修改轮次会生成新产物，需再次审核。
5. 关闭浏览器后可从最近运行找回记录。若宿主重启，先核对恢复摘要，再恢复原运行。遇到待核查，请先检查外部操作是否已完成，再决定重试或终止。

也可以向 dsh 智能体发送以下需求，随后回到工作流库检查草稿。

> 用 durable_workflow 的 save 操作保存一个工作流。并行研究 React、Vue、Svelte 的服务端渲染，汇总为带原始链接的对照表，人工审核后交付。先只保存草稿。

![编辑器同时显示脚本、依赖预览和参数](docs/media/editor.png)

## 使用边界

- 真实会话沿用原工作目录、工具权限和模型计费。后台任务结束通知也可能唤醒父智能体。需要零模型调用时请选择离线演示。
- 只运行核对过的脚本。插件沿用宿主策略，不另设安全沙箱。输入、输出和日志会存到本地，请避免写入密钥。报告中的引用需要人工核实。
- 适用于单机单宿主写入。工作流按阶段恢复，无法回到任意一行 JavaScript。终止不能撤销外部操作。Web 决定校验本地所有者权限，同一身份的 API 也可能拥有此权限。
- 关闭浏览器后能否继续取决于宿主和原会话。若提示阻塞，请检查原会话、计划模式、工作流引擎和 jobs 服务，保留原存储再恢复。
