// #503／#511 整合驗收（併發）：真正的多連線 PostgreSQL 上，同時呼叫選秀／手動登錄的函式，確認鎖與 revision 檢查讓結果一致。
// 需要環境變數 TEST_PG_URL（本機 PostgreSQL，例如 node scripts/local-pg.mjs 啟動）與 pg 套件；沒有就整份略過（CI 預設略過）。
// 每個測試用全新資料庫，不碰既有資料。PGlite 只有單一連線，這份才是真正的併發。
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { seedLeague, seedPlayers } from './pglite-league-fixture.mjs'
import { manualSettings } from './pglite-offline-draft.mjs'
import { realDbP3, realPgAvailable, closeAllRealDbs } from './pg-real-fixture.mjs'

after(() => closeAllRealDbs())
const skip = realPgAvailable() ? false : '沒有設 TEST_PG_URL（與 pg 套件），略過真實 PostgreSQL 併發測試'
const ROUNDS = 3
const TEAMS = 4
const REPEAT = 15
// startOffsetMs：選秀開始時間相對現在（正＝還沒開始，負＝已開始）。
const liveSettings = (startOffsetMs = 3 * 3600_000) => manualSettings({ draft_type: 'Live Draft', live_draft_time: new Date(Date.now() + startOffsetMs).toISOString(), live_draft_pick_time: '1 Minute' })
const rosterOf = (P, i) => [P[i], P[4 + 2 * i], P[5 + 2 * i]]
const call = async (c, sql, p) => { try { return (await c.query(sql, p)).rows[0].r } catch (e) { return { ok: false, thrown: e.message } } }
const okCount = (rs) => rs.filter((r) => r?.ok === true).length
// 不能有未預期的 SQL 例外：call() 把例外轉成 { thrown }，不檢查的話，兩邊都炸掉也會被當成「正常的競爭失敗」（#551 審查）
const noThrown = (rs) => assert.deepEqual(rs.filter((r) => r && typeof r === 'object' && 'thrown' in r).map((r) => r.thrown), [], '併發呼叫不該有未預期的 SQL 例外')
const draftEntries = async (db, leagueId) => (await db.query('select manager_id, slot, player_id from league_offline_draft_entries where league_id = $1 order by manager_id, slot', [leagueId])).rows.map((r) => `${r.manager_id}:${r.slot}:${r.player_id}`)
const asKeys = (entries) => entries.map((e) => `${e.managerId}:${e.slot}:${e.playerId}`).sort()
const statusOf = async (db, id) => (await db.query('select status::text s from league_statuses where league_id = $1', [id])).rows[0].s

async function world(db) { return { P: await seedPlayers(db, 16, { foreigners: 4, unavailable: 2 }), a: await db.conn(), b: await db.conn() } }
async function liveLeague(db, startOffsetMs) {
  const l = await seedLeague(db, { teams: TEAMS, weeks: 3, settings: liveSettings(startOffsetMs) })
  await db.query('select public.draft_init($1, $2, $3::uuid[], null)', [l.leagueId, ROUNDS, l.members])
  return l
}
const nextPick = async (db, id) => (await db.query('select manager_id from draft_picks where league_id = $1 and player_id is null order by pick_number limit 1', [id])).rows[0]?.manager_id
const pickSql = 'select public.draft_make_pick($1, $2, $3) r'

test('併發：輪到的人同時選兩位不同球員，只有 1 個成功、籤表沒有重複球員', { skip }, async () => {
  const db = await realDbP3(); const { P, a, b } = await world(db)
  for (let i = 0; i < REPEAT; i++) {
    const l = await liveLeague(db)
    const cur = await nextPick(db, l.leagueId)
    const rs = await Promise.all([call(a, pickSql, [l.leagueId, cur, P[4]]), call(b, pickSql, [l.leagueId, cur, P[5]])])
    noThrown(rs)
    assert.equal(okCount(rs), 1, JSON.stringify(rs))
    assert.equal((await db.query('select count(player_id)::int n from draft_picks where league_id = $1', [l.leagueId])).rows[0].n, 1)
  }
  await db.close()
})

test('併發：輪到的人與沒輪到的人同時搶同一位球員，只有輪到的人成功', { skip }, async () => {
  const db = await realDbP3(); const { P, a, b } = await world(db)
  for (let i = 0; i < REPEAT; i++) {
    const l = await liveLeague(db)
    const cur = await nextPick(db, l.leagueId)
    const other = l.members.find((m) => m !== cur)
    const rs = await Promise.all([call(a, pickSql, [l.leagueId, cur, P[6]]), call(b, pickSql, [l.leagueId, other, P[6]])])
    noThrown(rs)
    assert.equal(okCount(rs), 1, JSON.stringify(rs))
    assert.equal((await db.query('select manager_id from draft_picks where league_id = $1 and player_id = $2', [l.leagueId, P[6]])).rows[0].manager_id, cur)
  }
  await db.close()
})

