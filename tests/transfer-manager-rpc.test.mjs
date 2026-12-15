import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../src/app/api/admin/leagues/[leagueId]/transfer-manager/route.js', import.meta.url), 'utf8')
const post = src.slice(src.indexOf('export async function POST'))

test('transfer-manager POST：寫入全部交給 transfer_league_manager 單一交易（不再逐表更新／手寫補償回滾）', () => {
  assert.ok(post.includes("rpc('transfer_league_manager'"))
  assert.ok(!/\.update\(|\.delete\(|\.insert\(/.test(post), 'route 不該自己寫表')
  assert.ok(!src.includes('rollback'), '不該再有補償回滾')
})

test('transfer-manager POST：副管理員不能轉走副管理員、管理員不能被移轉（在呼叫函式之前擋下）', () => {
  assert.ok(post.indexOf('Co-Commissioner') < post.indexOf("rpc('transfer_league_manager'"))
  assert.ok(post.indexOf("'Commissioner'") < post.indexOf("rpc('transfer_league_manager'"))
})

test('transfer-manager POST：函式回 ok:false 時用函式的 status 與 conflictedTables 回應', () => {
  assert.ok(post.includes('result?.status'))
  assert.ok(post.includes('conflictedTables'))
})
