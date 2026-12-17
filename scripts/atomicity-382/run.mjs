// #382：複合寫入的原子性、重試安全性與併發測試（對隔離的資料庫 schema 跑，結束後整個丟掉）。
//
//   npm run test:atomicity                 # 正式庫現況 + 這個 PR 的 migration（預期全部通過）
//   npm run test:atomicity -- --baseline   # 只用正式庫現況（重現 #382 找到的問題：標 [bug] 的測試預期會失敗）
//   npm run test:atomicity -- --cleanup    # 只清除隔離 schema（測試中途被中斷時用）
//   npm run test:atomicity -- --only=drop  # 只跑名稱含「drop」的測試
//
// 需要 SUPABASE_DB_URL（環境變數或 .env.local）與 pg 套件。只碰 zz_atomic_382 這個 schema，不碰正式資料表。
import { setup, teardown, connect, dbUrl, q, uuid, snapshot, invariants, setFault, clearFault, seedLeague, sleep, LIMITS } from './harness.mjs'

const args = process.argv.slice(2)
const BASELINE = args.includes('--baseline')
const ONLY = (args.find((a) => a.startsWith('--only=')) || '').slice(7)
// baseline＝這個 PR 之前的函式：把三份還原檔依相反順序疊上去（不論正式庫現在套用到哪一份，結果都一樣；還原檔裡對 schema_migrations 的操作會被濾掉）
const MIGRATIONS = BASELINE ? ['supabase/rollbacks/rollback_add_drop_na_limit.sql', 'supabase/rollbacks/rollback_drop_player_replay_action.sql', 'supabase/rollbacks/rollback_atomic_roster_writes.sql'] : ['supabase/migrations/20270157_atomic_roster_writes.sql', 'supabase/migrations/20270158_drop_player_replay_action.sql', 'supabase/migrations/20270159_add_drop_na_limit.sql']

const url = dbUrl()
if (!url) { console.error('缺少 SUPABASE_DB_URL（環境變數或 .env.local）'); process.exit(2) }
if (args.includes('--cleanup')) { await teardown(url); console.log('已清除隔離 schema'); process.exit(0) }

const results = []
const tests = []
const test = (name, fn, meta = {}) => tests.push({ name, fn, meta })
const fail = (msg) => { throw new Error(msg) }
const eq = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) fail(`${msg}：預期 ${JSON.stringify(b)}、實際 ${JSON.stringify(a)}`) }
const ok = (cond, msg) => { if (!cond) fail(msg) }
const noViolations = async (c, s, extra = {}) => {
  const bad = await invariants(c, s.league, { days: s.days, ...extra })
  if (bad.length) fail(`不變條件被違反：\n      - ${bad.join('\n      - ')}`)
}

// ── 呼叫被測函式（named arguments，所以舊版／新版簽章都能用）──
const addDropSql = (withLimits) => `select add_drop_player(p_league_id => $1::uuid, p_manager_id => $2::uuid, p_add_player_id => $3::uuid, p_drop_player_id => $4::uuid, p_slot => $5, p_start => $6::date, p_end => $7::date, p_drop_mode => $8, p_off_waiver => $9::date, p_today => $10::date, p_trade_group_id => $11::uuid${withLimits ? ', p_limits => $12::jsonb' : ''}) r`
const addDrop = async (c, s, o) => {
  const limits = !BASELINE && o.limits ? JSON.stringify(o.limits) : null
  const params = [s.league, o.mgr || s.m1, o.add, o.drop || null, o.slot || 'BN', s.today, s.seasonEnd, o.mode || null, o.off || null, s.today, o.group || uuid()]
  const withLimits = !BASELINE
  if (withLimits) params.push(limits)
  return (await q(c, addDropSql(withLimits), params))[0].r
}
const rosterMove = async (c, s, mgr, updates, limits = null) => (await q(c, `select roster_move(p_league_id => $1::uuid, p_manager_id => $2::uuid, p_date => $3::date, p_updates => $4::jsonb${BASELINE ? '' : ', p_limits => $5::jsonb'}) r`, BASELINE ? [s.league, mgr, s.today, JSON.stringify(updates)] : [s.league, mgr, s.today, JSON.stringify(updates), limits ? JSON.stringify(limits) : null]))[0].r

