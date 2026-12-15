import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

// #96：add-drop 的寫入（持有、名單、丟人、同步、異動紀錄）全部走 add_drop_player 一個資料庫交易
const src = fs.readFileSync(new URL('../src/app/api/league/[leagueId]/transaction/add-drop/route.js', import.meta.url), 'utf8')

test('route 用 add_drop_player，不再自己寫持有／名單／異動紀錄', () => {
  assert.match(src, /rpc\('add_drop_player'/)
  for (const t of ['league_player_ownership', 'league_roster_positions', 'transactions']) {
    const writes = new RegExp(`from\\('${t}'\\)\\s*\\.(insert|upsert|update|delete)\\(`)
    assert.doesNotMatch(src, writes, `${t} 不該在 route 裡寫入`)
  }
  assert.doesNotMatch(src, /syncRosterForward/)
  assert.match(src, /status: result\?\.status \|\| 500/)
})

test('丟人參數：沒丟人時 drop 相關欄位為 null；waiver 才帶解凍日', () => {
  assert.match(src, /p_drop_player_id: plannedDrop \? dropPlayerId : null/)
  assert.match(src, /p_off_waiver: plannedDrop\?\.mode === 'waiver' \? plannedDrop\.offWaiverDate : null/)
})
