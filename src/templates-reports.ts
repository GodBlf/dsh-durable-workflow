import type { Report } from './model'

type Translate = (zh: string, en: string) => string

export function projectReports(t: Translate) {
  const react: Report = {
    title: t('React 的流式响应与首屏内容', 'Streaming the initial page with React'),
    markdown: t(
      '在 Node.js 上可用 `renderToPipeableStream` 分批输出 HTML，再用 `hydrateRoot` 接管已有节点。[1][2]\n\n## 验证边界\n\n正文若依赖较慢的数据，先准备好正文再输出首屏。改用 `renderToString` 时，挂起的组件会显示占位内容。[3] 可为代码示例人为增加延时，观察正文能否先读。',
      'On Node.js, stream HTML with `renderToPipeableStream` and attach behavior with `hydrateRoot`. [1][2]\n\n## Check the boundary\n\nResolve article data before sending the first page. With `renderToString`, suspended components render a fallback. [3] Delay a code example and see whether the article remains readable.',
    ),
    sources: [
      {
        label: 'React · renderToPipeableStream',
        url: 'https://react.dev/reference/react-dom/server/renderToPipeableStream',
      },
      { label: 'React · hydrateRoot', url: 'https://react.dev/reference/react-dom/client/hydrateRoot' },
      { label: 'React · renderToString', url: 'https://react.dev/reference/react-dom/server/renderToString' },
    ],
  }
  const vue: Report = {
    title: t('Vue 的服务端应用与请求隔离', 'Isolating server requests in Vue'),
    markdown: t(
      '服务端为每次请求创建应用，以 `renderToString` 生成正文。浏览器通过 `createSSRApp` 创建相同应用并挂载，触发水合。[1][2]\n\n## 验证边界\n\n交替请求中英文文档，确认模块级共享状态没有让上一位读者的语言设置影响下一位读者。',
      'Create an app for each request and render article HTML with `renderToString`. In the browser, mount the matching app from `createSSRApp` to hydrate it. [1][2]\n\n## Check the boundary\n\nAlternate English and Chinese requests. Check that shared module state cannot carry one reader’s locale into the next request.',
    ),
    sources: [
      { label: 'Vue · Server-Side Rendering', url: 'https://vuejs.org/guide/scaling-up/ssr.html' },
      { label: 'Vue · SSR API', url: 'https://vuejs.org/api/ssr.html' },
    ],
  }
  const svelte: Report = {
    title: t('Svelte 的组件渲染与水合', 'Rendering and hydrating Svelte components'),
    markdown: t(
      '在服务端调用 `svelte/server` 的 `render` 得到页面内容，浏览器再以 `hydrate` 接管目标容器。[1]\n\n## 验证边界\n\n让两端接收同一组标题和目录数据。启用交互后，确认页面只有一份目录，且章节链接仍指向原有标题。',
      'Call `render` from `svelte/server` to produce page content, then use `hydrate` in the browser on the target container. [1]\n\n## Check the boundary\n\nPass matching headings and navigation data to both sides. After hydration, check for a single contents list and links that still point to the original headings.',
    ),
    sources: [
      {
        label: 'Svelte · Imperative component API',
        url: 'https://svelte.dev/docs/svelte/imperative-component-api',
      },
    ],
  }

  const branches = [react, vue, svelte]
  const report: Report = {
    title: t('文档站选型 · 首屏正文与交互', 'Rendering a documentation site'),
    markdown: t(
      `**建议先在现有框架中做一页原型。** 三个项目都能在服务端输出正文，再通过水合启用交互。若团队使用 React 且示例加载较慢，可将示例放入独立的 Suspense 边界，让读者先读正文。[1][2]

## 三条实现路径

| 项目 | 服务端输出 | 浏览器接管 | 首要核对项 |
| --- | --- | --- | --- |
| React | 流式 HTML [1] | hydrateRoot [2] | 正文是否误落入占位区 [3] |
| Vue | renderToString [5] | createSSRApp [4] | 请求间是否共享状态 |
| Svelte | render [6] | hydrate [6] | 两端组件参数是否一致 |

## 原型验收

1. 禁用 JavaScript，打开一篇带代码示例的长文，检查标题、正文和锚点是否完整。
2. 恢复脚本并延迟示例数据，确认正文可读、目录未重复、复制按钮只响应一次。
3. 用两种语言交替请求同一篇文档，核对水合前后的标题与目录。

## 如何读图

图表按项目统计这次调研引用的不同官方链接。Svelte 的同一页涵盖两端 API [6]。引用数量受文档组织方式影响，无法据此推断性能。首屏耗时和脚本体积仍需在同一篇文档上实测。`,
      `**Prototype one page with your current framework.** All three can send article HTML and add interactivity through hydration. For a React site with slow examples, put the examples in a separate Suspense boundary so readers can start with the article. [1][2]

## Implementation paths

| Project | Server | Browser | First check |
| --- | --- | --- | --- |
| React | Stream HTML [1] | hydrateRoot [2] | Article hidden by a fallback [3] |
| Vue | renderToString [5] | createSSRApp [4] | Shared state between requests |
| Svelte | render [6] | hydrate [6] | Matching component props |

## Prototype checks

1. Disable JavaScript. Check headings, article text and anchors on a long page with code examples.
2. Enable scripts and delay example data. Check readability, a single contents list and one response per copy click.
3. Alternate locales and compare headings and navigation before and after hydration.

## Reading the chart

The chart counts distinct official links cited per project. One Svelte page covers both APIs [6]. The counts reflect how docs are organized. Measure load time and script size on identical content before drawing performance conclusions.`,
    ),
    sources: branches.flatMap((r) => r.sources!),
    chart: {
      title: t('各项目引用的官方资料', 'Official references by project'),
      labels: ['React', 'Vue', 'Svelte'],
      values: branches.map((r) => r.sources!.length),
      unit: t('篇', 'sources'),
    },
  }
  return { react, vue, svelte, report }
}

