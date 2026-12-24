import test from 'node:test'
import assert from 'node:assert/strict'

const svc = await import('../src/lib/server/domains/adminSystem/service.js')
const { ApiError, _auth } = await import('../src/lib/server/handler.js')
const { scheduleWeekSeasons } = await import('../src/lib/shared/scheduleWeeks.js')
const { CURRENT_SEASON } = await import('../src/lib/shared/season.js')

// 假的 supabase：記下每個查詢（資料表、動作、條件），回傳 respond(q) 給的結果
function fakeDb(respond) {
  const calls = []
  const build = (table) => {
    const q = { table, action: 'select', filters: [], payload: null }
    const chain = new Proxy({}, {
      get(_t, key) {
        if (key === 'then') {
          calls.push(q)
          return (res, rej) => Promise.resolve(respond(q) ?? { data: null, error: null }).then(res, rej)
        }
        return (...args) => {
          if (['select', 'insert', 'upsert', 'update', 'delete'].includes(key)) {
            if (key !== 'select' || q.action === 'select') q.action = key
            if (key === 'select') q.columns = args[0]
            else q.payload = args[0]
          } else q.filters.push([key, ...args])
          return chain
        }
      },
    })
    return chain
  }
  return {
    calls,
    from: (table) => build(table),
    rpc: (name, args) => { const q = { table: `rpc:${name}`, action: 'rpc', payload: args, filters: [] }; calls.push(q); return Promise.resolve(respond(q) ?? { data: null, error: null }) },
  }
}

const rejectsWith = (p, status, message) => assert.rejects(p, (e) => {
  assert.ok(e instanceof ApiError, `應該是 ApiError：${e}`)
  assert.equal(e.status, status)
  if (message instanceof RegExp) assert.match(e.message, message)
  else if (message) assert.equal(e.message, message)
  return true
})

const quiet = async (fn) => { const orig = console.error; console.error = () => {}; try { return await fn() } finally { console.error = orig } }

// ── 排程健康 ──
test('getCronHealth：每個排程加上 status，http 讀不到時是 null', async () => {
  const db = fakeDb((q) => (q.table === 'cron_health'
    ? { data: [{ jobname: 'a', active: true, last_status: 'failed', last_success_at: 'x' }, { jobname: 'b', active: false }], error: null }
    : { data: null, error: { message: 'boom' } }))
  const out = await svc.getCronHealth({ db })
  assert.deepEqual(out.jobs.map((j) => [j.jobname, j.status]), [['a', 'failing'], ['b', 'disabled']])
  assert.equal(out.http, null)
  assert.ok(!Number.isNaN(Date.parse(out.now)))
  assert.deepEqual(db.calls[0].filters, [['order', 'jobname']])
})

test('getCronHealth：view 不存在 → 500 加 migration 說明；其他錯誤 → 中文說明附原文', async () => {
  const missing = fakeDb((q) => (q.table === 'cron_health' ? { data: null, error: { message: 'relation "cron_health" does not exist' } } : { data: {}, error: null }))
  await rejectsWith(svc.getCronHealth({ db: missing }), 500, '資料庫還沒更新，需先執行 supabase/migrations/20270128_cron_health.sql。')
  const other = fakeDb((q) => (q.table === 'cron_health' ? { data: null, error: { message: 'weird failure' } } : { data: {}, error: null }))
  await quiet(() => rejectsWith(svc.getCronHealth({ db: other }), 500, /（weird failure）$/))
})

// ── 舊賽程順延 ──
test('delayLegacySchedule：affectedWeek 不合法 → 400', async () => {
  for (const bad of [undefined, 0, -1, 1.5, 'abc']) await rejectsWith(svc.delayLegacySchedule(bad, { db: fakeDb(() => null) }), 400, 'affectedWeek 必須是大於等於 1 的整數')
})