test('併發：選人與選秀引擎 tick 同時（第 1 順位已逾時），只會有 1 個人選走，不會重複或跳號', { skip }, async () => {
  const db = await realDbP3(); const { P, a, b } = await world(db)
  const seen = { auto_picked: 0, waiting: 0 }
  {
    // 確定性的對照：沒有人手動選時，逾時的第 1 順位一定被 tick 自動選走（證明上面的競爭有真的走到自動選人）
    const l = await liveLeague(db, -5 * 60_000)
    assert.equal(await call(a, 'select public.draft_tick_league($1, false) r', [l.leagueId]), 'auto_picked')
    assert.equal((await db.query('select count(player_id)::int n from draft_picks where league_id = $1', [l.leagueId])).rows[0].n, 1)
  }
  for (let i = 0; i < REPEAT; i++) {
    // 選秀已開始 5 分鐘、每順位 1 分鐘 → 第 1 順位的時限（開始時間 + 1 分鐘）已過，tick 真的會自動選人
    const l = await liveLeague(db, -5 * 60_000)
    const cur = await nextPick(db, l.leagueId)
    const rs = await Promise.all([call(a, pickSql, [l.leagueId, cur, P[7]]), call(b, 'select public.draft_tick_league($1, false) r', [l.leagueId])])
    noThrown(rs)
    const [manual, tick] = rs
    assert.ok(tick === 'auto_picked' || tick === 'waiting', `tick 必須真的進入選人流程：${JSON.stringify(rs)}`)
    seen[tick]++
    const rows = (await db.query('select pick_number, player_id, is_auto_picked from draft_picks where league_id = $1 order by pick_number', [l.leagueId])).rows
    const taken = rows.filter((r) => r.player_id)
    assert.equal(taken.length, 1, `第 1 順位只會被選一次：${JSON.stringify(rs)}`)
    assert.deepEqual(taken.map((r) => r.pick_number), [1])
    if (tick === 'auto_picked') {
      // tick 先搶到：自動選人，手動選人必須被拒
      assert.equal(manual.ok, false, JSON.stringify(rs)); assert.equal(taken[0].is_auto_picked, true)
    } else {
      // 手動先選完：tick 看到新順位的時限還沒到
      assert.equal(manual.ok, true, JSON.stringify(rs)); assert.equal(taken[0].is_auto_picked, false); assert.equal(taken[0].player_id, P[7])
    }
    assert.equal(await statusOf(db, l.leagueId), 'drafting now')
  }
  console.log('選人 vs tick：誰先拿到鎖', seen)
  await db.close()
})

// 註：finish_draft_for_league 本身不能重入（對戰表用 random() 重產，同時呼叫兩次會寫出兩份對戰）。
// 目前只有兩個呼叫端，而且都有防線：排程的 update_league_lifecycle（只挑 drafting now，pg_cron 同一個工作不會重疊執行）
// 與手動登錄送出（同一個交易、鎖內檢查草稿狀態，上面「同時送出兩次」已驗證只有一個成功）。所以不測「直接呼叫兩次」。

// ── 手動登錄 ──
async function manualStarted(db, P) {
  const l = await seedLeague(db, { teams: TEAMS, weeks: 3, settings: manualSettings() })
  const st = await call(db, 'select public.offline_draft_start($1, $2, $3::uuid[]) r', [l.leagueId, l.commissioner, l.members])
  assert.equal(st.ok, true, JSON.stringify(st))
  const picks = (await db.query('select manager_id from draft_picks where league_id = $1 order by pick_number', [l.leagueId])).rows
  const slot = new Map(l.members.map((m) => [m, 0]))
  const entries = picks.map((p) => { const k = slot.get(p.manager_id); slot.set(p.manager_id, k + 1); return { managerId: p.manager_id, slot: k + 1, playerId: rosterOf(P, l.members.indexOf(p.manager_id))[k] } })
  return { l, st, entries }
}
const saveSql = 'select public.offline_draft_save($1, $2, $3, $4, $5::jsonb) r'
const submitSql = 'select public.offline_draft_submit($1, $2, $3, $4) r'
const discardSql = 'select public.offline_draft_discard($1, $2, $3, $4) r'

