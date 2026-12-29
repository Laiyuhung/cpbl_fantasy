import test, { after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb, quiet } from './fake-postgrest.mjs'

// #507 追加規則：過了「最晚可選開始計分日」（今天 > lastOptionDate，沒有往前推 5 天）之後，所有「加入聯盟」的方式都要在伺服器端擋下，
// 網站管理員例外；擋下時不新增成員、也不更動邀請與申請的狀態。
// 2027 賽季：最晚可選日 2027-04-17 → 04-18 起全部擋；04-12（建立與續開的截止日）到 04-17 加入仍然開放。
// 每一條「會新增 league_members」的路徑各有一個測試（路徑 → 把關位置對照在 PR 描述）。
const db = installFakeDb()
after(() => db.restore())
const svc = await import('../src/lib/server/domains/membership/service.js')
const join = await import('../src/lib/server/domains/membership/join.js')
const { inviteCodeFor } = await import('../src/lib/server/inviteCode.js')
const { _clearAdminCache } = await import('../src/lib/server/auth.js')
const { clearTestLeagueCache } = await import('../src/lib/server/testLeagues.js')
const { ApiError } = await import('../src/lib/shared/apiError.js')

const L = '00000000-0000-4000-8000-0000000000a1'
const OLD = '00000000-0000-4000-8000-0000000000a2'
const OWNER = '00000000-0000-4000-8000-0000000000b1'
const U = '00000000-0000-4000-8000-0000000000b2'
const ADMIN = '00000000-0000-4000-8000-0000000000b3'
const INV = '00000000-0000-4000-8000-0000000000c1'
const REQ = '00000000-0000-4000-8000-0000000000d1'
const SEASON_ROWS = Array.from({ length: 24 }, (_, i) => ({
  season: 2027, week_id: i + 1, label: '2027', kind: 'matchup',
  week_start: new Date(Date.UTC(2027, 2, 27) + i * 7 * 86400000).toISOString().slice(0, 10),
}))
const BEFORE = '2027-04-11' // 截止前
const CUTOFF = '2027-04-12' // 建立／續開截止日（加入仍開放）
const LAST = '2027-04-17' // 最晚可選日當天（加入仍開放）
const AFTER = '2027-04-18' // 過了最晚可選日（加入全部擋）

const settingsRow = (extra = {}) => ({
  league_id: L, league_name: 'ZZ測試盟', max_teams: 6, make_league_publicly_viewable: 'Yes', public_join_requires_approval: 'No',
  invite_permissions: 'Commissioner Only', renewed_from: null, scoring_type: 'Head-to-Head', ...extra,
})
const pendingInvite = () => ({ id: INV, league_id: L, manager_id: U, invited_by: OWNER, status: 'pending', created_at: '2027-04-01T00:00:00Z', decided_at: null })

function world(extra = {}) {
  _clearAdminCache()
  clearTestLeagueCache()
  db.calls.length = 0
  db.writeRows = {}
  db.rpc = { join_league: () => ({ ok: true }) }
  db.tables = {
    schedule_week: SEASON_ROWS,
    test_league: [],
    admin: [],
    league_statuses: [{ league_id: L, status: 'pre-draft' }],
    league_finalized_status: [],
    league_settings: [settingsRow()],
    league_members: [{ league_id: L, manager_id: OWNER, role: 'Commissioner', nickname: 'ZZ主委' }],
    league_invites: [],
    league_join_requests: [],
    managers: [
      { manager_id: OWNER, name: 'ZZ主委' }, { manager_id: U, name: 'ZZ玩家' }, { manager_id: ADMIN, name: 'ZZ站長' },
    ],
    ...extra,
  }
}
const writes = () => db.calls.filter((c) => c.method !== 'GET' && c.method !== 'HEAD')
const touched = (...tables) => writes().filter((c) => tables.includes(c.table))

