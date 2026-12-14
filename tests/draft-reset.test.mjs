import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { needsDraftReset, DRAFT_RESET_STATUS } from '../src/lib/shared/draftReset.js'

// #219：「選秀被重置、需要重新設定時間」要看資料（pre-draft、選秀時間被清空、有重置紀錄），不是不存在的 'pre-season'。
test('被重置後的資料狀態：需要重設', () => {
  assert.equal(needsDraftReset({ status: 'pre-draft', liveDraftTime: null, hasResetRecord: true }), true)
  assert.equal(needsDraftReset({ status: 'pre-draft', liveDraftTime: undefined, hasResetRecord: true }), true)
})
test('已經設定了選秀時間、沒有重置紀錄、或不是 pre-draft：不需要', () => {
  assert.equal(needsDraftReset({ status: 'pre-draft', liveDraftTime: '2027-01-01T10:00:00Z', hasResetRecord: true }), false)
  assert.equal(needsDraftReset({ status: 'pre-draft', liveDraftTime: null, hasResetRecord: false }), false)
  for (const st of ['drafting now', 'in season', 'finished', 'post-draft & pre-season', 'pre-season', null]) {
    assert.equal(needsDraftReset({ status: st, liveDraftTime: null, hasResetRecord: true }), false, String(st))
  }
})
test('不能再用 league_status enum 沒有的 \'pre-season\' 判斷（API 與頁面都改用共用的常數）', () => {
  assert.equal(DRAFT_RESET_STATUS, 'pre-draft')
  for (const f of ['src/app/api/league/[leagueId]/draft-reset/route.js', 'src/app/league/[leagueId]/page.js']) {
    const src = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
    assert.ok(!/!==\s*'pre-season'/.test(src), `${f} 還在用 'pre-season' 判斷`)
  }
})