test('併發：同一個 revision 同時儲存兩份內容，1 個成功、1 個 REVISION_CONFLICT，草稿是成功的那份', { skip }, async () => {
  const db = await realDbP3(); const { P, a, b } = await world(db)
  for (let i = 0; i < REPEAT; i++) {
    const { l, st, entries } = await manualStarted(db, P)
    const rs = await Promise.all([call(a, saveSql, [l.leagueId, l.commissioner, st.draftId, st.revision, JSON.stringify(entries)]), call(b, saveSql, [l.leagueId, l.commissioner, st.draftId, st.revision, JSON.stringify(entries.slice(0, 5))])])
    noThrown(rs)
    assert.equal(okCount(rs), 1, JSON.stringify(rs))
    assert.ok(rs.some((r) => r.code === 'REVISION_CONFLICT'), JSON.stringify(rs))
    const row = (await db.query('select revision from league_offline_drafts where league_id = $1', [l.leagueId])).rows[0]
    assert.equal(row.revision, st.revision + 1)
    // 草稿內容必須等於「成功的那份」，不能混到失敗那份的內容
    const winner = rs[0].ok ? entries : entries.slice(0, 5)
    assert.deepEqual(await draftEntries(db, l.leagueId), asKeys(winner), '草稿內容是勝出的那份')
  }
  await db.close()
})

test('併發：同時送出與放棄，只有 1 個成功，狀態一致（不會一半送出一半放棄）', { skip }, async () => {
  const db = await realDbP3(); const { P, a, b } = await world(db)
  const wins = { submit: 0, discard: 0 }
  for (let i = 0; i < REPEAT; i++) {
    const { l, st, entries } = await manualStarted(db, P)
    const sv = await call(db, saveSql, [l.leagueId, l.commissioner, st.draftId, st.revision, JSON.stringify(entries)])
    const rs = await Promise.all([call(a, submitSql, [l.leagueId, l.commissioner, st.draftId, sv.revision]), call(b, discardSql, [l.leagueId, l.commissioner, st.draftId, sv.revision])])
    noThrown(rs)
    assert.equal(okCount(rs), 1, JSON.stringify(rs))
    const status = await statusOf(db, l.leagueId)
    const draft = (await db.query('select state from league_offline_drafts where league_id = $1', [l.leagueId])).rows[0]
    const picks = (await db.query('select count(*)::int n, count(player_id)::int f from draft_picks where league_id = $1', [l.leagueId])).rows[0]
    if (rs[0].ok) {
      wins.submit++
      assert.equal(status, 'post-draft & pre-season'); assert.equal(draft.state, 'submitted'); assert.deepEqual(picks, { n: 12, f: 12 })
    } else {
      wins.discard++
      assert.equal(status, 'pre-draft'); assert.equal(draft, undefined); assert.deepEqual(picks, { n: 0, f: 0 })
    }
  }
  console.log('送出與放棄各贏幾次', wins)
  await db.close()
})

test('併發：同時送出兩次，只有 1 個成功、waiver 順位與持有不重複', { skip }, async () => {
  const db = await realDbP3(); const { P, a, b } = await world(db)
  for (let i = 0; i < REPEAT; i++) {
    const { l, st, entries } = await manualStarted(db, P)
    const sv = await call(db, saveSql, [l.leagueId, l.commissioner, st.draftId, st.revision, JSON.stringify(entries)])
    const rs = await Promise.all([call(a, submitSql, [l.leagueId, l.commissioner, st.draftId, sv.revision]), call(b, submitSql, [l.leagueId, l.commissioner, st.draftId, sv.revision])])
    noThrown(rs)
    assert.equal(okCount(rs), 1, JSON.stringify(rs))
    assert.ok(rs.some((r) => r.code === 'ALREADY_SUBMITTED'), JSON.stringify(rs))
    assert.equal((await db.query('select count(*)::int n from waiver_priority where league_id = $1', [l.leagueId])).rows[0].n, TEAMS)
    assert.equal((await db.query(`select count(*)::int n from league_player_ownership where league_id = $1 and status = 'On Team'`, [l.leagueId])).rows[0].n, TEAMS * ROUNDS)
  }
  await db.close()
})

