import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { shareGame, buildShareData, SHARE_TITLE } from '../src/lib/shared/shareGame.js'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const clip = () => { const w = []; return { w, clipboard: { writeText: async (t) => { w.push(t) } } } }

test('buildShareData：網址以網站根目錄結尾（去掉多餘斜線），有標題與說明', () => {
  assert.deepEqual(Object.keys(buildShareData('https://x.test')).sort(), ['text', 'title', 'url'])
  assert.equal(buildShareData('https://x.test///').url, 'https://x.test/')
  assert.equal(buildShareData('https://x.test').title, SHARE_TITLE)
})

test('shareGame：支援系統分享就用它，不複製', async () => {
  const c = clip(); const shared = []
  const r = await shareGame({ origin: 'https://x.test', nav: { ...c, share: async (d) => { shared.push(d) } } })
  assert.equal(r, 'shared'); assert.equal(shared[0].url, 'https://x.test/'); assert.equal(c.w.length, 0)
})

test('shareGame：使用者關掉分享面板（AbortError）→ cancelled，不複製也不報錯', async () => {
  const c = clip()
  const r = await shareGame({ origin: 'https://x.test', nav: { ...c, share: async () => { throw Object.assign(new Error('x'), { name: 'AbortError' }) } } })
  assert.equal(r, 'cancelled'); assert.equal(c.w.length, 0)
})

test('shareGame：分享面板出其他錯誤 → 退回複製連結', async () => {
  const c = clip()
  const r = await shareGame({ origin: 'https://x.test', nav: { ...c, share: async () => { throw new Error('NotAllowedError') } } })
  assert.equal(r, 'copied'); assert.match(c.w[0], /https:\/\/x\.test\/$/)
})

test('shareGame：canShare 說不行、或根本沒有 share（電腦）→ 複製連結；剪貼簿也不行 → failed', async () => {
  const c = clip()
  assert.equal(await shareGame({ origin: 'https://x.test', nav: { ...c, share: async () => { throw new Error('不該被呼叫') }, canShare: () => false } }), 'copied')
  assert.equal(await shareGame({ origin: 'https://x.test', nav: clip() }), 'copied')
  assert.equal(await shareGame({ origin: 'https://x.test', nav: { clipboard: { writeText: async () => { throw new Error('denied') } } } }), 'failed')
})

test('shareGame：電腦（preferSheet=false）即使有 navigator.share 也複製連結，不跳系統視窗', async () => {
  const c = clip()
  const r = await shareGame({ origin: 'https://x.test', preferSheet: false, nav: { ...c, share: async () => { throw new Error('電腦不該叫系統分享') }, canShare: () => true } })
  assert.equal(r, 'copied'); assert.match(c.w[0], /https:\/\/x\.test\/$/)
})

test('按鈕放在側邊欄（桌面與手機抽屜共用）與首頁的社群卡片', () => {
  assert.match(read('src/components/Navbar.js'), /<ShareGameButton rail=\{rail\}/)
  assert.match(read('src/app/home/page.js'), /<ShareGameButton variant="card" \/>/)
})