export function paperReports(t: Translate) {
  const abstract = {
    label: 'Vaswani et al. · Attention Is All You Need (2017)',
    url: 'https://arxiv.org/abs/1706.03762',
  }
  const table = {
    label: t('原文表 2 · 英译德 BLEU 列', 'Table 2 · EN-DE BLEU column'),
    url: 'https://arxiv.org/html/1706.03762v7#S6.T2',
  }
  const evidence: Report = {
    title: t('证据摘录 · WMT 2014', 'Evidence notes · WMT 2014'),
    markdown: t(
      '摘要给出英译德成绩 28.4 BLEU [1]。需要比较模型规模时，查阅原文表 2 的 EN-DE 列 [2]。\n\n## 同列数据\n\n- Transformer (base) 为 27.3 BLEU。\n- Transformer (big) 为 28.4 BLEU。\n- 排除 EN-FR 列，避免混合翻译方向。',
      'The abstract reports 28.4 BLEU for English to German [1]. To compare model sizes, consult the EN-DE column in Table 2 [2].\n\n## Matched observations\n\n- Transformer (base) scored 27.3 BLEU.\n- Transformer (big) scored 28.4 BLEU.\n- Exclude EN-FR to keep the translation direction fixed.',
    ),
    sources: [abstract, table],
  }
  const draft: Report = {
    title: t('Transformer 的翻译表现', 'Transformer translation results'),
    markdown: t(
      '大型 Transformer 在机器翻译上表现更好。论文摘要报告了 28.4 BLEU 的成绩。[1]\n\n## 选型启示\n\n对于看重翻译质量的项目，建议优先考虑大型模型。',
      'The larger Transformer performs better in translation. The paper reports 28.4 BLEU in its abstract. [1]\n\n## Model choice\n\nConsider the larger model first for projects that prioritize translation quality.',
    ),
    sources: [abstract],
  }
  const revision: Report = {
    title: t('Transformer 在英译德任务上的分差', 'The Transformer gap on English to German'),
    markdown: t(
      `**大型版高出 1.1 个 BLEU 点。** 这组结果来自 Vaswani 等人在 WMT 2014 英译德任务上的实验。摘要给出大型版成绩 [1]，两个版本的同口径数据见原文表 2 [2]。

## 复核原表

| 模型 | EN-DE BLEU | 相对基础版 |
| --- | ---: | ---: |
| Transformer (base) | 27.3 | 基准 |
| Transformer (big) | 28.4 | +1.1 |

差值按表中公布的精度计算，28.4 − 27.3 = 1.1。

## 结论范围

这里仅比较同一翻译方向。表中分数无法说明其他语种的收益，也无法预测部署延迟。选型前应在目标语料上复测质量、延迟和资源占用。`,
      `**The big model scored 1.1 BLEU points higher.** Vaswani et al. report these results on WMT 2014 English to German. The abstract gives the larger model’s score [1]. Table 2 supplies both scores under the same task [2].

## Check the original table

| Model | EN-DE BLEU | Change vs. base |
| --- | ---: | ---: |
| Transformer (base) | 27.3 | Baseline |
| Transformer (big) | 28.4 | +1.1 |

At the precision reported, 28.4 − 27.3 = 1.1.

## Scope

This comparison covers one translation direction. The scores cannot establish gains for other languages or predict deployment latency. Measure quality, latency and resource use on the intended corpus before choosing a model.`,
    ),
    sources: [abstract, table],
    chart: {
      title: t('WMT 2014 英译德 · 原文表 2', 'WMT 2014 English to German · Table 2'),
      labels: ['Base', 'Big'],
      values: [27.3, 28.4],
      unit: 'BLEU',
    },
  }
  return { evidence, draft, revision }
}

