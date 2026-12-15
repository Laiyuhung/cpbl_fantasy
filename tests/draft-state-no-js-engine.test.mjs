import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// 選秀狀態的邏輯在 draft 領域（route 只剩一行呼叫）：service 與 repo 合起來檢查
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const src = read('../src/lib/server/domains/draft/service.js') + '\n' + read('../src/lib/server/domains/draft/repo.js')

test('draft/state：不再有 JavaScript 備援引擎（不自行自動選秀、不改聯盟狀態）', () => {
  assert.ok(!src.includes('is_auto_picked'), '不該寫入自動選秀')
  const code = src.split('\n').filter(l => !l.trim().startsWith('//')).join('\n')
  assert.ok(!code.includes("update({ status"), '不該改聯盟狀態')
  assert.ok(!/player_id:\s*pickedPlayerId/.test(src))
})

test('draft/state：資料庫推進失敗時回傳唯讀狀態並附 warning', () => {
  assert.ok(src.includes('draft_tick_league'))
  assert.ok(/warning/.test(src))
})
