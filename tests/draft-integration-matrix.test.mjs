// #503／#511 整合驗收（PR 5）：即時選秀／手動登錄 × S型／順序／盟主決定 × 盟主有排／沒排 × 手動按／自動產生，
// 各跑一遍完整流程（產生籤表 → 選完 → 完成選秀 → post-draft & pre-season），檢查共同的不變量，
// 並確認「同一份名單用即時選秀與手動登錄走完，之後的狀態完全相同」。PGlite 上照原樣執行 migration，只用假資料。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedLeague, seedPlayers } from './pglite-league-fixture.mjs'
import { dbP3, rpc, manualSettings } from './pglite-offline-draft.mjs'

const ROUNDS = 3
const TEAMS = 4
const liveSettings = (extra = {}) => manualSettings({
  draft_type: 'Live Draft', live_draft_time: new Date(Date.now() + 3 * 3600_000).toISOString(), live_draft_pick_time: '1 Minute', ...extra,
})

/** 第 1 輪順序 order 與順位方式 → 整份序列（網站端算好後交給 draft_init／offline_draft_start） */
const sequenceFor = (type, order, rounds = ROUNDS) => Array.from({ length: rounds }, (_, r) => (type === 'linear' || r % 2 === 0 ? order : [...order].reverse())).flat()
// 每隊的名單：第 k 順位的人（每隊 1 位外籍，剛好在外籍上限 2 之內；P14、P15 不可選）
const rosterOf = (P, i) => [P[i], P[4 + 2 * i], P[5 + 2 * i]]

async function world(db) { return { P: await seedPlayers(db, 16, { foreigners: 4, unavailable: 2 }) } }
const league = (db, settings) => seedLeague(db, { teams: TEAMS, weeks: 3, settings })
const picksOf = async (db, id) => (await db.query('select round_number, pick_number, manager_id, player_id from draft_picks where league_id = $1 order by pick_number', [id])).rows
const statusOf = async (db, id) => (await db.query('select status::text s from league_statuses where league_id = $1', [id])).rows[0].s

/** 通用不變量：每隊人數相同、每輪每隊恰好一次、沒有重複球員、完成後的狀態 */
async function assertDone(db, l, expectedSeq = null) {
  const picks = await picksOf(db, l.leagueId)
  assert.equal(picks.length, TEAMS * ROUNDS)
  for (let r = 1; r <= ROUNDS; r++) {
    assert.deepEqual(picks.filter((p) => p.round_number === r).map((p) => p.manager_id).sort(), [...l.members].sort(), `第 ${r} 輪每隊恰好一次`)
  }
  for (const m of l.members) assert.equal(picks.filter((p) => p.manager_id === m).length, ROUNDS)
  assert.ok(picks.every((p) => p.player_id))
  assert.equal(new Set(picks.map((p) => p.player_id)).size, picks.length, '沒有重複球員')
  if (expectedSeq) assert.deepEqual(picks.map((p) => p.manager_id), expectedSeq, '籤表序列')
  assert.equal(await statusOf(db, l.leagueId), 'post-draft & pre-season')
  const own = (await db.query(`select manager_id, count(*)::int n from league_player_ownership where league_id = $1 and status = 'On Team' group by manager_id`, [l.leagueId])).rows
  assert.equal(own.length, TEAMS); assert.ok(own.every((o) => o.n === ROUNDS))
  assert.equal((await db.query('select count(*)::int n from waiver_priority where league_id = $1', [l.leagueId])).rows[0].n, TEAMS)
  const fo = (await db.query(`select o.manager_id, count(*)::int n from league_player_ownership o join player_list p using (player_id) where o.league_id = $1 and p.identity = 'foreigner' group by o.manager_id`, [l.leagueId])).rows
  assert.ok(fo.every((f) => f.n <= 2), '外籍不超過上限')
}