// 舊版「只丟人」：和 #382 之前的 service.dropPlayer 逐步相同——五個獨立的資料庫呼叫，每個各自一個交易，
// 前兩步與最後一步失敗只記錄、不中止（原程式 console.error 後繼續）。
async function oldDropSteps(c, s, { mgr, player, mode, off }) {
  // 舊程式最前面先驗證持有人：不是自己的球員直接回 403，什麼都不寫
  const own = (await q(c, 'select manager_id from league_player_ownership where league_id = $1 and player_id = $2', [s.league, player]))[0]
  if (!own) return { ok: false, status: 404 }
  if (own.manager_id !== mgr) return { ok: false, status: 403 }
  const swallowed = []
  const attempt = async (sql, params, mustSucceed) => { try { await c.query(sql, params) } catch (e) { if (mustSucceed) throw e; swallowed.push(e.message); return e } }
  await attempt('delete from league_roster_positions where league_id = $1 and manager_id = $2 and player_id = $3 and game_date >= $4', [s.league, mgr, player, s.today], false)
  await attempt('select sync_roster_forward($1, $2, $3)', [s.league, mgr, s.today], false)
  if (mode === 'delete') await attempt('delete from league_player_ownership where league_id = $1 and player_id = $2', [s.league, player], true)
  else await attempt("update league_player_ownership set status = 'Waiver', acquired_at = now(), manager_id = null, off_waiver = $3 where league_id = $1 and player_id = $2", [s.league, player, off], true)
  await attempt("insert into transactions (league_id, player_id, manager_id, transaction_type) values ($1, $2, $3, 'DROP')", [s.league, player, mgr], false)
  return { ok: true, action: mode, swallowed }
}
const dropOnly = async (c, s, { mgr, player, mode = 'waiver', off, request = uuid() }) => {
  const offDate = off || (await q(c, "select ((now() at time zone 'Asia/Taipei')::date + 3)::text d"))[0].d
  if (BASELINE) { const r = await oldDropSteps(c, s, { mgr, player, mode, off: offDate }); return r || { ok: true, action: mode } }
  return (await q(c, 'select drop_player(p_league_id => $1::uuid, p_manager_id => $2::uuid, p_player_id => $3::uuid, p_drop_mode => $4, p_off_waiver => $5::date, p_today => $6::date, p_request_id => $7::uuid) r', [s.league, mgr, player, mode, mode === 'waiver' ? offDate : null, s.today, request]))[0].r
}

const weekWindow = async (c) => (await q(c, "select (now() - interval '6 days') as a, (now() + interval '6 days') as b"))[0]

// 把「第 N 次資料列寫入失敗」掃過所有步驟：失敗時資料庫必須完全回到原狀；全部掃完後最後一次不注入，必須完整成功。
async function stepSweep(c, s, label, run, onSuccess) {
  let failed = 0
  for (let n = 1; n <= 80; n++) {
    const before = await snapshot(c, s.league)
    await setFault(c, { step: n })
    let res = null; let err = null
    try { res = await run() } catch (e) { err = e }
    await clearFault(c)
    if (err) {
      if (err.code !== 'XX382') fail(`${label}：第 ${n} 步出現非注入的錯誤：${err.message}`)
      failed++
      const after = await snapshot(c, s.league)
      if (after !== before) fail(`${label}：第 ${n} 步寫入失敗後，資料沒有完整回滾（快照不同）`)
      await noViolations(c, s)
    } else {
      ok(res && res.ok !== false, `${label}：不注入失敗時應該成功，實際：${JSON.stringify(res)}`)
      await noViolations(c, s)
      if (onSuccess) await onSuccess(res)
      return { steps: failed, success: true }
    }
  }
  fail(`${label}：掃了 80 步仍沒有成功，可能卡住`)
}

// ───────────────────────── 測試 ─────────────────────────
test('add only：每一個寫入步驟失敗都整包回滾；全部成功時持有、名單、異動紀錄一致', async (c) => {
  const s = await seedLeague(c)
  const r = await stepSweep(c, s, 'add only', () => addDrop(c, s, { add: s.free[0].id, slot: 'BN', limits: LIMITS }), async () => {
    const own = await q(c, 'select manager_id from league_player_ownership where league_id = $1 and player_id = $2', [s.league, s.free[0].id])
    eq(own.map((x) => x.manager_id), [s.m1], '新球員應由 m1 持有')
    const rows = await q(c, 'select count(*)::int n from league_roster_positions where league_id = $1 and player_id = $2', [s.league, s.free[0].id])
    eq(rows[0].n, s.days.length, '新球員應該每一天都在名單上')
    const tx = await q(c, "select count(*)::int n from transactions where league_id = $1 and player_id = $2 and transaction_type = 'ADD'", [s.league, s.free[0].id])
    eq(tx[0].n, 1, 'ADD 異動紀錄應該剛好 1 筆')
  })
  console.log(`      （掃過 ${r.steps} 個失敗點）`)
})

