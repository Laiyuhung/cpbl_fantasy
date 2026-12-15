import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

// #271：add-drop 送不存在／格式錯誤的球員 ID 要回 400，不是 500
const { isUuid } = await import('../src/lib/shared/queryInput.js')
const src = fs.readFileSync(new URL('../src/app/api/league/[leagueId]/transaction/add-drop/route.js', import.meta.url), 'utf8')

test('isUuid：只接受 UUID 格式的字串', () => {
  assert.equal(isUuid('00000000-0000-0000-0000-000000000000'), true)
  assert.equal(isUuid('3A742249-C2F5-4FE8-ACF3-5D73C322D481'), true)
  for (const bad of ['', 'abc', null, undefined, 123, {}, '3a742249-c2f5-4fe8-acf3-5d73c322d48', "x' or 1=1"]) assert.equal(isUuid(bad), false, String(bad))
})

test('add-drop：球員編號格式錯誤、查不到要加入／丟棄的球員都回 400，不再用 .single() 讓資料庫錯誤變 500', () => {
  assert.match(src, /!isUuid\(addPlayerId\) \|\| \(dropPlayerId && !isUuid\(dropPlayerId\)\)/)
  assert.match(src, /if \(!addPlayer\) \{[\s\S]{0,120}status: 400/)
  assert.match(src, /if \(!dropPlayerData\) \{[\s\S]{0,120}status: 400/)
  assert.doesNotMatch(src, /\.eq\('player_id', addPlayerId\)\s*\.single\(\)\s*;\s*\n\s*\n\s*const \{ data: addPlayerStatus/)
})