test('delayLegacySchedule：三張表的日期都 +7 天，回傳更新筆數與訊息', async () => {
  const db = fakeDb((q) => {
    if (q.action !== 'select') return { error: null }
    if (q.table === 'schedule_date') return { data: [{ week_id: 5, week_start: '2026-05-04', week_end: '2026-05-10' }], error: null }
    if (q.table === 'league_schedule') return { data: [{ id: 'ls1', week_number: 5, week_start: '2026-05-04', week_end: '2026-05-10' }], error: null }
    if (q.table === 'league_matchups') return { data: [{ id: 'm1', week_number: 5, start_date: '2026-05-04', end_date: '2026-05-10' }], error: null }
  })
  const out = await svc.delayLegacySchedule('4', { db })
  assert.deepEqual(out, {
    message: '第 4 週之後的賽程已全部順延 1 週（+7 天）',
    affectedWeek: 4,
    updated: { schedule_date: 1, league_schedule: 1, league_matchups: 1, league_matchups_date_mode: 'start_date/end_date' },
  })
  const upserts = db.calls.filter((q) => q.action === 'upsert')
  assert.deepEqual(upserts.map((q) => [q.table, q.payload]), [
    ['schedule_date', [{ week_id: 5, week_start: '2026-05-11', week_end: '2026-05-17' }]],
    ['league_schedule', [{ id: 'ls1', week_start: '2026-05-11', week_end: '2026-05-17' }]],
    ['league_matchups', [{ id: 'm1', start_date: '2026-05-11', end_date: '2026-05-17' }]],
  ])
  assert.deepEqual(db.calls[0].filters, [['gt', 'week_id', 4], ['order', 'week_id', { ascending: true }]])
})

test('delayLegacySchedule：league_matchups 沒有 start_date 欄位時改用 week_start／week_end', async () => {
  const db = fakeDb((q) => {
    if (q.action !== 'select') return { error: null }
    if (q.table === 'league_matchups') return /start_date/.test(q.columns) ? { data: null, error: { message: 'column does not exist' } } : { data: [{ id: 'm1', week_start: '2026-05-04', week_end: '2026-05-10' }], error: null }
    return { data: [], error: null }
  })
  const out = await svc.delayLegacySchedule(4, { db })
  assert.deepEqual(out.updated, { schedule_date: 0, league_schedule: 0, league_matchups: 1, league_matchups_date_mode: 'week_start/week_end' })
  assert.deepEqual(db.calls.find((q) => q.action === 'upsert').payload, [{ id: 'm1', week_start: '2026-05-11', week_end: '2026-05-17' }])
})

test('delayLegacySchedule：各步驟失敗的訊息與遷移前相同；預期外的錯誤 → 500 伺服器發生錯誤', async () => {
  const failAt = (table, action) => fakeDb((q) => (q.table === table && q.action === action ? { data: null, error: { message: 'x' } } : { data: q.action === 'select' ? [{ id: 1, week_id: 9 }] : null, error: null }))
  await rejectsWith(svc.delayLegacySchedule(1, { db: failAt('schedule_date', 'select') }), 500, '讀取賽程日期失敗')
  await rejectsWith(svc.delayLegacySchedule(1, { db: failAt('schedule_date', 'upsert') }), 500, '更新賽程日期失敗')
  await rejectsWith(svc.delayLegacySchedule(1, { db: failAt('league_schedule', 'select') }), 500, '讀取聯盟賽程資料失敗')
  await rejectsWith(svc.delayLegacySchedule(1, { db: failAt('league_schedule', 'upsert') }), 500, '更新聯盟賽程資料失敗')
  await rejectsWith(svc.delayLegacySchedule(1, { db: failAt('league_matchups', 'select') }), 500, '讀取聯盟對戰資料失敗')
  await rejectsWith(svc.delayLegacySchedule(1, { db: failAt('league_matchups', 'upsert') }), 500, '更新聯盟對戰資料失敗')
  const throwing = { from: () => { throw new Error('connection lost') } }
  await quiet(() => rejectsWith(svc.delayLegacySchedule(1, { db: throwing }), 500, '伺服器發生錯誤'))
})

