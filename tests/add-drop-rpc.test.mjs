import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

// #96：add-drop 的寫入（持有、名單、丟人、同步、異動紀錄）全部走 add_drop_player 一個資料庫交易
// 流程在 roster 領域的 addDrop.js（#315），查表與 rpc 呼叫都在 repo.js
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8')
const src = read('../src/lib/server/domains/roster/addDrop.js')
const repoSrc = read('../src/lib/server/domains/roster/repo.js')

test('route 用 add_drop_player，不再自己寫持有／名單／異動紀錄', () => {
  assert.match(repoSrc, /rpc\('add_drop_player'/)
  assert.match(src, /repo\.addDropPlayerRpc\(/)
  // 流程本身不直接查表，也不自己寫入或同步
  assert.doesNotMatch(src, /\.from\(|\.rpc\(|supabaseAdmin/)
  assert.doesNotMatch(src, /syncRosterForward/)
  assert.match(src, /status: result\?\.status \|\| 500/)
})

test('丟人參數：沒丟人時 drop 相關欄位為 null；waiver 才帶解凍日', () => {
  assert.match(src, /p_drop_player_id: plannedDrop \? dropPlayerId : null/)
  assert.match(src, /p_off_waiver: plannedDrop\?\.mode === 'waiver' \? plannedDrop\.offWaiverDate : null/)
})