// 在指定的台灣日期（中午）執行；邀請碼也用同一天算
async function on(day, fn) {
  mock.timers.enable({ apis: ['Date'], now: new Date(`${day}T04:00:00Z`) })
  try { return await fn() } finally { mock.timers.reset() }
}

const closedError = (e) => e instanceof ApiError && e.status === 403 && e.extra?.reason === 'season-closed' && /已停止加入聯盟/.test(e.message)

// ── 每一條會新增成員（或讓人更接近成為成員）的路徑 ──
// run(day)：在該日期呼叫；allowedOk(r)：開放時的預期結果；blockedWrites：被擋時不能出現的寫入表
const PATHS = [
  {
    name: '公開加入（直接加入）→ joinLeague',
    setup: () => world(),
    run: () => svc.joinLeague(L, U, { expect_approval: false }),
    allowedOk: (r) => r.message === '成功加入聯盟',
  },
  {
    name: '公開加入但需要核准（送出申請）→ joinLeague',
    setup: () => world({ league_settings: [settingsRow({ public_join_requires_approval: 'Yes' })] }),
    run: () => svc.joinLeague(L, U, { expect_approval: true }),
    allowedOk: (r) => r.pending === true,
  },
  {
    name: '邀請連結／邀請碼 → joinLeague（code）',
    setup: () => world({ league_settings: [settingsRow({ make_league_publicly_viewable: 'No' })] }),
    run: () => svc.joinLeague(L, U, { code: inviteCodeFor(L), expect_approval: false }),
    allowedOk: (r) => r.message === '成功加入聯盟',
  },
  {
    name: '管理員寄出的邀請（掛著待處理邀請的人直接加入）→ joinLeague',
    setup: () => world({ league_settings: [settingsRow({ make_league_publicly_viewable: 'No' })], league_invites: [pendingInvite()] }),
    run: () => svc.joinLeague(L, U, {}),
    allowedOk: (r) => r.message === '成功加入聯盟',
  },
  {
    name: '專屬邀請頁接受邀請 → respondToMyInvite',
    setup: () => world({ league_invites: [pendingInvite()] }),
    run: () => svc.respondToMyInvite(INV, U, 'accept'),
    allowedOk: (r) => r.accepted === true,
  },
  {
    name: '管理員核准加入申請 → decideJoinRequest(approve)',
    setup: () => {
      world({ league_join_requests: [{ id: REQ, league_id: L, manager_id: U, status: 'pending' }] })
      db.writeRows = { league_join_requests: [{ id: REQ }] }
    },
    run: () => svc.decideJoinRequest(L, OWNER, { request_id: REQ, action: 'approve' }),
    allowedOk: (r) => r.action === 'approve',
  },
  {
    name: '最後一道：insertLeagueMember（所有新增成員的唯一出口）',
    setup: () => world(),
    run: () => join.insertLeagueMember(L, U),
    allowedOk: () => true,
  },
  {
    name: '管理員用信箱或 ID 邀請 → manageInvites(invite_by)',
    setup: () => world(),
    run: () => svc.manageInvites(L, OWNER, { action: 'invite_by', identifier: U }),
    allowedOk: (r) => r.invited === 1,
  },
  {
    name: '續開聯盟的原玩家邀請 → manageInvites(invite)',
    setup: () => world({
      league_settings: [settingsRow({ renewed_from: OLD })],
      league_members: [
        { league_id: L, manager_id: OWNER, role: 'Commissioner', nickname: 'ZZ主委' },
        { league_id: OLD, manager_id: OWNER, role: 'Commissioner', nickname: 'ZZ主委' },
        { league_id: OLD, manager_id: U, role: 'Manager', nickname: 'ZZ玩家' },
      ],
    }),
    run: () => svc.manageInvites(L, OWNER, { action: 'invite', manager_ids: [U] }),
    allowedOk: (r) => r.invited === 1,
  },
]

