// #503／#511 手動登錄選秀：草稿驗證規則的兩份實作對照（設計文件 2.6、3.1、3.2）。
// 同一組資料同時餵網站的 validateOfflineDraft（src/lib/shared/offlineDraftRules.js）與資料庫的 _offline_draft_violations（20270180），
// 違規的代碼、對象、訊息與順序必須逐筆相同；格式檢查也對照。
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { seedLeague, seedPlayers } from './pglite-league-fixture.mjs'
import { dbP3, rpc, manualSettings } from './pglite-offline-draft.mjs'
import { validateOfflineDraft, offlineDraftFormatError, OFFLINE_DRAFT_FORMAT_ERROR, OFFLINE_DRAFT_MESSAGES } from '../src/lib/shared/offlineDraftRules.js'

let db, league, P, players, members
const ROUNDS = 3

before(async () => {
  db = await dbP3()
  // 16 位球員：P0～P3 外籍；P4～P13 本土；P14、P15 不可選
  P = await seedPlayers(db, 16, { foreigners: 4, unavailable: 2 })
  league = await seedLeague(db, { teams: 4, settings: manualSettings() })
  const { rows } = await db.query('select player_id, available, identity from player_list')
  players = Object.fromEntries(rows.map((r) => [r.player_id, { available: r.available, identity: r.identity }]))
  members = (await db.query('select manager_id, nickname from league_members where league_id = $1', [league.leagueId])).rows.map((r) => ({ managerId: r.manager_id, nickname: r.nickname }))
})
after(() => db?.close())

async function compare(name, entries, { mode = 'draft', limits = { foreignerActive: 2, foreignerOnTeam: 3 } } = {}) {
  await db.query('update league_settings set foreigner_active_limit = $2, foreigner_on_team_limit = $3 where league_id = $1', [league.leagueId, limits.foreignerActive, limits.foreignerOnTeam])
  const sql = await rpc(db, 'select public._offline_draft_violations($1, $2, $3::jsonb, $4) r', [league.leagueId, ROUNDS, JSON.stringify(entries), mode])
  const js = validateOfflineDraft({ rounds: ROUNDS, members, entries, players, limits, mode })
  assert.deepEqual(sql, js, name)
  return js
}
const M = () => league.members
// 每隊 3 位、不重複、都可選、外籍每隊 1 位的完整名單
const full = () => M().flatMap((m, i) => [P[i], P[4 + 2 * i], P[5 + 2 * i]].map((playerId, s) => ({ managerId: m, slot: s + 1, playerId })))

test('對照：空草稿（儲存通過；送出每隊都還差 3 位）', async () => {
  assert.deepEqual(await compare('空草稿 draft', []), [])
  const v = await compare('空草稿 submit', [], { mode: 'submit' })
  assert.equal(v.length, 4)
  assert.ok(v.every((x) => x.code === 'R9' && x.message.endsWith('還差 3 位')))
})

test('對照：完整而且合法的名單，儲存與送出都通過', async () => {
  const entries = full()
  assert.equal(new Set(entries.map((e) => e.playerId)).size, 12)
  assert.deepEqual(await compare('完整 draft', entries), [])
  assert.deepEqual(await compare('完整 submit', entries, { mode: 'submit' }), [])
})

test('對照：R1 不在聯盟的玩家（R4 的第一位持有人不在聯盟時稱「其他隊」）', async () => {
  const outsider = '00000000-0000-4000-8000-00000000abcd'
  const v = await compare('R1', [{ managerId: outsider, slot: 1, playerId: P[4] }, { managerId: M()[0], slot: 1, playerId: P[4] }])
  assert.deepEqual(v.map((x) => x.code), ['R1', 'R4'])
  assert.equal(v[1].message, OFFLINE_DRAFT_MESSAGES.R4('其他隊'))
})

test('對照：R2 第幾位超出範圍與重複', async () => {
  const v = await compare('R2', [
    { managerId: M()[0], slot: 0, playerId: P[4] },
    { managerId: M()[0], slot: 4, playerId: P[5] },
    { managerId: M()[1], slot: 2, playerId: P[6] },
    { managerId: M()[1], slot: 2, playerId: P[7] },
  ])
  assert.deepEqual(v.map((x) => [x.code, x.slot]).sort(), [['R2', 0], ['R2', 2], ['R2', 4]].sort())
  assert.ok(v.some((x) => x.message === '第 2 位重複登錄'))
  assert.ok(v.some((x) => x.message === '第 4 位超出每隊人數（3）'))
})

test('對照：R3 不可選、available 是 null、不存在的球員都不能登錄', async () => {
  await db.query('update player_list set available = null where player_id = $1', [P[13]])
  players[P[13]] = { ...players[P[13]], available: null }
  try {
    const v = await compare('R3', [
      { managerId: M()[0], slot: 1, playerId: P[14] },
      { managerId: M()[0], slot: 2, playerId: '00000000-0000-4000-8000-0000000fffff' },
      { managerId: M()[0], slot: 3, playerId: P[13] },
    ])
    assert.deepEqual(v.map((x) => x.code), ['R3', 'R3', 'R3'])
  } finally {
    await db.query('update player_list set available = true where player_id = $1', [P[13]])
    players[P[13]] = { ...players[P[13]], available: true }
  }
})

