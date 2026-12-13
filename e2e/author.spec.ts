import { expect, test } from '@playwright/test'
import { build } from 'esbuild'

// A clean Web workspace for checking the actual editor and library at presentation sizes.
// All execution checks use the packaged dsh host in test:host.
let js: string, css: string
test.beforeAll(async () => {
  const bundle = await build({
    stdin: {
      loader: 'tsx',
      resolveDir: process.cwd(),
      contents: `
   import React from 'react'
   import { createRoot } from 'react-dom/client'
   import { App } from './src/ui/App'
   import { defaults } from './src/model'
   const data={definitions:[],runs:[],limits:defaults}
   const gateway={
    read:async()=>structuredClone(data),
    send:async a=>{
      if(a.type!=='save')throw Error('This fixture only supports editing')
      const definition={...a.draft,id:'saved',version:1,createdAt:Date.now()}
      data.definitions.push(definition)
      return {definition}
    }
   }
   createRoot(document.getElementById('app')).render(<App lang={document.documentElement.lang} dark={matchMedia('(prefers-color-scheme: dark)').matches} gateway={gateway} sessions={[]}/>)
 `,
    },
    write: false,
    bundle: true,
    platform: 'browser',
    outfile: 'entry.js',
    minify: true,
  })
  js = bundle.outputFiles.find((f) => f.path.endsWith('.js'))!.text
  css = bundle.outputFiles.find((f) => f.path.endsWith('.css'))!.text
})
for (const [width, height] of [
  [1280, 720],
  [1920, 1080],
  [390, 844],
]) {
  for (const lang of ['zh', 'en']) {
    const zh = lang === 'zh'
    test(`edit and search ${lang} / ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme: width === 1920 ? 'dark' : 'light' })
      await page.setContent(
        `<!doctype html><html lang="${lang}"><body style="margin:0"><div id="app" style="height:100vh"></div></body></html>`,
      )
      await page.addStyleTag({ content: css })
      await page.addScriptTag({ content: js })
      const name = zh ? '开源项目深度调研' : 'Open-source research'
      await page.getByText(name, { exact: true }).click()
      await expect(page.getByLabel(zh ? '工作流名称' : 'Workflow name')).toHaveValue(name)
      await expect(page.getByLabel(zh ? '输入参数' : 'Inputs', { exact: true })).toBeAttached()
      const script = page.getByLabel(zh ? '阶段脚本' : 'Stage script', { exact: true })
      await expect(script).toBeInViewport()
      expect((await script.boundingBox())!.width).toBeGreaterThan(180)
      if (width > 600)
        await expect(page.getByLabel(zh ? '输入参数' : 'Inputs', { exact: true })).toBeInViewport()
      const shot = async (kind: string) =>
        page.screenshot({ path: `test-results/${lang}-${width}-${kind}.png` })
      await shot('editor')
      await page.getByRole('button', { name: zh ? '保存草稿' : 'Save draft' }).click()
      await page.getByPlaceholder(zh ? '搜索工作流' : 'Search workflows').fill(name)
      await expect(page.getByText('v1', { exact: true })).toBeVisible()
      await shot('library')
    })
  }
}