for (const p of PATHS) {
  test(`加入路徑｜${p.name}：截止日到最晚可選日當天仍開放；過了最晚可選日擋下（403 season-closed），不新增成員也不動邀請與申請`, async () => {
    for (const day of [BEFORE, CUTOFF, LAST]) {
      p.setup()
      const r = await on(day, () => quiet(p.run))
      assert.ok(p.allowedOk(r), `${day} 應該開放：${JSON.stringify(r)}`)
    }
    p.setup()
    await on(AFTER, async () => {
      await assert.rejects(() => quiet(p.run), closedError)
    })
    assert.deepEqual(writes(), [], `${AFTER} 被擋時不能有任何寫入（成員、邀請、申請都不變）`)
  })

  test(`加入路徑｜${p.name}：網站管理員不受限`, async () => {
    // 做這件事的人是網站管理員：加入者本人、核准的管理員或發邀請的管理員
    p.setup()
    const actor = p.name.includes('decideJoinRequest') || p.name.includes('manageInvites') ? OWNER : U
    db.tables.admin = [{ manager_id: actor }]
    const r = await on(AFTER, () => quiet(p.run))
    assert.ok(p.allowedOk(r), `${AFTER} 網站管理員應該放行：${JSON.stringify(r)}`)
  })
}

test('管理員寄出的邀請（提醒）→ manageInvites(remind)：過了最晚可選日擋下，不寫入', async () => {
  world({ league_invites: [pendingInvite()] })
  await on(AFTER, async () => {
    await assert.rejects(() => quiet(() => svc.manageInvites(L, OWNER, { action: 'remind', invite_id: INV })), closedError)
  })
  assert.deepEqual(writes(), [])
})

// #514：網站管理員做的事不受賽季截止限制。這兩個測試固定 service.js 裡 remind 與 getMyInvite 的 actorId 有傳進
// checkLeagueJoinable（actorId 變成 null 時管理員會被當成一般玩家擋下）。
test('網站管理員提醒邀請 → manageInvites(remind)：過了最晚可選日仍成功（一般管理員被擋、管理員放行）', async () => {
  world({ league_invites: [pendingInvite()] })
  db.tables.admin = [{ manager_id: ADMIN }]
  db.rpc.notify_one = () => null
  const r = await on(AFTER, () => quiet(() => svc.manageInvites(L, ADMIN, { action: 'remind', invite_id: INV })))
  assert.equal(typeof r.delivered, 'boolean', `應該走完提醒流程：${JSON.stringify(r)}`)
  assert.ok(db.calls.some((c) => c.table === 'notify_one'), '網站管理員的提醒要真的送出通知')
  // 對照：同一個情境，聯盟主委（不是網站管理員）被擋
  world({ league_invites: [pendingInvite()] })
  await on(AFTER, async () => {
    await assert.rejects(() => quiet(() => svc.manageInvites(L, OWNER, { action: 'remind', invite_id: INV })), closedError)
  })
})

test('網站管理員看自己的邀請頁 getMyInvite：過了最晚可選日 blocked_reason 是空的；一般玩家有「已停止加入聯盟」', async () => {
  const adminInvite = { ...pendingInvite(), manager_id: ADMIN }
  world({ league_invites: [adminInvite] })
  db.tables.admin = [{ manager_id: ADMIN }]
  const asAdmin = await on(AFTER, () => svc.getMyInvite(INV, ADMIN))
  assert.equal(asAdmin.blocked_reason, '', `網站管理員不受賽季截止限制：${JSON.stringify(asAdmin)}`)
  world({ league_invites: [pendingInvite()] })
  const asPlayer = await on(AFTER, () => svc.getMyInvite(INV, U))
  assert.match(asPlayer.blocked_reason, /本賽季已停止加入聯盟/)
})

test('邀請頁 getMyInvite：過了最晚可選日 blocked_reason 寫明已停止加入；之前沒有', async () => {
  world({ league_invites: [pendingInvite()] })
  const before = await on(LAST, () => svc.getMyInvite(INV, U))
  assert.equal(before.blocked_reason, '')
  const after = await on(AFTER, () => svc.getMyInvite(INV, U))
  assert.match(after.blocked_reason, /本賽季已停止加入聯盟/)
})