test('add + drop（直接釋出）：每一個寫入步驟失敗都整包回滾', async (c) => {
  const s = await seedLeague(c)
  const r = await stepSweep(c, s, 'add+drop(delete)', () => addDrop(c, s, { add: s.free[0].id, drop: s.owned.m1[4].id, mode: 'delete', slot: 'BN', limits: LIMITS }), async () => {
    eq((await q(c, 'select count(*)::int n from league_player_ownership where league_id = $1 and player_id = $2', [s.league, s.owned.m1[4].id]))[0].n, 0, '被丟的球員應回到 FA')
    eq((await q(c, "select count(*)::int n from transactions where league_id = $1 and transaction_type in ('ADD','DROP') and trade_group_id is not null and transaction_time > now() - interval '1 minute'", [s.league]))[0].n, 2, '應有 ADD 與 DROP 各 1 筆')
  })
  console.log(`      （掃過 ${r.steps} 個失敗點）`)
})

test('add + drop（進 Waiver）：每一個寫入步驟失敗都整包回滾', async (c) => {
  const s = await seedLeague(c)
  const off = (await q(c, "select ((now() at time zone 'Asia/Taipei')::date + 3)::text d"))[0].d
  const r = await stepSweep(c, s, 'add+drop(waiver)', () => addDrop(c, s, { add: s.free[0].id, drop: s.owned.m1[4].id, mode: 'waiver', off, slot: 'BN', limits: LIMITS }), async () => {
    const o = (await q(c, 'select manager_id, status, off_waiver::text from league_player_ownership where league_id = $1 and player_id = $2', [s.league, s.owned.m1[4].id]))[0]
    eq([o.manager_id, o.status, o.off_waiver], [null, 'Waiver', off], '被丟的球員應進 Waiver')
  })
  console.log(`      （掃過 ${r.steps} 個失敗點）`)
})

test('名單交換與往後日期同步（roster_move）：每一個寫入步驟失敗都整包回滾', async (c) => {
  const s = await seedLeague(c)
  const r = await stepSweep(c, s, 'roster_move', () => rosterMove(c, s, s.m1, [
    { player_id: s.owned.m1[0].id, new_position: 'BN' }, { player_id: s.owned.m1[4].id, new_position: 'C' },
  ], { C: 1, BN: 99 }), async () => {
    const pos = await q(c, 'select player_id, position from league_roster_positions where league_id = $1 and game_date = $2 and player_id = any($3::uuid[])', [s.league, s.seasonEnd, [s.owned.m1[0].id, s.owned.m1[4].id]])
    eq(Object.fromEntries(pos.map((p) => [p.player_id, p.position])), { [s.owned.m1[0].id]: 'BN', [s.owned.m1[4].id]: 'C' }, '交換後最後一天的陣容也要一樣（往後同步）')
  })
  console.log(`      （掃過 ${r.steps} 個失敗點）`)
})

test('drop only：每一個寫入失敗點都整包回滾（舊版分五步寫入，會留下半套狀態）', async (c) => {
  const faults = [
    { t: 'league_roster_positions', op: 'DELETE' }, { t: 'league_roster_positions', op: 'UPDATE' },
    { t: 'league_player_ownership', op: 'UPDATE' }, { t: 'league_player_ownership', op: 'DELETE' }, { t: 'transactions', op: 'INSERT' },
  ]
  const problems = []
  for (const mode of ['waiver', 'delete']) {
    for (const f of faults) {
      if ((mode === 'waiver' && f.t === 'league_player_ownership' && f.op === 'DELETE') || (mode === 'delete' && f.t === 'league_player_ownership' && f.op === 'UPDATE')) continue
      const s = await seedLeague(c)
      const before = await snapshot(c, s.league)
      await setFault(c, f)
      let err = null; let res = null
      try { res = await dropOnly(c, s, { mgr: s.m1, player: s.owned.m1[4].id, mode }) } catch (e) { err = e }
      await clearFault(c)
      const fired = !!err || (res?.swallowed?.length > 0) // 故障有沒有真的被觸發（這個流程裡有些寫入在這個情境下根本不會發生，例如沒有需要更新的列）
      if (!fired) { const okNow = await invariants(c, s.league, { days: s.days }); if (okNow.length) problems.push(`${mode}／${f.t} ${f.op}：故障沒觸發、流程成功，但結果不一致：${okNow[0]}`); continue }
      const after = await snapshot(c, s.league)
      const bad = await invariants(c, s.league, { days: s.days })
      if (after !== before || bad.length) problems.push(`${mode}／${f.t} ${f.op} 失敗：${err ? '回報錯誤' : '回報成功（錯誤被吞掉）'}；${after === before ? '資料已回滾' : '資料沒回滾'}${bad.length ? `；${bad.slice(0, 2).join('；')}` : ''}`)
    }
  }
  if (problems.length) fail(`drop only 有 ${problems.length} 個失敗點留下半套狀態：\n      - ${problems.join('\n      - ')}`)
}, { bug: '#382-A 只丟人不是單一交易' })