// ── 週次表 ──
const M = (id, s, e) => ({ season: 2027, kind: 'matchup', week_id: id, week_start: s, week_end: e, label: null, matchup_week_id: null })
const A = (id, s, e, owner) => ({ season: 2027, kind: 'add', week_id: id, week_start: s, week_end: e, label: null, matchup_week_id: owner })
const SEASON_ROWS = [M(1, '2027-03-29', '2027-04-04'), M(2, '2027-04-05', '2027-04-11'), M(3, '2027-04-12', '2027-04-18'), A(1, '2027-03-29', '2027-04-04', 1), A(2, '2027-04-05', '2027-04-11', 2)]

test('parseScheduleSeason：不是整數、超出範圍、舊表賽季 → 400', () => {
  assert.equal(svc.parseScheduleSeason('2027'), 2027)
  for (const bad of [null, 'abc', 1999, 2201, 2027.5]) assert.throws(() => svc.parseScheduleSeason(bad), (e) => e.status === 400 && e.message === '賽季不正確')
  assert.throws(() => svc.parseScheduleSeason(2026), (e) => e.status === 400 && /2026 賽季的週次還在舊的 schedule_date/.test(e.message))
})

test('getScheduleWeeks：依種類分開；range=1 附上例行賽範圍（排除模擬賽程）', async () => {
  const db = fakeDb((q) => {
    if (q.table === 'schedule_week') return { data: SEASON_ROWS, error: null }
    if (q.table === 'cpbl_schedule') return q.columns === 'uuid' ? { count: 120 } : { data: [{ date: q.filters.some((f) => f[0] === 'order' && f[2]?.ascending === false) ? '2027-09-30' : '2027-03-28' }], error: null }
  })
  const out = await svc.getScheduleWeeks('2027', { withRange: true, db })
  assert.equal(out.season, 2027)
  assert.equal(out.matchup.length, 3); assert.equal(out.add.length, 2)
  assert.deepEqual(out.range, { first: '2027-03-28', last: '2027-09-30', games: 120 })
  assert.ok(db.calls.filter((q) => q.table === 'cpbl_schedule').every((q) => q.filters.some((f) => f[0] === 'or' && f[1] === 'remark.is.null,remark.neq.SIM_SEASON')))
  const noRange = await svc.getScheduleWeeks(2027, { db })
  assert.equal(noRange.range, undefined)
})

test('getScheduleWeeks：讀取失敗 → 500「讀取失敗：…（資料表 schedule_week 建好了嗎？）」', async () => {
  const db = fakeDb(() => ({ data: null, error: { message: 'relation "schedule_week" does not exist' } }))
  await quiet(() => rejectsWith(svc.getScheduleWeeks(2027, { db }), 500, /^讀取失敗：.*（資料表 schedule_week 建好了嗎？）$/))
})

test('replaceScheduleWeeks：種類錯誤 400；驗證失敗 400 附 rowErrors；拿掉還有異動週指向的對戰週 409', async () => {
  const db = fakeDb((q) => (q.table === 'schedule_week' && q.action === 'select' ? { data: SEASON_ROWS, error: null } : { error: null }))
  await rejectsWith(svc.replaceScheduleWeeks({ season: 2027, kind: 'x', weeks: [] }, { db }), 400, '種類不正確')
  await assert.rejects(svc.replaceScheduleWeeks({ season: 2027, kind: 'matchup', weeks: [{ week_id: 1, week_start: 'bad', week_end: '2027-04-04' }] }, { db }), (e) => {
    assert.equal(e.status, 400); assert.equal(e.message, '有 1 列需要修正'); assert.match(e.extra.rowErrors[0], /開始日期不正確/); return true
  })
  await rejectsWith(svc.replaceScheduleWeeks({ season: 2027, kind: 'matchup', weeks: [M(1, '2027-03-29', '2027-04-04')] }, { db }), 409, /對戰週 2 還有異動週指向它/)
  assert.equal(db.calls.filter((q) => q.action !== 'select').length, 0) // 都沒寫入
})