test('不屬於「加入」、不擋：婉拒邀請、拒絕申請、已是成員的人操作、待審申請維持待審', async () => {
  world({ league_invites: [pendingInvite()], league_join_requests: [{ id: REQ, league_id: L, manager_id: U, status: 'pending' }] })
  db.writeRows = { league_invites: [{ id: INV }], league_join_requests: [{ id: REQ }] }
  await on(AFTER, async () => {
    assert.deepEqual(await svc.respondToMyInvite(INV, U, 'decline'), { declined: true })
    assert.deepEqual(await svc.decideJoinRequest(L, OWNER, { request_id: REQ, action: 'reject' }), { action: 'reject' })
    await svc.listJoinRequests(L) // 背景整理不會把待審申請改成「已拒絕」
    await svc.getJoinStatus(L, U, '')
  })
  const rejectedBySettle = db.calls.filter((c) => c.table === 'league_join_requests' && c.method === 'PATCH' && c.body?.status === 'rejected')
  assert.equal(rejectedBySettle.length, 1, '只有管理員自己按下的那一次「拒絕」，背景整理沒有再把申請改成已拒絕')
})

test('核准申請被擋時申請維持待審（沒有先搶下再還原：不會有任何 PATCH）', async () => {
  world({ league_join_requests: [{ id: REQ, league_id: L, manager_id: U, status: 'pending' }] })
  db.writeRows = { league_join_requests: [{ id: REQ }] }
  await on(AFTER, async () => {
    await assert.rejects(() => quiet(() => svc.decideJoinRequest(L, OWNER, { request_id: REQ, action: 'approve' })), closedError)
  })
  assert.deepEqual(touched('league_join_requests', 'league_invites', 'join_league'), [])
})

test('既有限制仍優先：已選秀的聯盟顯示「已經選秀完成」而不是已停止加入；沒有可選開始計分日時不擋加入', async () => {
  world({ league_statuses: [{ league_id: L, status: 'in season' }] })
  await on(AFTER, async () => {
    await assert.rejects(() => quiet(() => svc.joinLeague(L, U, {})), (e) => e.status === 400 && /選秀完成/.test(e.message))
  })
  world({ schedule_week: [] })
  const r = await on(AFTER, () => quiet(() => svc.joinLeague(L, U, { expect_approval: false })))
  assert.equal(r.message, '成功加入聯盟', '賽季週次表還沒建時不知道賽季，不擋加入')
})

test('讀取賽季日期失敗：加入回 500，不放行', async () => {
  world({ schedule_week: 'ERROR' })
  await on(LAST, async () => {
    await assert.rejects(() => quiet(() => svc.joinLeague(L, U, {})), (e) => e instanceof ApiError && e.status === 500 && /無法確認是否開放加入聯盟/.test(e.message))
  })
  assert.deepEqual(writes(), [])
})

test('已過最晚可選日且查管理員失敗：500，不放行', async () => {
  world({ admin: 'ERROR' })
  await on(AFTER, async () => {
    await assert.rejects(() => quiet(() => svc.joinLeague(L, U, {})), (e) => e instanceof ApiError && e.status === 500)
  })
})

test('下一賽季的週次建好後自動恢復開放（最晚可選日在未來）', async () => {
  const next = Array.from({ length: 24 }, (_, i) => ({
    season: 2028, week_id: 100 + i, label: '2028', kind: 'matchup',
    week_start: new Date(Date.UTC(2028, 2, 25) + i * 7 * 86400000).toISOString().slice(0, 10),
  }))
  world({ schedule_week: [...SEASON_ROWS, ...next] })
  const r = await on(AFTER, () => quiet(() => svc.joinLeague(L, U, { expect_approval: false })))
  assert.equal(r.message, '成功加入聯盟')
})
