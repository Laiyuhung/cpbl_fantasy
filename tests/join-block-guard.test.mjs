import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadRenderer } from './helpers/render-component.mjs'

// #516：加入頁被擋住時（隊伍已滿、已鎖定、已選秀、名額被預留、過了最晚可選日），背景內容不只是看起來被擋住，
// 鍵盤也不能操作：容器加 inert；遮罩是對話框。這裡用 react-dom/server 真的渲染元件驗證屬性（不是比對原始碼字串）；
// 「焦點落點」與「Enter 不會送出請求」要有真的瀏覽器才驗得到，實測指令與結果寫在 PR 描述。
const { render } = await loadRenderer('components/league/JoinBlockGuard.js')

const base = {
  message: '這個聯盟的隊伍名額已滿。',
  onHome: () => {},
  children: 'BACKGROUND_CONTENT',
}

// 取出某個 data-testid 的開始標籤
const tagOf = (html, testid) => {
  const m = html.match(new RegExp(`<[a-z0-9]+[^>]*data-testid="${testid}"[^>]*>`))
  return m ? m[0] : null
}

test('沒有被擋住：背景內容照常、沒有 inert、沒有遮罩', () => {
  const html = render({ ...base, blocked: false })
  const content = tagOf(html, 'join-content')
  assert.ok(content, '背景內容容器要存在')
  assert.doesNotMatch(content, /\binert\b/)
  assert.doesNotMatch(content, /blur-sm|pointer-events-none/)
  assert.match(html, /BACKGROUND_CONTENT/)
  assert.doesNotMatch(html, /role="dialog"/)
  assert.doesNotMatch(html, /目前無法加入/)
})

test('被擋住：背景容器 inert（鍵盤與滑鼠都不能操作），並維持模糊與 pointer-events-none', () => {
  const html = render({ ...base, blocked: true, onBrowse: () => {} })
  const content = tagOf(html, 'join-content')
  assert.match(content, /\binert=""/, 'inert 要輸出成布林屬性 inert=""（React 19）')
  assert.doesNotMatch(content, /inert="true"/)
  assert.match(content, /pointer-events-none/)
  assert.match(content, /blur-sm/)
  assert.match(html, /BACKGROUND_CONTENT/, '內容仍在畫面上（模糊），只是不能操作')
})

test('被擋住：遮罩是對話框（role、aria-modal、aria-labelledby 指到標題），顯示原因與導覽按鈕', () => {
  const html = render({ ...base, blocked: true, onBrowse: () => {} })
  const dialog = tagOf(html, 'join-blocked-dialog')
  assert.match(dialog, /role="dialog"/)
  assert.match(dialog, /aria-modal="true"/)
  const labelledby = dialog.match(/aria-labelledby="([^"]+)"/)?.[1]
  assert.ok(labelledby, '要有 aria-labelledby')
  assert.match(html, new RegExp(`<h2[^>]*id="${labelledby}"[^>]*>目前無法加入</h2>`))
  assert.match(tagOf(html, 'join-blocked-reason'), /data-testid="join-blocked-reason"/)
  assert.match(html, /這個聯盟的隊伍名額已滿。/)
  assert.match(html, /瀏覽公開聯盟/)
  assert.match(html, /回首頁/)
})

test('加入公開聯盟的入口已收掉（onBrowse 為 null）：不顯示「瀏覽公開聯盟」，只有「回首頁」', () => {
  const html = render({ ...base, blocked: true, onBrowse: null })
  assert.doesNotMatch(html, /瀏覽公開聯盟/)
  assert.match(html, /回首頁/)
})

test('加入頁接線：blocked 涵蓋既有原因與賽季截止，由同一個旗標決定 inert、模糊與遮罩', () => {
  const page = readFileSync(new URL('../src/app/league/[leagueId]/join/page.js', import.meta.url), 'utf8')
  assert.match(page, /const blocked = Boolean\(joinBlockedReason \|\| joinBlocked\)/)
  assert.match(page, /<JoinBlockGuard[\s\S]*?blocked=\{blocked\}/)
  assert.match(page, /onBrowse=\{hideJoin \? null : /)
  // 背景容器的模糊、pointer-events-none 與遮罩不能再散落在頁面裡各用各的條件
  assert.doesNotMatch(page, /pointer-events-none/)
  assert.doesNotMatch(page, /joinBlockedReason \|\| joinBlocked\) && \(/)
})
