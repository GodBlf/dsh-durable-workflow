import { expect, test } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const preview = pathToFileURL(resolve('dist/preview.html')).href
for (const [width, height] of [
  [1280, 720],
  [1920, 1080],
  [390, 844],
]) {
  for (const lang of ['zh', 'en']) {
    const zh = lang === 'zh'
    test(`offline presentation ${lang} / ${width}`, async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', (err) => errors.push(err.message))
      await page.setViewportSize({ width, height })
      await page.context().setOffline(true)
      await page.goto(preview + '?lang=' + lang + (width === 1920 ? '&dark=1' : ''))
      const snap = async (name: string) => {
        await page.evaluate(() => document.fonts.ready)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
        await page.screenshot({ path: `test-results/${lang}-${width}-${name}.png` })
      }
      const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
      await expect(page.getByText(zh ? '离线演示' : 'Offline demo').first()).toBeVisible()
      await snap('overview')
      await page
        .getByText(zh ? '开源项目深度调研' : 'Open-source research', { exact: true })
        .first()
        .click()
      await expect(
        page.getByText(zh ? 'React 调研' : 'React research', { exact: true }).first(),
      ).toBeVisible()
      await snap('run')
      await click(zh ? '全屏演示' : 'Full screen')
      await click(zh ? '退出全屏' : 'Exit full screen')
      await click(zh ? '查看产物' : 'View artifact')
      await expect(page.getByRole('button', { name: zh ? '全屏阅读' : 'Full screen' })).toBeVisible()
      await snap('report')
      await click(zh ? '各项目引用的官方资料' : 'Official references by project')
      const figure = page.getByRole('figure')
      await expect(figure).toBeInViewport()
      await expect(figure.locator('svg')).toBeVisible()
      await snap('chart')
      await click(zh ? '工作台' : 'Overview')
      await page
        .getByText(zh ? 'AI 论文研究助手' : 'AI paper assistant', { exact: true })
        .first()
        .click()
      await click(zh ? '查看产物' : 'View artifact')
      await click(zh ? '版本对比' : 'Compare versions')
      await snap('compare')
      await click(zh ? '工作台' : 'Overview')
      await page
        .getByText(zh ? '产品合规检查' : 'Product compliance', { exact: true })
        .first()
        .click()
      await click(zh ? '恢复摘要' : 'Recovery')
      await snap('resume')
      expect(errors).toEqual([])
    })
  }
}