test('drop only 成功時：名單、持有與 DROP 紀錄一致', async (c) => {
  const s = await seedLeague(c)
  const r = await dropOnly(c, s, { mgr: s.m1, player: s.owned.m1[4].id, mode: 'waiver' })
  ok(r.ok, `應成功：${JSON.stringify(r)}`)
  await noViolations(c, s)
  eq((await q(c, "select count(*)::int n from transactions where league_id = $1 and player_id = $2 and transaction_type = 'DROP'", [s.league, s.owned.m1[4].id]))[0].n, 1, 'DROP 紀錄應剛好 1 筆')
})

test('提交後回應遺失：同一個動作用同一個 request id 重送，不會執行第二次（add）', async (c) => {
  const s = await seedLeague(c)
  const group = uuid()
  const a = await addDrop(c, s, { add: s.free[0].id, group, limits: LIMITS })
  ok(a.ok, `第一次應成功：${JSON.stringify(a)}`)
  const before = await snapshot(c, s.league)
  const b = await addDrop(c, s, { add: s.free[0].id, group, limits: LIMITS }) // 客戶端沒收到回應，重送同一個動作
  const after = await snapshot(c, s.league)
  eq(after, before, '重送不應該改變任何資料')
  ok(b.ok === true && b.replayed === true, `重送應回傳「已完成」（replayed），實際：${JSON.stringify(b)}`)
  await noViolations(c, s)
  eq((await q(c, "select count(*)::int n from transactions where league_id = $1 and player_id = $2 and transaction_type = 'ADD'", [s.league, s.free[0].id]))[0].n, 1, 'ADD 只能記一筆（每週異動次數不重複扣除）')
}, { bug: '#382-B 重送沒有冪等鍵' })

test('提交後回應遺失：不帶 request id 的重送不會造成重複資料（回 409，資料不變）', async (c) => {
  const s = await seedLeague(c)
  const a = await addDrop(c, s, { add: s.free[0].id, limits: LIMITS })
  ok(a.ok, '第一次應成功')
  const before = await snapshot(c, s.league)
  const b = await addDrop(c, s, { add: s.free[0].id, limits: LIMITS })
  eq(b.ok, false, '第二次應該被拒絕')
  eq(await snapshot(c, s.league), before, '資料不變')
  await noViolations(c, s)
})

test('drop only 重送：同一個 request id 不會記第二筆 DROP', async (c) => {
  const s = await seedLeague(c)
  const request = uuid()
  const a = await dropOnly(c, s, { mgr: s.m1, player: s.owned.m1[4].id, mode: 'waiver', request })
  ok(a.ok, `第一次應成功：${JSON.stringify(a)}`)
  const before = await snapshot(c, s.league)
  let b = null; try { b = await dropOnly(c, s, { mgr: s.m1, player: s.owned.m1[4].id, mode: 'waiver', request }) } catch (e) { b = { ok: false, err: e.message } }
  eq(await snapshot(c, s.league), before, '重送不應該改變任何資料')
  await noViolations(c, s)
  eq((await q(c, "select count(*)::int n from transactions where league_id = $1 and player_id = $2 and transaction_type = 'DROP'", [s.league, s.owned.m1[4].id]))[0].n, 1, 'DROP 只能記一筆')
  if (!BASELINE) ok(b.ok === true && b.replayed === true, `重送應回傳已完成，實際：${JSON.stringify(b)}`)
  // 呼叫端重送時是依「現在」的狀態算 drop mode（剛進 Waiver 的球員 acquired_at＝現在 → 算成 delete），回報的 action 仍要是第一次實際發生的 waiver
  if (!BASELINE) {
    const b2 = await dropOnly(c, s, { mgr: s.m1, player: s.owned.m1[4].id, mode: 'delete', request })
    ok(b2.ok === true && b2.replayed === true && b2.action === 'waiver', `重送（呼叫端算成 delete）仍應回報 waiver，實際：${JSON.stringify(b2)}`)
    eq(await snapshot(c, s.league), before, '重送不應該改變任何資料')
  }
})