test('replaceScheduleWeeks：先 upsert 再刪掉不在清單裡的；JSON 是 null 時和遷移前一樣回 500', async () => {
  const db = fakeDb((q) => (q.table === 'schedule_week' && q.action === 'select' ? { data: SEASON_ROWS, error: null } : { error: null }))
  const weeks = [M(1, '2027-03-29', '2027-04-04'), M(2, '2027-04-05', '2027-04-11'), M(3, '2027-04-12', '2027-04-18'), M(4, '2027-04-19', '2027-04-25')]
  const out = await svc.replaceScheduleWeeks({ season: 2027, kind: 'matchup', weeks }, { db })
  assert.equal(out.season, 2027); assert.deepEqual(out.warnings, [])
  const writes = db.calls.filter((q) => q.action !== 'select')
  assert.deepEqual(writes.map((q) => q.action), ['upsert', 'delete'])
  assert.equal(writes[0].payload.length, 4); assert.equal(writes[0].payload[3].kind, 'matchup'); assert.ok(writes[0].payload[3].updated_at)
  assert.deepEqual(writes[1].filters, [['eq', 'season', 2027], ['eq', 'kind', 'matchup'], ['not', 'week_id', 'in', '(1,2,3,4)']])
  await quiet(() => rejectsWith(svc.replaceScheduleWeeks(null, { db }), 500, '伺服器發生錯誤'))
})

test('delayScheduleWeeks dry：回傳順延計畫與各聯盟（不含 map），不寫入', async () => {
  const leagueWeeks = [
    { league_id: 'L1', week_number: 1, week_type: 'regular_season', week_start: '2027-03-29', week_end: '2027-04-04' },
    { league_id: 'L1', week_number: 2, week_type: 'makeup', week_start: '2027-04-05', week_end: '2027-04-11' },
    { league_id: 'L2', week_number: 1, week_type: 'regular_season', week_start: '2027-03-29', week_end: '2027-04-04' },
  ]
  const db = fakeDb((q) => {
    if (q.table === 'schedule_week') return { data: SEASON_ROWS, error: null }
    if (q.table === 'league_schedule') return { data: leagueWeeks, error: null }
    if (q.table === 'league_settings') return { data: [{ league_id: 'L1', league_name: '甲' }], error: null }
    if (q.table === 'league_statuses') return { data: [{ league_id: 'L2', status: 'finished' }], error: null }
    if (q.table === 'league_matchups') return { data: [], error: null }
  })
  const out = await svc.delayScheduleWeeks({ season: 2027, week_id: 1, dry: true }, { db })
  assert.equal(out.dry, true); assert.equal(out.season, 2027)
  assert.deepEqual(out.removed, { week_id: 3, start: '2027-04-12', end: '2027-04-18' })
  assert.equal(out.leagues.length, 2)
  assert.equal(out.leagues[0].name, '甲'); assert.equal(out.leagues[0].consume_week, 2); assert.equal('map' in out.leagues[0], false)
  assert.deepEqual(out.leagues[1], { league_id: 'L2', name: 'L2', status: 'finished', skip: '聯盟已結束' })
  assert.equal(db.calls.filter((q) => q.action !== 'select').length, 0)
  await rejectsWith(svc.delayScheduleWeeks({ season: 2027, week_id: 99 }, { db }), 400, '找不到第 99 週')
})

