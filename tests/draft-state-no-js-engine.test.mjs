import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../src/app/api/league/[leagueId]/draft/state/route.js', import.meta.url), 'utf8')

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