// ── 併發 ──
async function parallel(url, n, fn) {
  const conns = await Promise.all(Array.from({ length: n }, () => connect(url)))
  try { return await Promise.all(conns.map((cc, i) => fn(cc, i).then((value) => ({ value }), (error) => ({ error })))) } finally { await Promise.all(conns.map((cc) => cc.end())) }
}

test('併發：同一個動作同時送出兩次，只有一次生效', async (c) => {
  const s = await seedLeague(c)
  const res = await parallel(url, 2, (cc) => addDrop(cc, s, { add: s.free[0].id, limits: LIMITS }))
  const oks = res.filter((r) => r.value?.ok === true).length
  eq(oks, 1, '兩個同時請求只能有一個成功')
  await noViolations(c, s)
})

test('併發：兩位經理人同時加同一位 FA，只有一位成功', async (c) => {
  const s = await seedLeague(c)
  const res = await parallel(url, 2, (cc, i) => addDrop(cc, s, { mgr: i === 0 ? s.m1 : s.m3, add: s.free[0].id, limits: LIMITS }))
  eq(res.filter((r) => r.value?.ok === true).length, 1, '只能有一位成功')
  await noViolations(c, s)
})

test('併發：同一位經理人同時加兩位不同的 FA（只剩 1 格）不會超過名單上限', async (c) => {
  const s = await seedLeague(c)
  const res = await parallel(url, 2, (cc, i) => addDrop(cc, s, { add: s.free[i].id, limits: LIMITS }).catch((e) => ({ ok: false, err: e.message })))
  const succeeded = res.filter((r) => r.value?.ok === true).length
  const bad = await invariants(c, s.league, { days: s.days })
  if (bad.length) fail(`成功 ${succeeded} 筆；不變條件被違反：\n      - ${bad.join('\n      - ')}`)
  eq(succeeded, 1, '只剩 1 格時只能有一個成功')
}, { bug: '#382-C 上限檢查在鎖外（併發會超過名單上限）' })

test('併發：外籍上限（外籍名單上限 2；已有 2 位時，兩個請求同時各加 1 位外籍）', async (c) => {
  const s = await seedLeague(c, { extraRoster: { m2: [] } })
  // m3 有 1 位外籍，名單未滿；兩個請求同時各加 1 位外籍 → 最多只能再成功 1 位
  await c.query("insert into league_player_ownership (league_id, manager_id, player_id, status, acquired_at) values ($1,$2,$3,'On Team', now() - interval '3 days')", [s.league, s.m3, s.freeForeign[0].id])
  await c.query("insert into transactions (league_id, player_id, manager_id, transaction_type, transaction_time, trade_group_id) values ($1,$3,$2,'ADD', now() - interval '3 days', gen_random_uuid())", [s.league, s.m3, s.freeForeign[0].id])
  await c.query('insert into league_roster_positions (league_id, manager_id, player_id, position, game_date) select $1, $2, $3, \'BN\', d from unnest($4::date[]) d', [s.league, s.m3, s.freeForeign[0].id, s.days])
  const res = await parallel(url, 2, (cc, i) => addDrop(cc, s, { mgr: s.m3, add: s.freeForeign[1 + i].id, limits: { total: LIMITS.total, active: LIMITS.active, foreign_total: 2 } }).catch((e) => ({ ok: false, err: e.message })))
  const bad = await invariants(c, s.league, { days: s.days, limits: { total: LIMITS.total, active: LIMITS.active, foreign_total: 2 } })
  const succeeded = res.filter((r) => r.value?.ok === true).length
  if (bad.length) fail(`成功 ${succeeded} 筆；不變條件被違反：\n      - ${bad.join('\n      - ')}`)
  eq(succeeded, 1, '外籍名單只剩 1 位空間：兩個請求要恰好一個成功')
}, { bug: '#382-C 上限檢查在鎖外（併發會超過外籍上限）' })