/** 即時選秀：產生籤表（draft_init）→ 依序輪流 draft_make_pick → 完成選秀 */
async function runLive(db, l, P, { order, type, reorder = null }) {
  const seq = type === 'linear' ? sequenceFor('linear', order) : null
  const init = await rpc(db, 'select public.draft_init($1, $2, $3::uuid[], $4::uuid[]) r', [l.leagueId, ROUNDS, order, seq])
  assert.equal(init.ok ?? true, true)
  if (reorder) assert.equal((await rpc(db, 'select public.draft_reorder($1, $2::uuid[]) r', [l.leagueId, reorder])).ok, true)
  await playLive(db, l, P)
}
async function playLive(db, l, P) {
  const idx = new Map(l.members.map((m, i) => [m, i]))
  const used = new Map(l.members.map((m) => [m, 0]))
  for (;;) {
    const cur = (await db.query('select manager_id from draft_picks where league_id = $1 and player_id is null order by pick_number limit 1', [l.leagueId])).rows[0]
    if (!cur) break
    const k = used.get(cur.manager_id); used.set(cur.manager_id, k + 1)
    const r = await rpc(db, 'select public.draft_make_pick($1, $2, $3) r', [l.leagueId, cur.manager_id, rosterOf(P, idx.get(cur.manager_id))[k]])
    assert.equal(r.ok, true, JSON.stringify(r))
  }
  const fin = await rpc(db, 'select public.finish_draft_for_league($1) r', [l.leagueId])
  assert.equal(fin.ok ?? true, true, JSON.stringify(fin))
}

/** 手動登錄：offline_draft_start → save → submit（完成選秀在同一個交易） */
async function runManual(db, l, P, { order, type, reorder = null }) {
  const seq = type === 'linear' ? sequenceFor('linear', order) : null
  const st = await rpc(db, 'select public.offline_draft_start($1, $2, $3::uuid[], $4::uuid[]) r', [l.leagueId, l.commissioner, order, seq])
  assert.equal(st.ok, true, JSON.stringify(st))
  const picks = await picksOf(db, l.leagueId)
  const idx = new Map(l.members.map((m, i) => [m, i]))
  const slot = new Map(l.members.map((m) => [m, 0]))
  const entries = picks.map((p) => { const k = slot.get(p.manager_id); slot.set(p.manager_id, k + 1); return { managerId: p.manager_id, slot: k + 1, playerId: rosterOf(P, idx.get(p.manager_id))[k] } })
  const sv = await rpc(db, 'select public.offline_draft_save($1, $2, $3, $4, $5::jsonb) r', [l.leagueId, l.commissioner, st.draftId, st.revision, JSON.stringify(entries)])
  assert.equal(sv.ok, true, JSON.stringify(sv))
  let revision = sv.revision
  if (reorder) {
    // 盟主在草稿期間改排順位：實際呼叫 draft_reorder，之後才送出
    const ro = await rpc(db, 'select public.draft_reorder($1, $2::uuid[]) r', [l.leagueId, reorder])
    assert.equal(ro.ok, true, JSON.stringify(ro))
    assert.ok((await db.query('select draft_order_decided_at d from league_settings where league_id = $1', [l.leagueId])).rows[0].d, '盟主排過要記錄時間')
    revision = (await rpc(db, 'select public.offline_draft_save($1, $2, $3, $4, $5::jsonb) r', [l.leagueId, l.commissioner, st.draftId, revision, JSON.stringify(entries)])).revision ?? revision
  }
  const sm = await rpc(db, 'select public.offline_draft_submit($1, $2, $3, $4) r', [l.leagueId, l.commissioner, st.draftId, revision])
  assert.equal(sm.ok, true, JSON.stringify(sm))
}

const TYPES = ['snake', 'linear', 'commissioner']

