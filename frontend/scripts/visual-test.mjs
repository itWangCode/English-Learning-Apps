import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const outputDir = path.resolve(scriptDir, '..', '..', '.tmp')
const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
})

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  const page = await context.newPage()
  await page.addInitScript(() => window.localStorage.removeItem('voxora-vocabulary'))
  await page.goto('http://127.0.0.1:8001', { waitUntil: 'networkidle' })

  assert.equal(await page.locator('input[aria-label="文稿标题"]').inputValue(), 'Small Steps in Learning')
  assert.equal(await page.locator('.language-control .active').textContent(), 'English US')
  assert.equal(await page.locator('#speed').inputValue(), '0.8')
  assert.equal(await page.locator('.subtitle-mode-control .active').textContent(), '短句')

  const bounds = await page.evaluate(() => {
    const editor = document.querySelector('.editor').getBoundingClientRect()
    const dock = document.querySelector('.audio-dock').getBoundingClientRect()
    return { editorBottom: editor.bottom, dockTop: dock.top }
  })
  assert.ok(bounds.editorBottom <= bounds.dockTop, 'Editor must not overlap the audio dock')

  await page.getByRole('button', { name: '生成情感语音' }).click()
  const playButton = page.locator('.play-button')
  await playButton.waitFor({ timeout: 120000 })
  await playButton.click()
  const playbackMark = page.locator('.playback-reader mark')
  await playbackMark.waitFor({ timeout: 10000 })
  assert.ok((await playbackMark.textContent()).trim().length > 0, 'Current spoken phrase must be highlighted in the editor')
  await page.screenshot({ path: path.join(outputDir, 'voxora-playback-follow.png'), fullPage: false })
  await page.getByRole('button', { name: '暂停' }).click()

  const textarea = page.locator('textarea[aria-label="朗读文字"]')
  await textarea.focus()
  await textarea.evaluate((element) => {
    const start = element.value.lastIndexOf('familiar')
    element.setSelectionRange(start, start + 'familiar'.length)
  })
  await page.keyboard.press('Shift+ArrowRight')
  const selectionToolbar = page.locator('.selection-toolbar')
  await selectionToolbar.waitFor()
  const toolbarBox = await selectionToolbar.boundingBox()
  const editorBox = await page.locator('.editor').boundingBox()
  assert.ok(toolbarBox && editorBox && toolbarBox.x >= editorBox.x && toolbarBox.y >= editorBox.y)
  assert.equal(await page.locator('.selection-speed').inputValue(), '0.75')
  await page.waitForFunction(() => {
    const value = document.querySelector('.selection-copy strong')?.textContent || ''
    return /[\u3400-\u9fff]/.test(value) && !['等待翻译', '正在翻译…', '翻译暂不可用'].includes(value)
  })
  await page.screenshot({ path: path.join(outputDir, 'voxora-selection.png'), fullPage: false })

  await page.getByRole('button', { name: '加入单词本' }).click()
  await page.locator('.word-modal input').first().waitFor()
  assert.equal(await page.locator('.word-modal input').first().inputValue(), 'familiar')
  await page.waitForFunction(() => /[\u3400-\u9fff]/.test(document.querySelector('.word-modal textarea')?.value || ''))
  await page.getByRole('button', { name: '保存单词' }).click()

  await page.getByRole('button', { name: /单词本/ }).click()
  await page.locator('.word-card').waitFor()
  assert.equal(await page.locator('.word-title strong').textContent(), 'familiar')
  await page.getByRole('button', { name: '自动朗读' }).waitFor()
  await page.screenshot({ path: path.join(outputDir, 'voxora-wordbook.png'), fullPage: false })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: /文稿/ }).click()
  const mobileLayout = await page.evaluate(() => ({
    viewport: window.innerWidth,
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
  }))
  assert.ok(mobileLayout.scrollWidth <= mobileLayout.viewport, 'Mobile layout must not overflow horizontally')
  assert.ok(mobileLayout.scrollHeight > 844, 'Mobile layout should provide vertical scrolling')
  await page.screenshot({ path: path.join(outputDir, 'voxora-mobile-interaction.png'), fullPage: false })

  console.log(JSON.stringify({ status: 'passed', bounds, mobileLayout }))
  await context.close()
} finally {
  await browser.close()
}