test('對照：R4 同一位球員跨隊、同隊重複（第一次出現的不算違規）', async () => {
  const v = await compare('R4', [
    { managerId: M()[0], slot: 1, playerId: P[4] },
    { managerId: M()[1], slot: 1, playerId: P[4] },
    { managerId: M()[0], slot: 2, playerId: P[4] },
  ])
  assert.deepEqual(v.map((x) => x.code), ['R4', 'R4'])
  assert.ok(v.every((x) => x.message === '這位球員已登錄在 ZZ 隊 1'))
})

test('對照：R5 超過每隊人數', async () => {
  const v = await compare('R5', [1, 2, 3, 3].map((slot, i) => ({ managerId: M()[2], slot, playerId: P[4 + i] })))
  assert.deepEqual(v.map((x) => x.code).sort(), ['R2', 'R5'])
})

test('對照：R6 外籍剛好等於上限通過、超過 1 位拒絕；上限 null 不限制', async () => {
  const two = [{ managerId: M()[0], slot: 1, playerId: P[0] }, { managerId: M()[0], slot: 2, playerId: P[1] }]
  assert.deepEqual(await compare('剛好上限', two), [])
  const three = [...two, { managerId: M()[0], slot: 3, playerId: P[2] }]
  const v = await compare('超過上限', three)
  assert.deepEqual(v.map((x) => x.code), ['R6'])
  assert.equal(v[0].message, 'ZZ 隊 1：外籍球員已達上限（2），不能再選外籍球員')
  assert.deepEqual(await compare('不限', three, { limits: { foreignerActive: null, foreignerOnTeam: null } }), [])
  assert.deepEqual((await compare('上限 0', [two[0]], { limits: { foreignerActive: 0, foreignerOnTeam: null } })).map((x) => x.code), ['R6'])
})

test('對照：R7 名單上限比 Active 上限小（壞資料）時也會觸發', async () => {
  const two = [{ managerId: M()[3], slot: 1, playerId: P[0] }, { managerId: M()[3], slot: 2, playerId: P[1] }]
  const v = await compare('R7', two, { limits: { foreignerActive: 3, foreignerOnTeam: 1 } })
  assert.deepEqual(v.map((x) => x.code), ['R7'])
  assert.equal(v[0].message, 'ZZ 隊 4：外籍球員超過名單上限（1）')
})

test('對照：多種違規混在一起、大寫的 uuid、送出時少人', async () => {
  const entries = [
    { managerId: M()[0].toUpperCase(), slot: 1, playerId: P[0].toUpperCase() },
    { managerId: M()[0], slot: 1, playerId: P[1] },
    { managerId: M()[1], slot: 5, playerId: P[0] },
    { managerId: M()[1], slot: 2, playerId: P[15] },
    { managerId: M()[2], slot: 1, playerId: P[2] },
    { managerId: M()[2], slot: 2, playerId: P[3] },
    { managerId: M()[2], slot: 3, playerId: P[1] },
  ]
  const v = await compare('混合 draft', entries, { limits: { foreignerActive: 1, foreignerOnTeam: 2 } })
  assert.ok(v.length >= 6)
  const s = await compare('混合 submit', entries, { mode: 'submit', limits: { foreignerActive: 1, foreignerOnTeam: 2 } })
  assert.ok(s.some((x) => x.code === 'R9'))
})

test('格式檢查：網站與資料庫的判斷相同', async () => {
  const ok = [{ managerId: M()[0], slot: 1, playerId: P[0] }]
  const bad = [
    'x', {}, null, [null], [1], [[]],
    [{ managerId: 'nope', slot: 1, playerId: P[0] }],
    [{ managerId: M()[0], slot: 1.5, playerId: P[0] }],
    [{ managerId: M()[0], slot: '1', playerId: P[0] }],
    [{ managerId: M()[0], playerId: P[0] }],
    [{ managerId: M()[0], slot: 1 }],
    [{ managerId: M()[0], slot: 1, playerId: 5 }],
    [{ managerId: M()[0], slot: 1e9, playerId: P[0] }],
    Array.from({ length: 1001 }, () => ok[0]),
  ]
  const sqlOk = async (v) => rpc(db, 'select public._offline_draft_entries_ok($1::jsonb) r', [JSON.stringify(v)])
  assert.equal(offlineDraftFormatError(ok), null)
  assert.equal(await sqlOk(ok), true)
  assert.equal(offlineDraftFormatError([]), null)
  assert.equal(await sqlOk([]), true)
  assert.equal(await sqlOk([{ managerId: M()[0], slot: 2.0, playerId: P[0] }]), true, 'JSON 的 2.0 就是整數 2')
  for (const b of bad) {
    assert.equal(offlineDraftFormatError(b), OFFLINE_DRAFT_FORMAT_ERROR, JSON.stringify(b).slice(0, 60))
    assert.equal(await sqlOk(b), false, JSON.stringify(b).slice(0, 60))
  }
})

test('訊息常數與資料庫函式逐字相同', async () => {
  const sql = (await import('node:fs')).readFileSync(new URL('../supabase/migrations/20270180_offline_draft_functions.sql', import.meta.url), 'utf8')
  for (const text of ['這位玩家不在聯盟中', ' 位超出每隊人數（', ' 位重複登錄', '這位球員目前不可選', '這位球員已登錄在 ', '其他隊', ' 超過每隊人數上限（', '：外籍球員已達上限（', '），不能再選外籍球員', '：外籍球員超過名單上限（', ' 還差 ', OFFLINE_DRAFT_FORMAT_ERROR]) {
    assert.ok(sql.includes(text), text)
  }
})