test('併發：每週異動次數只剩 1 次時，兩個請求同時加人，最多成功 1 個', async (c) => {
  const s = await seedLeague(c)
  const w = await weekWindow(c)
  const used = (await q(c, "select count(*)::int n from transactions where league_id = $1 and manager_id = $2 and transaction_type = 'ADD'", [s.league, s.m2]))[0].n
  const limits = { ...LIMITS, week_limit: used + 1, win_start: w.a, win_end: w.b }
  const res = await parallel(url, 2, (cc, i) => addDrop(cc, s, { mgr: s.m2, add: s.free[i].id, limits }).catch((e) => ({ ok: false, err: e.message })))
  const bad = await invariants(c, s.league, { days: s.days, weekLimit: used + 1, winStart: w.a, winEnd: w.b, weekManager: s.m2 })
  const succeeded = res.filter((r) => r.value?.ok === true).length
  if (bad.length) fail(`成功 ${succeeded} 筆；不變條件被違反：\n      - ${bad.join('\n      - ')}`)
  eq(succeeded, 1, '每週只剩 1 次：兩個請求要恰好一個成功')
}, { bug: '#382-C 上限檢查在鎖外（併發會超過每週異動次數）' })

test('併發：兩個移動同時搶同一個空的守位，不會超過守位上限', async (c) => {
  const s = await seedLeague(c)
  // m1 的兩位球員（RP、BN）（owned.m1[4]、[5]）同時移到只有 1 格的 NA
  const res = await parallel(url, 2, (cc, i) => rosterMove(cc, s, s.m1, [{ player_id: s.owned.m1[3 + i].id, new_position: 'NA' }], { NA: 1 }).catch((e) => ({ ok: false, err: e.message })))
  const bad = await invariants(c, s.league, { days: s.days })
  const succeeded = res.filter((r) => r.value?.ok === true).length
  if (bad.length) fail(`成功 ${succeeded} 筆；不變條件被違反：\n      - ${bad.join('\n      - ')}`)
  eq(succeeded, 1, 'NA 只有 1 格：兩個移動要恰好一個成功')
}, { bug: '#382-C 守位上限檢查在鎖外' })

test('併發：同一位經理人同時各加一位 FA 進 NA（NA 只有 1 格、名單還有空間）→ 恰好一個成功', async (c) => {
  const s = await seedLeague(c)
  const limits = { na: 1 } // 只放 NA 上限：名單／先發上限留空，才能單獨驗證 NA
  const res = await parallel(url, 2, (cc, i) => addDrop(cc, s, { mgr: s.m2, add: s.free[i].id, slot: 'NA', limits }).catch((e) => ({ ok: false, err: e.message })))
  const succeeded = res.filter((r) => r.value?.ok === true).length
  const na = (await q(c, "select count(*)::int n from league_roster_positions where league_id = $1 and manager_id = $2 and game_date = $3 and upper(position) = 'NA'", [s.league, s.m2, s.today]))[0].n
  if (na > 1) fail(`成功 ${succeeded} 筆；NA 格 ${na} 人，超過上限 1`)
  eq(succeeded, 1, 'NA 只有 1 格：兩個請求要恰好一個成功')
}, { bug: '#382-C add 鎖外選 NA，鎖內不重新檢查 NA 格數' })

test('併發：同一位經理人同時 add 與 drop，結果一致', async (c) => {
  const s = await seedLeague(c)
  await parallel(url, 2, (cc, i) => (i === 0
    ? addDrop(cc, s, { add: s.free[0].id, limits: LIMITS })
    : dropOnly(cc, s, { mgr: s.m1, player: s.owned.m1[4].id, mode: 'waiver' })).catch((e) => ({ ok: false, err: e.message })))
  await noViolations(c, s)
})

// ── Waiver 結算與交易履行（資料庫函式，各玩家／各筆交易獨立子交易）──
async function seedWaiver(c) {
  const s = await seedLeague(c, { extraRoster: {} })
  const today = s.today
  const claimers = [s.m1, s.m2, s.m3]
  const waiverPlayers = s.free.slice(0, 3)
  for (let i = 0; i < 3; i++) await c.query("insert into waiver_priority (league_id, manager_id, rank) values ($1,$2,$3)", [s.league, claimers[i], i + 1])
  for (const p of waiverPlayers) await c.query("insert into league_player_ownership (league_id, manager_id, player_id, status, off_waiver) values ($1, null, $2, 'Waiver', $3)", [s.league, p.id, today])
  for (let i = 0; i < 3; i++) await c.query("insert into waiver_claims (league_id, manager_id, player_id, off_waiver, personal_priority, status) values ($1,$2,$3,$4,1,'pending')", [s.league, claimers[i], waiverPlayers[i].id, today])
  s.claimers = claimers; s.waiverPlayers = waiverPlayers
  return s
}
const runWaivers = (c) => c.query('select process_daily_waivers()')

