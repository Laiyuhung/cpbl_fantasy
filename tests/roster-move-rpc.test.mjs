import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

// #104：名單移動的寫入（交換＋往後同步）走 roster_move 一個資料庫交易
const src = fs.readFileSync(new URL('../src/app/api/league/[leagueId]/roster/move/route.js', import.meta.url), 'utf8')

test('route 用 roster_move，不再自己 update 或呼叫 syncRosterForward', () => {
  assert.match(src, /rpc\('roster_move'/)
  assert.doesNotMatch(src, /\.update\(/)
  assert.doesNotMatch(src, /syncRosterForward/)
  assert.match(src, /moveError\.code === 'P0001'[\s\S]{0,200}status: 409/)
})