// ── route：存取權限與請求格式 ──
test('三支 route 都只有網站管理員能用；不是管理員時不會碰資料庫', async () => {
  const orig = _auth.requireSiteAdmin
  _auth.requireSiteAdmin = async () => ({ errorResponse: Response.json({ success: false, error: '沒有權限' }, { status: 403 }) })
  try {
    const routes = {
      'cron-health': await import('../src/app/api/admin/cron-health/route.js'),
      'schedule-delay': await import('../src/app/api/admin/schedule-delay/route.js'),
      'schedule-weeks': await import('../src/app/api/admin/schedule-weeks/route.js'),
    }
    const hits = [[routes['cron-health'].GET], [routes['schedule-delay'].POST], [routes['schedule-weeks'].GET], [routes['schedule-weeks'].PUT], [routes['schedule-weeks'].POST]]
    for (const [handler] of hits) {
      const res = await handler(new Request('http://x/api/admin/x?season=2027', { method: 'POST', body: '{}' }))
      assert.equal(res.status, 403)
    }
    assert.equal(routes['cron-health'].dynamic, 'force-dynamic')
  } finally { _auth.requireSiteAdmin = orig }
})

test('route：請求內容不是 JSON → 400；參數錯誤的訊息照舊', async () => {
  const orig = _auth.requireSiteAdmin
  _auth.requireSiteAdmin = async () => ({ userId: 'admin' })
  try {
    const delay = await import('../src/app/api/admin/schedule-delay/route.js')
    const weeks = await import('../src/app/api/admin/schedule-weeks/route.js')
    let res = await delay.POST(new Request('http://x', { method: 'POST', body: 'not json' }))
    assert.equal(res.status, 400); assert.deepEqual(await res.json(), { success: false, error: '請求內容格式不正確' })
    res = await delay.POST(new Request('http://x', { method: 'POST', body: JSON.stringify({ affectedWeek: 0 }) }))
    assert.equal(res.status, 400); assert.deepEqual(await res.json(), { success: false, error: 'affectedWeek 必須是大於等於 1 的整數' })
    res = await weeks.GET(new Request('http://x/api/admin/schedule-weeks?season=2026'))
    assert.equal(res.status, 400); assert.match((await res.json()).error, /2026 賽季的週次還在舊的/)
    res = await weeks.PUT(new Request('http://x', { method: 'PUT', body: JSON.stringify({ season: 'x' }) }))
    assert.equal(res.status, 400); assert.deepEqual(await res.json(), { success: false, error: '賽季不正確' })
  } finally { _auth.requireSiteAdmin = orig }
})

// ── 季別接上 season.js ──
test('週次管理的可選賽季跟著 CURRENT_SEASON，舊表賽季（2026）不列', () => {
  assert.ok(scheduleWeekSeasons().includes(CURRENT_SEASON))
  assert.deepEqual(scheduleWeekSeasons(2027), [2027, 2028, 2029, 2030]) // 和改造前寫死的清單相同
  assert.deepEqual(scheduleWeekSeasons(2028), [2027, 2028, 2029, 2030, 2031])
})

// ── 排程執行紀錄 ──
test('getCronRuns：呼叫 cron_recent_runs，筆數預設 20、上限 50、不合法的用預設', async () => {
  const db = fakeDb(() => ({ data: [{ run_id: 1, status: 'succeeded' }], error: null }))
  const out = await svc.getCronRuns('cpbl-live-tick', undefined, { db })
  assert.deepEqual(out, { jobname: 'cpbl-live-tick', runs: [{ run_id: 1, status: 'succeeded' }], business: [] })
  assert.deepEqual(db.calls[0].payload, { p_jobname: 'cpbl-live-tick', p_limit: 20 })
  for (const [input, want] of [['5', 5], ['999', 50], ['0', 20], ['-3', 20], ['abc', 20], ['2.5', 20]]) {
    const d = fakeDb(() => ({ data: [], error: null }))
    await svc.getCronRuns('x', input, { db: d })
    assert.equal(d.calls[0].payload.p_limit, want, `limit=${input}`)
  }
})