test('Waiver 結算：每一個寫入步驟失敗，不留半套狀態；移除故障後重跑全部完成，不重複履行', async (c) => {
  let fired = 0
  for (let n = 1; n <= 60; n++) {
    const s = await seedWaiver(c)
    await setFault(c, { step: n })
    let err = null
    try { await runWaivers(c) } catch (e) { err = e }
    await clearFault(c)
    if (err && err.code !== 'XX382') fail(`Waiver 第 ${n} 步出現非注入的錯誤：${err.message}`)
    const limits = { ...LIMITS, total: 99, active: 99 }
    const bad = await invariants(c, s.league, { days: s.days, limits })
    if (bad.length) fail(`Waiver 第 ${n} 步失敗後留下半套狀態：\n      - ${bad.join('\n      - ')}`)
    const stillPending = (await q(c, "select count(*)::int n from waiver_claims where league_id = $1 and status = 'pending'", [s.league]))[0].n
    // 失敗後重跑（重試／下一輪排程）必須完成所有待處理申請，而且每筆只履行一次
    await runWaivers(c); await runWaivers(c)
    const pending = (await q(c, "select count(*)::int n from waiver_claims where league_id = $1 and status = 'pending'", [s.league]))[0].n
    const done = (await q(c, "select count(*)::int n from waiver_claims where league_id = $1 and status = 'Success'", [s.league]))[0].n
    const adds = (await q(c, "select count(*)::int n from transactions where league_id = $1 and transaction_type = 'WAIVER ADD'", [s.league]))[0].n
    if (pending !== 0 || done !== 3 || adds !== 3) fail(`Waiver 第 ${n} 步失敗後重跑：pending=${pending} success=${done} WAIVER ADD=${adds}（預期 0／3／3）`)
    const bad2 = await invariants(c, s.league, { days: s.days, limits })
    if (bad2.length) fail(`Waiver 第 ${n} 步失敗並重跑後：\n      - ${bad2.join('\n      - ')}`)
    if (stillPending === 0 && !err) break // 這個步數已經超過實際的寫入次數，沒有故障被觸發
    fired++
  }
  console.log(`      （觸發並驗證了 ${fired} 個失敗點）`)
  ok(fired >= 3, 'Waiver 故障注入沒有真的觸發（測試設定有誤）')
})

async function seedTrades(c) {
  const s = await seedLeague(c, { extraRoster: { m3: [] } })
  // m3 也給 2 位球員；兩筆已接受、可履行的交易：t1 = m1 的 [3]（BN 前一格）換 m2 的 [1]，t2 = m1 的 [5] 換 m3 的 [0]
  const m3p = s.free.slice(0, 2)
  await c.query("insert into league_player_ownership (league_id, manager_id, player_id, status, acquired_at) select $1, $2, unnest($3::uuid[]), 'On Team', now() - interval '3 days'", [s.league, s.m3, m3p.map((p) => p.id)])
  await c.query("insert into transactions (league_id, player_id, manager_id, transaction_type, transaction_time, trade_group_id) select $1, unnest($3::uuid[]), $2, 'ADD', now() - interval '3 days', gen_random_uuid()", [s.league, s.m3, m3p.map((p) => p.id)])
  await c.query('insert into league_roster_positions (league_id, manager_id, player_id, position, game_date) select $1, $2, p.id, p.pos, d from unnest($3::uuid[], $4::text[]) p(id, pos) cross join unnest($5::date[]) d', [s.league, s.m3, m3p.map((p) => p.id), ['C', 'BN'], s.days])
  s.m3p = m3p
  const mk = async (a, b, ia, ib) => (await q(c, "insert into pending_trade (status, initiator_manager_id, recipient_manager_id, initiator_player_ids, recipient_player_ids, league_id, accepted_at, process_at, trade_review, trade_reject_percentage, veto_votes) values ('accepted',$1,$2,$3,$4,$5, now() - interval '2 days', now() - interval '1 hour', 'Commissioner reviews', '50%', '{}') returning id", [a, b, [ia], [ib], s.league]))[0].id
  s.t1 = await mk(s.m1, s.m2, s.owned.m1[4].id, s.owned.m2[1].id)
  s.t2 = await mk(s.m1, s.m3, s.owned.m1[3].id, m3p[1].id)
  return s
}
const tradeInv = (c, s) => invariants(c, s.league, { days: s.days, limits: { ...LIMITS, total: 99, active: 99 } })