for (const type of TYPES) {
  for (const mode of ['live', 'manual']) {
    for (const arranged of type === 'commissioner' ? [false, true] : [false]) {
      const label = `${mode === 'live' ? '即時選秀' : '手動登錄'}／${{ snake: 'S型', linear: '順序', commissioner: '盟主決定' }[type]}${type === 'commissioner' ? (arranged ? '（盟主有排）' : '（盟主沒排＝S型）') : ''}：手動按產生籤表，完整流程`
      test(label, async () => {
        const db = await dbP3(); const { P } = await world(db)
        const l = await league(db, (mode === 'live' ? liveSettings : manualSettings)({ draft_order_type: type }))
        const base = l.members
        const order = arranged ? [...base].reverse() : base
        const shapeType = type === 'linear' ? 'linear' : 'snake'
        if (mode === 'live') await runLive(db, l, P, { order: arranged ? base : order, type, reorder: arranged ? order : null })
        else await runManual(db, l, P, { order: base, type, reorder: arranged ? order : null })
        await assertDone(db, l, sequenceFor(shapeType, order))
        const decided = (await db.query('select draft_order_decided_at d from league_settings where league_id = $1', [l.leagueId])).rows[0].d
        if (mode === 'live' && arranged) assert.ok(decided, '盟主排過要記錄時間')
        await db.close()
      })
    }
  }
}

test('自動產生（即時選秀）：S型／順序／盟主決定（沒排）的籤表形狀正確，基準順序不依加入時間固定；盟主事後可以排', async () => {
  const db = await dbP3(); const { P } = await world(db)
  // 第 1 順位的人在「加入順序」中的索引：若改成依加入時間排，永遠是 0
  const firstIdx = new Set()
  for (const type of TYPES) {
    for (let n = 0; n < 10; n++) {
      const l = await league(db, liveSettings({ draft_order_type: type }))
      await db.query('select public.auto_generate_draft_picks()')
      const picks = await picksOf(db, l.leagueId)
      assert.equal(picks.length, TEAMS * ROUNDS, `${type} 自動產生的籤表張數`)
      const base = picks.slice(0, TEAMS).map((p) => p.manager_id)
      assert.deepEqual([...base].sort(), [...l.members].sort())
      assert.deepEqual(picks.map((p) => p.manager_id), sequenceFor(type === 'linear' ? 'linear' : 'snake', base), `${type} 形狀`)
      firstIdx.add(l.members.indexOf(base[0]))
      if (type === 'commissioner' && n === 0) {
        // 盟主事後排順序：沿用同一份籤表，順序改成盟主排的，之後照樣完成選秀
        const mine = [...l.members].reverse()
        assert.equal((await rpc(db, 'select public.draft_reorder($1, $2::uuid[]) r', [l.leagueId, mine])).ok, true)
        await playLive(db, l, P)
        await assertDone(db, l, sequenceFor('snake', mine))
        assert.ok((await db.query('select draft_order_decided_at d from league_settings where league_id = $1', [l.leagueId])).rows[0].d)
      }
    }
  }
  assert.ok(firstIdx.size > 1, '第 1 順位不是固定加入順序的同一個人（不再依加入時間）')
  await db.close()
})

test('結果一致性：同一份名單用即時選秀與手動登錄走完，籤表、持有、waiver 順位與狀態完全相同（S型與順序各一次）', async () => {
  for (const type of ['snake', 'linear']) {
    const db = await dbP3(); const { P } = await world(db)
    const a = await league(db, liveSettings({ draft_order_type: type }))
    const b = await league(db, manualSettings({ draft_order_type: type }))
    const norm = (l, m) => l.members.indexOf(m)
    await runLive(db, a, P, { order: a.members, type })
    await runManual(db, b, P, { order: b.members, type })
    await assertDone(db, a); await assertDone(db, b)
    const matchupShape = async (l) => {
      const rows = (await db.query('select week_number w, manager_id_a a, manager_id_b b from league_matchups where league_id = $1', [l.leagueId])).rows
      const perWeek = [1, 2, 3].map((w) => rows.filter((r) => r.w === w).flatMap((r) => [r.a, r.b]).sort().join())
      assert.deepEqual(perWeek, [1, 2, 3].map(() => [...l.members].sort().join()), '每週每隊恰好一場')
      assert.equal(new Set(rows.map((r) => [r.a, r.b].sort().join())).size, 6, '整季每對剛好交手一次')
      return 'ok'
    }
    const snap = async (l) => ({
      picks: (await picksOf(db, l.leagueId)).map((p) => [p.round_number, p.pick_number, norm(l, p.manager_id), p.player_id]),
      own: (await db.query(`select manager_id, player_id, status::text s from league_player_ownership where league_id = $1`, [l.leagueId])).rows.map((o) => [norm(l, o.manager_id), o.player_id, o.s]).sort((x, y) => `${x}`.localeCompare(`${y}`)),
      waiver: (await db.query('select manager_id from waiver_priority where league_id = $1 order by rank', [l.leagueId])).rows.map((w) => norm(l, w.manager_id)),
      status: await statusOf(db, l.leagueId),
      // 對戰配對由完成選秀時隨機產生（設計如此），所以比較結構：每週每隊恰好一場、整季每對剛好交手一次
      matchups: await matchupShape(l),
    })
    assert.deepEqual(await snap(b), await snap(a), `${type}：兩種方式的結果一致`)
    await db.close()
  }
})