test('併發：送出與同 revision 的儲存同時，恰好一邊成功、草稿與籤表一致', { skip }, async () => {
  const db = await realDbP3(); const { P, a, b } = await world(db)
  const seen = { submit: 0, save: 0 }
  for (let i = 0; i < REPEAT; i++) {
    const { l, st, entries } = await manualStarted(db, P)
    const sv = await call(db, saveSql, [l.leagueId, l.commissioner, st.draftId, st.revision, JSON.stringify(entries)])
    const other = entries.map((e) => ({ ...e })); [other[0].playerId, other[1].playerId] = [other[1].playerId, other[0].playerId] // 換兩位球員（同樣合法）
    const rs = await Promise.all([call(a, submitSql, [l.leagueId, l.commissioner, st.draftId, sv.revision]), call(b, saveSql, [l.leagueId, l.commissioner, st.draftId, sv.revision, JSON.stringify(other)])])
    noThrown(rs)
    const [sub, sav] = rs
    // 送出用的是 sv.revision；儲存也是同一個 revision：誰先拿到鎖誰成功，另一個一定是預期的業務衝突，不能兩邊都失敗
    assert.equal(okCount(rs), 1, `恰好一邊成功：${JSON.stringify(rs)}`)
    const picks = (await db.query('select manager_id, player_id from draft_picks where league_id = $1 order by pick_number', [l.leagueId])).rows
    const draft = (await db.query('select state, revision from league_offline_drafts where league_id = $1', [l.leagueId])).rows[0]
    if (sub.ok) {
      // 送出先：籤表等於送出那一刻的名單，儲存必須被拒
      assert.equal(sav.ok, false)
      assert.equal(picks.filter((p) => p.player_id).length, 12)
      const mine = new Map(entries.map((e) => [e.playerId, e.managerId]))
      assert.ok(picks.every((p) => mine.get(p.player_id) === p.manager_id), '籤表等於送出前的草稿')
      assert.equal(draft.state, 'submitted')
    } else {
      // 儲存先：送出用的是舊 revision，必須是 REVISION_CONFLICT；草稿換成新內容、尚未送出、籤表仍是空的
      assert.equal(sub.code, 'REVISION_CONFLICT', JSON.stringify(rs))
      assert.equal(sav.ok, true)
      assert.equal(picks.filter((p) => p.player_id).length, 0)
      assert.equal(draft.state, 'draft'); assert.equal(draft.revision, sv.revision + 1)
      assert.deepEqual(await draftEntries(db, l.leagueId), asKeys(other), '草稿內容是新存的那份')
    }
    seen[sub.ok ? 'submit' : 'save']++
  }
  console.log('送出 vs 舊 revision 儲存：誰先贏', seen)
  await db.close()
})

test('併發：同時開始登錄兩次，只有 1 個成功、只有一份草稿與一份籤表', { skip }, async () => {
  const db = await realDbP3(); const { a, b } = await world(db)
  for (let i = 0; i < REPEAT; i++) {
    const l = await seedLeague(db, { teams: TEAMS, weeks: 3, settings: manualSettings() })
    const sql = 'select public.offline_draft_start($1, $2, $3::uuid[]) r'
    const rs = await Promise.all([call(a, sql, [l.leagueId, l.commissioner, l.members]), call(b, sql, [l.leagueId, l.commissioner, l.members])])
    noThrown(rs)
    assert.equal(okCount(rs), 1, JSON.stringify(rs))
    assert.equal((await db.query('select count(*)::int n from league_offline_drafts where league_id = $1', [l.leagueId])).rows[0].n, 1)
    assert.equal((await db.query('select count(*)::int n from draft_picks where league_id = $1', [l.leagueId])).rows[0].n, TEAMS * ROUNDS)
  }
  await db.close()
})

test('併發：開始登錄與解除隊伍鎖定同時，結果一致（要嘛草稿存在且仍鎖定，要嘛已解除且沒有草稿）', { skip }, async () => {
  const db = await realDbP3(); const { a, b } = await world(db)
  const seen = new Set()
  for (let i = 0; i < REPEAT; i++) {
    const l = await seedLeague(db, { teams: TEAMS, weeks: 3, settings: manualSettings() })
    const rs = await Promise.all([call(a, 'select public.offline_draft_start($1, $2, $3::uuid[]) r', [l.leagueId, l.commissioner, l.members]), call(b, 'select public.unfinalize_league_teams($1, $2) r', [l.leagueId, l.commissioner])])
    noThrown(rs)
    const draft = (await db.query('select count(*)::int n from league_offline_drafts where league_id = $1', [l.leagueId])).rows[0].n
    const locked = (await db.query('select count(*)::int n from league_finalized_status where league_id = $1', [l.leagueId])).rows[0].n
    assert.ok((draft === 1 && locked === 1) || (draft === 0 && locked === 0), `草稿=${draft} 鎖定=${locked} ${JSON.stringify(rs.map((r) => r.ok ? 'ok' : (r.code || r.thrown)))}`)
    seen.add(`${draft}/${locked}`)
  }
  console.log('開始登錄 vs 解除鎖定 觀察到的結果', [...seen])
  await db.close()
})