test('交易履行：每一個寫入步驟失敗，不留半套狀態；移除故障後重跑完成，不重複履行', async (c) => {
  let fired = 0
  for (let n = 1; n <= 80; n++) {
    const s = await seedTrades(c)
    const base = await tradeInv(c, s)
    if (base.length) fail(`交易測試資料本身就不一致（測試設定有誤）：${base.join('；')}`)
    await setFault(c, { step: n })
    let err = null
    try { await c.query('select process_accepted_trades()') } catch (e) { err = e }
    await clearFault(c)
    if (err && err.code !== 'XX382') fail(`交易第 ${n} 步出現非注入的錯誤：${err.message}`)
    // 每筆交易要不是整筆完成、就是完全沒動；持有權與名單必須一致
    const own = Object.fromEntries((await q(c, 'select player_id, manager_id from league_player_ownership where league_id = $1', [s.league])).map((r) => [r.player_id, r.manager_id]))
    let unprocessed = 0
    for (const [tid, a, b, ia, ib] of [[s.t1, s.m1, s.m2, s.owned.m1[4].id, s.owned.m2[1].id], [s.t2, s.m1, s.m3, s.owned.m1[3].id, s.m3p[1].id]]) {
      const st = (await q(c, 'select status from pending_trade where id = $1', [tid]))[0].status
      const swapped = own[ia] === b && own[ib] === a; const untouched = own[ia] === a && own[ib] === b
      if (!(swapped || untouched)) fail(`交易第 ${n} 步失敗後：交易 ${tid.slice(0, 8)} 的兩位球員持有權只換了一半`)
      if (swapped && st !== 'processed') fail(`交易第 ${n} 步失敗後：球員已互換但交易狀態是 ${st}`)
      if (untouched && st === 'processed') fail(`交易第 ${n} 步失敗後：交易標成 processed 但球員沒換`)
      if (st !== 'processed') unprocessed++
    }
    const bad = await tradeInv(c, s)
    if (bad.length) fail(`交易第 ${n} 步失敗後留下半套狀態：\n      - ${bad.join('\n      - ')}`)
    await c.query('select process_accepted_trades()'); await c.query('select process_accepted_trades()') // 重試與重複執行
    const final = await q(c, 'select id, status from pending_trade where league_id = $1', [s.league])
    for (const t of final) if (t.status !== 'processed') fail(`交易第 ${n} 步失敗後重跑，交易 ${t.id.slice(0, 8)} 狀態是 ${t.status}（預期 processed）`)
    const trades = (await q(c, "select count(*)::int n from transactions where league_id = $1 and transaction_type = 'TRADE'", [s.league]))[0].n
    if (trades !== 4) fail(`交易第 ${n} 步失敗後重跑：TRADE 異動紀錄 ${trades} 筆（預期 4 筆，不重複履行）`)
    const bad2 = await tradeInv(c, s)
    if (bad2.length) fail(`交易第 ${n} 步失敗並重跑後：\n      - ${bad2.join('\n      - ')}`)
    if (unprocessed === 0 && !err) break
    fired++
  }
  console.log(`      （觸發並驗證了 ${fired} 個失敗點）`)
  ok(fired >= 3, '交易故障注入沒有真的觸發（測試設定有誤）')
})

// ───────────────────────── 執行 ─────────────────────────
const admin = await setup(url, { migrations: MIGRATIONS })
const c = await connect(url)
let failures = 0; let expected = 0
try {
  for (const t of tests) {
    if (ONLY && !t.name.includes(ONLY)) continue
    const t0 = Date.now()
    try {
      await t.fn(c)
      results.push({ name: t.name, pass: true })
      console.log(`  ✓ ${t.name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`)
    } catch (e) {
      const isExpected = BASELINE && t.meta.bug
      if (isExpected) expected++; else failures++
      results.push({ name: t.name, pass: false })
      console.log(`  ${isExpected ? '◇' : '✗'} ${t.name}${isExpected ? `  【已重現 ${t.meta.bug}（--baseline 預期失敗）】` : ''}\n      ${String(e.message).replace(/\n/g, '\n      ')}`)
    }
  }
} finally {
  await c.end()
  await admin.end()
  await teardown(url)
}
console.log(`\n${BASELINE ? '【baseline：只用正式庫現況】' : '【套用 20270157 之後】'} 通過 ${results.filter((r) => r.pass).length}、失敗 ${failures}${BASELINE ? `、已重現的問題 ${expected}` : ''}（隔離 schema 已刪除）`)
process.exit(failures ? 1 : 0)
