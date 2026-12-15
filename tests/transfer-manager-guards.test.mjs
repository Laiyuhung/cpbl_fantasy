import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

// #175：副管理員不能把另一位副管理員的隊伍轉走（預覽與正式轉移兩處都要擋）。
const src = fs.readFileSync(new URL('../src/app/api/admin/leagues/[leagueId]/transfer-manager/route.js', import.meta.url), 'utf8')

test('預覽與轉移都檢查：被轉移者是 Co-Commissioner 時，只有 Commissioner 能做', () => {
  const guard = "role === 'Co-Commissioner' && auth.role !== 'Commissioner'"
  assert.equal(src.split(guard).length - 1, 2)
  assert.match(src, /requireLeagueRole\(leagueId\)/) // 權限由共用函式檢查，auth.role 來自它的回傳
})