test('getCronRuns：缺少或過長的排程名稱 → 400，不會查資料庫', async () => {
  const db = fakeDb(() => ({ data: [], error: null }))
  for (const bad of [undefined, null, '', '   ', 'a'.repeat(101), 42]) await rejectsWith(svc.getCronRuns(bad, 20, { db }), 400, '缺少排程名稱')
  assert.equal(db.calls.length, 0)
})

test('getCronRuns：只有 matchup-rollover 會附業務結果', async () => {
  const db = fakeDb((q) => (q.table === 'cron_business_runs' ? { data: [{ id: 7, ran_at: 't', ok: false, error: 'e' }], error: null } : { data: [], error: null }))
  const roll = await svc.getCronRuns('matchup-rollover', 10, { db })
  assert.deepEqual(roll.business, [{ id: 7, ran_at: 't', ok: false, error: 'e' }])
  assert.equal(db.calls.find((q) => q.table === 'cron_business_runs').columns, 'id, ran_at, ok, error')
  assert.ok(db.calls.some((q) => q.table === 'cron_business_runs' && q.filters.some((f) => f[0] === 'limit' && f[1] === 10)))
  const other = fakeDb(() => ({ data: [], error: null }))
  await svc.getCronRuns('trade-cycle', 10, { db: other })
  assert.ok(!other.calls.some((q) => q.table === 'cron_business_runs'))
})

test('getCronRuns：只有「找不到函式」才說 migration 沒執行；permission denied 等不能被誤判', async () => {
  const MSG = '資料庫還沒更新，需先執行 supabase/migrations/20270161_cron_recent_runs.sql。'
  for (const error of [{ code: 'PGRST202', message: 'x' }, { code: '42883', message: 'function public.cron_recent_runs(text, integer) does not exist' }]) {
    await rejectsWith(svc.getCronRuns('a', 20, { db: fakeDb(() => ({ data: null, error })) }), 500, MSG)
  }
  const denied = fakeDb(() => ({ data: null, error: { code: '42501', message: 'permission denied for function cron_recent_runs' } }))
  await assert.rejects(quiet(() => svc.getCronRuns('a', 20, { db: denied })), (e) => { assert.notEqual(e.message, MSG); assert.match(e.message, /permission denied/); return true })
  // 其他物件不存在（沒帶 code 時比對訊息，也要有函式名稱）
  const other = fakeDb(() => ({ data: null, error: { message: 'relation "something_else" does not exist' } }))
  await assert.rejects(quiet(() => svc.getCronRuns('a', 20, { db: other })), (e) => { assert.notEqual(e.message, MSG); return true })
})

test('getCronHealth：permission denied 不會被說成 migration 沒執行；PGRST205 才是', async () => {
  const denied = fakeDb((q) => (q.table === 'cron_health' ? { data: null, error: { code: '42501', message: 'permission denied for view cron_health' } } : { data: {}, error: null }))
  await assert.rejects(quiet(() => svc.getCronHealth({ db: denied })), (e) => { assert.doesNotMatch(e.message, /還沒更新/); return true })
  const gone = fakeDb((q) => (q.table === 'cron_health' ? { data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.cron_health' in the schema cache" } } : { data: {}, error: null }))
  await rejectsWith(svc.getCronHealth({ db: gone }), 500, '資料庫還沒更新，需先執行 supabase/migrations/20270128_cron_health.sql。')
})

test('getCronRuns：函式不存在 → 500 加 migration 說明；其他錯誤附原文', async () => {
  const missing = fakeDb(() => ({ data: null, error: { message: 'Could not find the function public.cron_recent_runs in the schema cache' } }))
  await rejectsWith(svc.getCronRuns('a', 20, { db: missing }), 500, '資料庫還沒更新，需先執行 supabase/migrations/20270161_cron_recent_runs.sql。')
  const other = fakeDb(() => ({ data: null, error: { message: 'weird failure' } }))
  await quiet(() => rejectsWith(svc.getCronRuns('a', 20, { db: other }), 500, /（weird failure）$/))
})