test('外籍規則邊界：剛好等於上限可以、超過一人被拒；即時選秀與手動登錄行為一致', async () => {
  const db = await dbP3(); const { P } = await world(db)
  const live = await league(db, liveSettings({ foreigner_active_limit: 1 }))
  const man = await league(db, manualSettings({ foreigner_active_limit: 1 }))
  // 即時：第 1 隊選第 1 位外籍 OK，第 2 位外籍（第 2 輪）被拒
  await rpc(db, 'select public.draft_init($1, $2, $3::uuid[], null) r', [live.leagueId, ROUNDS, live.members])
  const m0 = live.members[0]
  assert.equal((await rpc(db, 'select public.draft_make_pick($1, $2, $3) r', [live.leagueId, m0, P[0]])).ok, true)
  for (const m of live.members.slice(1)) assert.equal((await rpc(db, 'select public.draft_make_pick($1, $2, $3) r', [live.leagueId, m, P[5 + live.members.indexOf(m)]])).ok, true)
  for (const m of [...live.members].reverse().slice(0, 3)) await rpc(db, 'select public.draft_make_pick($1, $2, $3) r', [live.leagueId, m, P[8 + live.members.indexOf(m)]])
  const over = await rpc(db, 'select public.draft_make_pick($1, $2, $3) r', [live.leagueId, m0, P[1]])
  assert.equal(over.ok, false); assert.match(over.error, /外籍球員已達上限/)
  // 手動：同樣一隊有 2 位外籍超過上限 1 → 儲存草稿被拒（回傳違規）
  const st = await rpc(db, 'select public.offline_draft_start($1, $2, $3::uuid[]) r', [man.leagueId, man.commissioner, man.members])
  const picks = await picksOf(db, man.leagueId)
  const slot = new Map(man.members.map((m) => [m, 0]))
  const byTeam = [[P[0], P[1], P[4]], [P[5], P[6], P[7]], [P[8], P[9], P[10]], [P[11], P[12], P[13]]]
  const entries = picks.map((p) => { const k = slot.get(p.manager_id) + 1; slot.set(p.manager_id, k); return { managerId: p.manager_id, slot: k, playerId: byTeam[man.members.indexOf(p.manager_id)][k - 1] } })
  const sv = await rpc(db, 'select public.offline_draft_save($1, $2, $3, $4, $5::jsonb) r', [man.leagueId, man.commissioner, st.draftId, st.revision, JSON.stringify(entries)])
  assert.equal(sv.ok, false, '同一隊 2 位外籍、上限 1：手動登錄也拒絕')
  assert.ok(sv.violations?.length && sv.violations.every((v) => /外籍/.test(v.message)), `違規原因是外籍超額：${JSON.stringify(sv.violations)}`)
  // 剛好等於上限（每隊 1 位外籍）可以
  const okEntries = picks.map((p, i) => ({ managerId: p.manager_id, slot: entries[i].slot, playerId: [[P[0], P[4], P[5]], [P[6], P[7], P[8]], [P[9], P[10], P[11]], [P[12], P[13], P[3]]][man.members.indexOf(p.manager_id)][entries[i].slot - 1] }))
  assert.equal((await rpc(db, 'select public.offline_draft_save($1, $2, $3, $4, $5::jsonb) r', [man.leagueId, man.commissioner, st.draftId, st.revision, JSON.stringify(okEntries)])).ok, true, '剛好等於上限可以')
  await db.close()
})
