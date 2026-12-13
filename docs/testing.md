# 验收记录

在 macOS 上以 Node.js 24.24.0、pnpm 11.25.0、dsh 0.3.0-rc.1、Playwright 1.59.1 和 Chromium 验证。类型检查、8 个 Vitest 文件共 93 项、12 项浏览器交互检查及独立宿主脚本通过。结果反映运行、持久化与展示行为，未评价线上模型的资料质量。

## 从干净工作区复验

```sh
npm ci
npm install --prefix .tmp/dsh @deepseek-ai/dsh@0.3.0-rc.1 node@24
export PATH="$PWD/.tmp/dsh/node_modules/.bin:$PATH"
npx playwright install chromium
npm run typecheck
npm test
npm run e2e
npm run test:host
npm pack
tar -tzf dsh-durable-workflow-0.1.0.tgz
```

需要本机提供 pnpm、tar 和 npm。可用 `DSH_BIN` 指定 dsh 可执行文件的绝对路径。安装包应含宿主与客户端入口、三个按需加载的客户端模块、图标、两种语言、Cordis 补丁、清单和中文指南。独立演示 HTML 由 `npm run preview` 另行生成。

`npm run test:host` 从新打包的 tgz 解压安装，在临时 HOME 和 DSH_HOME 中启动真实 dsh Web。脚本使用回环地址的本地 SSE 服务提供固定回复，走实际会话、工具、后台任务、引擎和子智能体。仅强制结束自己的临时宿主进程，三次重启都复用该次测试的存储。独立测试目录和截图保留在 `.tmp/host-smoke/run-*/` 下。

## 断言和证据

| 场景 | 验证方法 |
| --- | --- |
| T01–T03 | 宿主测试安装、停用再启用、工具创建与 Web 编辑、非法图与脚本、过期确认和重复启动 |
| T04–T05 | 同一实例并行运行，刷新、切换会话和关闭页面。聊天查回失败状态和分支摘要。重试后对照后继实际输入 |
| T06 | 保存一个批准决定和一个待审版本后重启，检查原 ID、尝试、摘要和后继次数。子智能体的 report 请求累计仍为一次 |
| T07 | 以唯一运行名额制造可控排队，批准后、后继派发前重启。同时让另一运行的子智能体请求在途，检查待核查与禁用的重试操作 |
| T08 | 真实页面驳回、V2 对比、旧请求拒绝，两个页面并发批准后汇总尝试只有一次 |
| T09 | 真实聊天中的通过文字不会改变审核状态，模型工具声明不包含批准。另以适配器测试拒绝非所有者，真实宿主拒绝旧决定 |
| T10–T11 | 已安装实例检查原会话缺失、引擎调用上限、超时与取消。配置 1001 次时实际按引擎上限 1000 次执行，测试脚本本身仅返回数字。另以受控接口检查延迟退出、存储错误和摘要不一致 |
| T12 | Chromium 检查中文与英文，1280 × 720、1920 × 1080 及 390 × 844，含浅色、深色及减少动效。在已安装实例逐一检查五个页面和三个模块的按需加载。独立浏览器测试另用内存网关和离线文件 |
| T13 | 交互图、全屏进退、选中阶段与报告通过组件和浏览器测试。数据引用、目录、图表和不可信内容处理由阅读器与模板测试覆盖 |
| T14 | 浏览器设为离线后打开单文件示例，真实宿主退出演示前后对比完整快照，确认未写入真实记录 |

在专用故障流程之外，宿主测试还通过工作台逐一启动三个内置模板。开源项目调研收到 4 次结构化回复，论文助手含一次驳回共 3 次，产品合规检查在重启和交付前后共 3 次。每次都核对最终交付物与已审快照一致。非所有者身份和存储写入故障使用受控适配器注入，未在用户的真实数据上制造故障。

## 截图索引

| 证据 | 页面 |
| --- | --- |
| 真实 dsh，固定模型回复 | [运行中](media/host-running.png) · [等待审核](media/host-review.png) · [重启后](media/host-restored.png) · [待核查](media/host-uncertain.png) |
| 已安装插件，中文深色 | [工作台](media/host-zh-overview.png) · [编排](media/host-zh-editor.png) · [内置离线示例](media/host-zh-run.png) |
| 浏览器中的编辑器 | [脚本与依赖图](media/editor.png) |
| 只读示例 | [首页](media/overview.png) · [依赖图](media/run.png) · [深色投影](media/dark.png) · [报告](media/report.png) · [图表和来源](media/chart.png) · [版本对比](media/compare.png) · [恢复摘要](media/resume.png) |