export function complianceReports(t: Translate) {
  const inventory: Report = {
    title: t('Atlas 订阅流程 · 产品事实', 'Atlas signup · Product facts'),
    markdown: t(
      '虚构案例，信息来自输入中的产品说明。\n\n## 已知事实\n\n- 每周向欧盟读者发送邮件。\n- 订阅页收集邮箱和可选昵称。\n- 每封邮件提供退订链接。\n\n## 未提供的材料\n\n缺少表单截图、处理依据记录、退订后的删除规则及服务商信息。',
      'Fictional case based on the supplied product description.\n\n## Known facts\n\n- Weekly emails go to EU readers.\n- The form collects email and an optional nickname.\n- Each email includes an unsubscribe link.\n\n## Missing records\n\nNo form screenshot, lawful-basis record, deletion schedule or service provider details were supplied.',
    ),
    sources: [],
  }
  const sources = [5, 6, 13].map((article) => ({
    label: 'EUR-Lex · GDPR · ' + t('第 ' + article + ' 条', 'Article ' + article),
    url: 'https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng#art_' + article,
  }))
  const rules: Report = {
    title: t('订阅场景涉及的 GDPR 条款', 'GDPR provisions for signup'),
    markdown: t(
      '在 GDPR 适用的前提下，重点核对以下问题。\n\n## 核对范围\n\n- 第 5 条第 1 款 (c)、(e) 项涉及数据最小化与存储期限限制。[1]\n- 第 6 条第 1 款列出个人数据处理的合法性依据。[2]\n- 第 13 条列明直接收集个人数据时应向当事人提供的信息。[3]',
      'If the GDPR applies, examine the following provisions.\n\n## Scope\n\n- Article 5(1)(c) and (e) address data minimisation and storage limitation. [1]\n- Article 6(1) lists grounds for lawful processing. [2]\n- Article 13 addresses information provided when collecting data from the individual. [3]',
    ),
    sources,
  }
  const review: Report = {
    title: t('Atlas 邮件订阅 · 人工核对清单', 'Atlas newsletter · Review checklist'),
    markdown: t(
      `**仅供人工核对。** 退订链接说明读者有退出入口，尚不能据此确认后台是否停止发送或如何处理已有记录。请优先补齐处理依据与删除流程的证据。

## 需补充的材料

| 条款 | 当前材料 | 负责人及待核对问题 |
| --- | --- | --- |
| 第 5 条 [1] | 昵称可选 | 产品负责人能否说明用途？退订后保留哪些字段、保留多久？ |
| 第 6 条 [2] | 每周发送邮件 | 隐私负责人记录了哪项处理依据？有何凭据？ |
| 第 13 条 [3] | 邮件有退订入口 | 设计负责人能否提供提交前的告知文案和截图？ |

## 复核步骤

1. 用测试邮箱走完订阅与退订流程，保留去标识化的页面记录。
2. 将记录与后台停止发送时间、删除规则和告知文案逐项核对。
3. 请负责人判断法规适用性与证据充分性。批准清单只表示接受这份核对材料。`,
      `**For human review only.** The unsubscribe link gives readers a way to opt out. It leaves open when messages stop and what happens to stored records. Prioritize evidence of the lawful basis and deletion process.

## Evidence requests

| Provision | Available evidence | Owner and question |
| --- | --- | --- |
| Article 5 [1] | Optional nickname | Product · What is its purpose? Which fields remain after opt-out and for how long? |
| Article 6 [2] | Weekly messages | Privacy · Which lawful basis is documented? What supports it? |
| Article 13 [3] | Opt-out link in email | Design · Can we see the notice and screen before submission? |

## Follow-up

1. Subscribe and unsubscribe with a test mailbox. Keep de-identified screen records.
2. Check messaging cutoff, deletion rules and signup notices against those records.
3. Ask the reviewer to assess applicability and evidence. Approval accepts this checklist only.`,
    ),
    sources,
  }
  return { inventory, rules, review }
}
