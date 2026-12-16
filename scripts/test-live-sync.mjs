// 即時同步（src/lib/server/domains/adminCpbl/cpblLiveSync.js）的測試：全部用「記憶體假資料庫」，不碰正式資料庫、不打官網、不扣 Scrape.do 額度。
//   node --no-warnings --conditions=react-server scripts/test-live-sync.mjs
import './ensure-react-server.mjs' // 必須是第一個 import
import { fakeDb } from './fake-db.mjs'
import { planGame, runLiveTick, validateConfig, DEFAULT_CONFIG, buildStatus, loadUsage } from '../src/lib/server/domains/adminCpbl/cpblLiveSync.js'

let pass = 0, fail = 0
const ok = (cond, name, extra) => { if (cond) { pass++ } else { fail++; console.log('✗', name, extra ?? '') } }
const eq = (a, b, name) => ok(JSON.stringify(a) === JSON.stringify(b), name, `got ${JSON.stringify(a)} want ${JSON.stringify(b)}`)

const MIN = 60000
const at = (hhmm, date = '2027-04-10') => new Date(`${date}T${hhmm}:00+08:00`)
const cfg = { ...DEFAULT_CONFIG, enabled: true }

// ═══ A. planGame：每個階段的邊界 ═══════════════════════════════════════
{
  const g = { kindCode: 'A', start: at('18:35') }
  const p = (row, hhmm, c = cfg) => planGame(g, row, c, at(hhmm))
  eq(p(undefined, '17:54').phase, 'waiting', 'A1 開賽前 41 分還在等')
  eq(p(undefined, '17:54').due, false, 'A2 窗口前不抓')
  ok(p(undefined, '17:55').phase === 'pre' && p(undefined, '17:55').due, 'A3 開賽前 40 分第一次抓')
  ok(!p({ fetched_at: at('17:55').toISOString() }, '17:59').due, 'A4 賽前 4 分鐘還不到')
  ok(p({ fetched_at: at('17:55').toISOString() }, '18:00').due, 'A5 賽前滿 5 分鐘到期')
  ok(p({ fetched_at: at('17:55').toISOString() }, '17:59').intervalMin === 5, 'A6 賽前間隔 5')
  eq(p({ fetched_at: at('18:30').toISOString() }, '18:34').phase, 'pre', 'A7 開賽前 1 分還是賽前')
  eq(p({ fetched_at: at('18:30').toISOString() }, '18:35').phase, 'live', 'A8 開賽那一刻轉比賽中')
  ok(p({ fetched_at: at('18:30').toISOString() }, '18:35').due, 'A9 開賽時距上次 5 分、已超過 3 分，馬上抓')
  ok(!p({ fetched_at: at('18:35').toISOString() }, '18:37').due, 'A10 比賽中 2 分不到期')
  ok(p({ fetched_at: at('18:35').toISOString() }, '18:38').due, 'A11 比賽中滿 3 分到期')
  ok(p({ fetched_at: at('18:35').toISOString() }, '18:37').intervalMin === 3, 'A12 比賽中間隔 3')
  // 誤差：排程可能早 20 秒
  ok(planGame(g, { fetched_at: new Date(at('18:35').getTime() + 0).toISOString() }, cfg, new Date(at('18:38').getTime() - 20000)).due, 'A13 差 20 秒內算到期（排程誤差）')
  ok(!planGame(g, { fetched_at: at('18:35').toISOString() }, cfg, new Date(at('18:38').getTime() - 30000)).due, 'A14 差 30 秒以上不算')
  // 賽後
  const fin = { finished: true, finished_at: at('21:10').toISOString(), fetched_at: at('21:10').toISOString() }
  eq(p(fin, '21:12').phase, 'post', 'A15 結束後是賽後')
  ok(!p(fin, '21:14').due, 'A16 賽後 4 分鐘不到期')
  ok(p(fin, '21:15').due, 'A17 賽後滿 5 分鐘到期')
  eq(p(fin, '21:15').intervalMin, 5, 'A18 賽後間隔 5')
  eq(p({ ...fin, fetched_at: at('21:35').toISOString() }, '21:41').phase, 'done', 'A19 結束後超過 30 分（21:41）不再抓')
  eq(p({ ...fin, fetched_at: at('21:35').toISOString() }, '21:41').due, false, 'A20 賽後窗口過了 due=false')
  eq(p({ ...fin, fetched_at: at('21:35').toISOString() }, '21:40').due, true, 'A21 結束後剛好 30 分仍可抓最後一次')
  eq(p({ ...fin, fetched_at: at('21:30').toISOString() }, '21:40').phase, 'post', 'A22 結束後 30 分整內仍是賽後（21:40）')
  eq(p({ finished: true, finished_at: null }, '21:12').phase, 'done', 'A23 沒有 finished_at 的已結束比賽（舊資料）不當賽後')
  eq(p({ finished: true, finished_at: at('10:00', '2027-04-09').toISOString() }, '21:12').phase, 'done', 'A24 昨天結束的不抓')
  // 失敗也算一次嘗試（避免官網還沒有時每分鐘猛打）
  ok(!p({ last_error_at: at('17:55').toISOString() }, '17:57').due, 'A25 賽前失敗後 2 分鐘不再試')
  ok(p({ last_error_at: at('17:55').toISOString() }, '18:00').due, 'A26 失敗後同樣依間隔重試')
  // 逾時
  eq(planGame(g, {}, cfg, new Date(at('18:35').getTime() + 8 * 3600e3 + MIN)).phase, 'stale', 'A28 開賽超過 8 小時沒結束不再抓')
  // 自訂設定
  const c2 = { ...cfg, pre_minutes: 10, pre_interval_min: 2, live_interval_min: 1, post_interval_min: 10, post_minutes: 60 }
  eq(planGame(g, undefined, c2, at('18:24')).phase, 'waiting', 'A29 自訂賽前 10 分：18:24 還在等')
  eq(planGame(g, undefined, c2, at('18:25')).phase, 'pre', 'A30 自訂賽前 10 分：18:25 開始')
  eq(planGame(g, { fetched_at: at('18:36').toISOString() }, c2, at('18:37')).due, true, 'A31 自訂比賽中 1 分')
  eq(planGame(g, { finished: true, finished_at: at('21:10').toISOString(), fetched_at: at('21:10').toISOString() }, c2, at('22:09')).phase, 'post', 'A32 自訂賽後 60 分：22:09 仍在賽後')
  eq(planGame(g, { finished: true, finished_at: at('21:10').toISOString(), fetched_at: at('22:00').toISOString() }, c2, at('22:11')).phase, 'done', 'A33 自訂賽後 60 分：22:11 結束')
  // 二軍
  const gd = { kindCode: 'D', start: at('13:00') }
  eq(planGame(gd, undefined, cfg, at('16:30')).phase, 'skip', 'A34 二軍預設不抓')
  const cm = { ...cfg, include_minor: true }
  eq(planGame(gd, undefined, cm, at('14:00')).phase, 'waiting', 'A35 二軍開賽 3 小時前等待')
  ok(planGame(gd, undefined, cm, at('16:00')).due, 'A36 二軍開賽 3 小時後抓')
  ok(!planGame(gd, { fetched_at: at('16:00').toISOString() }, cm, at('16:20')).due, 'A37 二軍 30 分間隔')
  ok(planGame(gd, { fetched_at: at('16:00').toISOString() }, cm, at('16:30')).due, 'A38 二軍滿 30 分到期')
  eq(planGame(gd, { finished: true, finished_at: at('16:10').toISOString() }, cm, at('16:20')).phase, 'done', 'A39 二軍結束後不再抓')
  eq(planGame({ kindCode: 'G', start: at('13:00') }, undefined, cfg, at('13:30')).phase, 'live', 'A40 春訓比照一軍')
  eq(planGame({ kindCode: 'A', start: null }, undefined, cfg, at('13:30')).phase, 'skip', 'A41 沒有開賽時間不抓')
}

// ═══ B. validateConfig ═══════════════════════════════════════════════
{
  eq(validateConfig({ enabled: true, live_interval_min: 2 }).value, { enabled: true, live_interval_min: 2 }, 'B1 合法設定')
  ok(validateConfig({ live_interval_min: 0 }).error, 'B2 間隔 0 拒絕')
  ok(validateConfig({ live_interval_min: 61 }).error, 'B3 間隔 61 拒絕')
  ok(validateConfig({ live_interval_min: 1.5 }).error, 'B4 小數拒絕')
  ok(validateConfig({ live_interval_min: 'abc' }).error, 'B5 文字拒絕')
  ok(validateConfig({ enabled: 'yes' }).error, 'B6 開關要是布林')
  ok(validateConfig({ pre_minutes: -1 }).error, 'B7 負數拒絕')
  ok(validateConfig({ max_games_per_run: 21 }).error, 'B8 每輪場數上限')
  eq(validateConfig({ evil: 1, hack: 'x' }).value, {}, 'B9 未知欄位忽略')
  eq(validateConfig({ monthly_credit_cap: 0 }).value, { monthly_credit_cap: 0 }, 'B10 上限 0 合法（不限制）')
  eq(validateConfig({ pre_minutes: '40' }).value, { pre_minutes: 40 }, 'B11 數字字串轉整數')
}

// ═══ C. 整天時間軸模擬：每分鐘一次心跳 ═══════════════════════════════════
const sched = (extra = {}) => ({ uuid: Math.random().toString(36), date: '2027-04-10', game_no: 1, time: at('18:35').toISOString(), is_postponed: false, major_game: true, stage: 'regular_season', remark: null, away: '統一獅', home: '中信兄弟', ...extra })
const box = (finished, away = 3, home = 2) => ({ status: finished ? 3 : 2, statusText: finished ? '比賽結束' : '進行中', finished, away: { teamName: '統一獅', runs: away }, home: { teamName: '中信兄弟', runs: home } })

async function simulate({ games, finishAt, from = '17:00', to = '22:30', config = {}, pre = {}, ...opts }) {
  const db = fakeDb({ cpbl_schedule: games, cpbl_live_config: [{ id: 1, ...DEFAULT_CONFIG, enabled: true, ...config }] })
  for (const r of pre.boxes || []) db.t.cpbl_game_boxscores.push(r)
  const calls = [] // [{ at, key }]
  let cur = null
  const fetchBox = async ({ year, kindCode, gameSno }) => {
    calls.push({ at: cur.toISOString(), hm: cur.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei' }), key: `${year}-${kindCode}-${gameSno}` })
    const fin = finishAt?.[`${year}-${kindCode}-${gameSno}`]
    const prog = opts.stallFrom && cur >= at(opts.stallFrom) ? at(opts.stallFrom) : cur // 比賽有在進行：比分隨時間變；stallFrom 之後完全不動
    return { ...box(!!fin && cur >= at(fin), Math.floor(prog / (7 * MIN)) % 50, 0), statusText: opts.statusText?.(cur) ?? (fin && cur >= at(fin) ? '比賽結束' : '進行中') }
  }
  for (let t = at(from).getTime(); t <= at(to).getTime(); t += MIN) { cur = new Date(t); await runLiveTick(db, { now: cur, fetchBox, delayMs: 0 }) }
  return { db, calls }
}
const hms = (calls, key) => calls.filter((c) => c.key === key).map((c) => c.hm)

{
  const { db, calls } = await simulate({ games: [sched()], finishAt: { '2027-A-1': '21:10' } })
  const h = hms(calls, '2027-A-1')
  eq(h[0], '17:55', 'C1 開賽前 40 分（17:55）第一次抓')
  const pre = h.filter((x) => x < '18:35')
  eq(pre, ['17:55', '18:00', '18:05', '18:10', '18:15', '18:20', '18:25', '18:30'], 'C2 賽前每 5 分鐘')
  const live = h.filter((x) => x >= '18:35' && x <= '21:10')
  ok(live[0] === '18:35', 'C3 開賽那分鐘就抓（上次 18:30 已超過 3 分？沒有，應 18:35 起算）', JSON.stringify(live.slice(0, 4)))
  const gaps = live.slice(1).map((x, i) => (Number(x.slice(0, 2)) * 60 + Number(x.slice(3))) - (Number(live[i].slice(0, 2)) * 60 + Number(live[i].slice(3))))
  ok(gaps.every((g) => g === 3), 'C4 比賽中每 3 分鐘', JSON.stringify(gaps))
  const post = h.filter((x) => x > '21:10')
  ok(post.length > 0 && post[0] >= '21:10', 'C5 賽後有再抓')
  ok(post.every((x) => x <= '21:41'), 'C6 賽後最晚抓到 21:41（結束後 30 分）', JSON.stringify(post))
  const pgaps = post.slice(1).map((x, i) => (Number(x.slice(0, 2)) * 60 + Number(x.slice(3))) - (Number(post[i].slice(0, 2)) * 60 + Number(post[i].slice(3))))
  ok(pgaps.length > 0 && pgaps.every((g) => g === 5), 'C7 賽後每 5 分鐘', JSON.stringify(pgaps))
  const row = db.t.cpbl_game_boxscores[0]
  eq(row.finished, true, 'C9 最後狀態是已結束')
  eq(row.finished_at, at('21:11').toISOString(), 'C10 finished_at＝第一次看到結束的時間（21:11，不被賽後更新往後推）')
  ok(row.fetch_count === h.length, 'C11 fetch_count 與實際次數一致', `${row.fetch_count} vs ${h.length}`)
  const lastFetch = h[h.length - 1]
  eq(lastFetch, '21:41', 'C12 最後一次剛好在結束後 30 分')
  const runs = db.t.cpbl_live_runs
  ok(runs.length === h.length, 'C13 每次有抓都有一筆紀錄；空轉不記錄', `${runs.length} vs ${h.length}`)
  ok(runs.every((r) => r.status === 'ok' && r.processed === 1), 'C14 紀錄都是 ok 且 processed=1')
}

// ═══ D. 同一天多場、特殊賽程 ═══════════════════════════════════════════
{
  const games = [
    sched({ game_no: 1, time: at('18:35').toISOString() }),
    sched({ game_no: 2, time: at('18:35').toISOString(), away: '富邦悍將', home: '味全龍' }),
    sched({ game_no: 3, time: at('18:35').toISOString() }),
    sched({ game_no: 4, time: at('18:35').toISOString(), is_postponed: true }),                 // 延賽：不抓
    sched({ game_no: 9001, time: at('18:35').toISOString(), remark: 'SIM_SEASON' }),            // 模擬賽程：不抓
    sched({ game_no: 5, time: at('13:05').toISOString(), major_game: false }),                  // 二軍：預設不抓
    sched({ game_no: 6, time: at('18:35').toISOString(), stage: 'spring_training' }),           // 春訓：照抓
    sched({ game_no: 7, time: at('18:35', '2027-04-11').toISOString(), date: '2027-04-11' }),  // 明天的：還沒到窗口
  ]
  const { db, calls } = await simulate({ games, from: '18:30', to: '18:40' })
  const keys = [...new Set(calls.map((c) => c.key))].sort()
  eq(keys, ['2027-A-1', '2027-A-2', '2027-A-3', '2027-G-6'], 'D1 只抓一軍＋春訓；延賽／模擬／二軍／明天都不抓')
  ok(!db.t.cpbl_game_boxscores.some((r) => r.game_no === 4 || r.game_no === 9001 || r.game_no === 5 || r.game_no === 7), 'D2 沒有替不該抓的場次建立紀錄')
  // 同一分鐘的多場放在同一輪
  const runs = db.t.cpbl_live_runs.filter((r) => r.processed > 0)
  ok(runs.some((r) => r.processed === 4), 'D3 4 場同一輪一起抓', JSON.stringify(runs.map((r) => r.processed)))

  // 二軍啟用
  const m = await simulate({ games: [sched({ game_no: 5, time: at('13:05').toISOString(), major_game: false })], finishAt: { '2027-D-5': '16:40' }, from: '13:00', to: '18:00', config: { include_minor: true } })
  const mh = hms(m.calls, '2027-D-5')
  eq(mh[0], '16:05', 'D4 二軍開賽 3 小時後（16:05）才抓')
  eq(mh, ['16:05', '16:35', '17:05'], 'D5 二軍每 30 分鐘一次，抓到看見結束（17:05）為止')
  eq(m.db.t.cpbl_game_boxscores[0].finished, true, 'D6 二軍最後狀態已結束')
  ok(!mh.some((x) => x > '17:05'), 'D7 二軍結束後不再抓（二軍沒有賽後窗口）', JSON.stringify(mh))
}

// ═══ E. 安全閥：開關、斷路器、額度、鎖、錯誤 ═══════════════════════════════
const mk = (config = {}, extra = {}) => fakeDb({ cpbl_schedule: [sched(), ...(extra.games || [])], cpbl_live_config: [{ id: 1, ...DEFAULT_CONFIG, enabled: true, ...config }], ...(extra.seed || {}) })
const NOW = at('18:40') // 比賽中、第一次抓
let nCalls = 0
const okFetch = async () => { nCalls++; return box(false) }
{
  // 關閉
  let db = mk({ enabled: false }); nCalls = 0
  let r = await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0 })
  ok(r.status === 'disabled' && nCalls === 0, 'E1 總開關關閉：一個請求都不送')
  ok(db.t.cpbl_live_runs.length === 0, 'E2 關閉時不寫紀錄（不灌爆）')
  // 沒有設定列：預設是關
  db = fakeDb({ cpbl_schedule: [sched()] }); nCalls = 0
  r = await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0 })
  ok(r.status === 'disabled' && nCalls === 0, 'E3 設定列不存在＝預設關閉')
  // 手動執行不看總開關
  db = mk({ enabled: false }); nCalls = 0
  r = await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0, trigger: 'manual' })
  ok(r.status === 'ok' && nCalls === 1, 'E4 手動執行一輪（關閉時也可以）')
  ok(db.t.cpbl_live_runs[0].trigger === 'manual', 'E5 紀錄標示手動')
  // 沒有到期
  db = mk(); nCalls = 0
  await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0 })
  r = await runLiveTick(db, { now: new Date(NOW.getTime() + MIN), fetchBox: okFetch, delayMs: 0 })
  ok(r.status === 'idle' && nCalls === 1, 'E6 1 分鐘後沒有到期，不抓')
  eq(db.t.cpbl_live_runs.length, 1, 'E7 空轉不記錄')
  // 斷路器
  db = mk({}, { seed: { cpbl_scrape_state: [{ key: 'box', blocked_until: new Date(NOW.getTime() + 30 * MIN).toISOString() }] } }); nCalls = 0
  r = await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0 })
  ok(r.status === 'paused' && nCalls === 0, 'E8 官網擋住期間不抓')
  r = await runLiveTick(db, { now: new Date(NOW.getTime() + MIN), fetchBox: okFetch, delayMs: 0 })
  eq(db.t.cpbl_live_runs.length, 1, 'E9 暫停的紀錄 15 分鐘內只記一次')
  r = await runLiveTick(db, { now: new Date(NOW.getTime() + 31 * MIN), fetchBox: okFetch, delayMs: 0 })
  ok(r.status === 'ok' && nCalls === 1, 'E10 暫停期滿自動恢復')
  // 官網擋我們：抓的時候被擋
  db = mk(); nCalls = 0
  r = await runLiveTick(db, { now: NOW, delayMs: 0, fetchBox: async () => { throw new Error('官網把這個連線轉回首頁') } })
  ok(r.status === 'blocked', 'E11 被擋 → 狀態 blocked', r.status)
  const bu = db.t.cpbl_scrape_state.find((x) => x.key === 'box')
  ok(bu && Date.parse(bu.blocked_until) > NOW.getTime(), 'E12 寫入斷路器暫停時間')
  r = await runLiveTick(db, { now: new Date(NOW.getTime() + 3 * MIN), delayMs: 0, fetchBox: okFetch })
  ok(r.status === 'paused', 'E13 被擋之後下一輪直接暫停、不再送請求')
  // 本月用量上限
  db = mk({ monthly_credit_cap: 1000 }, { seed: { cpbl_live_runs: [{ id: 1, ran_at: at('10:00', '2027-04-02').toISOString(), status: 'ok', credits: 985 }] } }); nCalls = 0
  r = await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0 })
  ok(r.status === 'capped' && nCalls === 0, 'E14 985 + 預估 20 > 1000：停止')
  ok(/上限/.test(r.message), 'E15 說明含「上限」')
  db = mk({ monthly_credit_cap: 1000 }, { seed: { cpbl_live_runs: [{ id: 1, ran_at: at('10:00', '2027-04-02').toISOString(), status: 'ok', credits: 970 }] } }); nCalls = 0
  r = await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0 })
  ok(r.status === 'ok' && nCalls === 1, 'E16 970 + 20 = 990 ≤ 1000：照抓')
  db = mk({ monthly_credit_cap: 1000 }, { seed: { cpbl_live_runs: [{ id: 1, ran_at: at('10:00', '2027-03-31').toISOString(), status: 'ok', credits: 990 }] } }); nCalls = 0
  r = await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0 })
  ok(r.status === 'ok', 'E17 上個月的用量不算本月')
  db = mk({ monthly_credit_cap: 0 }, { seed: { cpbl_live_runs: [{ id: 1, ran_at: at('10:00', '2027-04-02').toISOString(), status: 'ok', credits: 999999 }] } })
  r = await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0 })
  ok(r.status === 'ok', 'E18 上限 0＝不限制')
  // Scrape.do 剩餘額度下限
  db = mk({ min_remaining_credits: 5000 }, { seed: { cpbl_live_runs: [{ id: 1, ran_at: at('18:00').toISOString(), status: 'ok', credits: 20, remaining: 5010 }] } }); nCalls = 0
  r = await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0 })
  ok(r.status === 'low_credits' && nCalls === 0, 'E19 剩餘 5010 − 預估 20 < 5000：停止')
  db = mk({ min_remaining_credits: 5000 }, { seed: { cpbl_live_runs: [{ id: 1, ran_at: at('18:00').toISOString(), status: 'ok', credits: 20, remaining: 9000 }] } })
  r = await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0 })
  ok(r.status === 'ok', 'E20 剩餘足夠：照抓')
  db = mk({ min_remaining_credits: 5000 }, { seed: { cpbl_live_runs: [{ id: 1, ran_at: at('18:00').toISOString(), status: 'ok', credits: 20, remaining: 100 }] } })
  r = await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0, trigger: 'manual' })
  ok(r.status === 'low_credits', 'E21 手動執行也受額度保護')
  // 鎖：兩個同時進來只有一個會抓
  db = mk(); nCalls = 0
  const slow = async () => { nCalls++; await new Promise((r) => setTimeout(r, 30)); return box(false) }
  const [a, b] = await Promise.all([runLiveTick(db, { now: NOW, fetchBox: slow, delayMs: 0 }), runLiveTick(db, { now: NOW, fetchBox: slow, delayMs: 0 })])
  eq([a.status, b.status].sort(), ['locked', 'ok'], 'E22 同時兩輪：一個執行、一個被鎖擋下')
  eq(nCalls, 1, 'E23 只送出一個請求')
  r = await runLiveTick(db, { now: new Date(NOW.getTime() + 4 * MIN), fetchBox: okFetch, delayMs: 0 })
  ok(r.status === 'ok', 'E24 做完會釋放鎖，下一輪可以進行')
  // 鎖逾時（上一輪當掉沒釋放）
  db = mk({}, { seed: { cpbl_scrape_state: [{ key: 'live_lock', updated_at: new Date(NOW.getTime() - 5 * MIN).toISOString() }] } })
  r = await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0 })
  ok(r.status === 'ok', 'E25 鎖超過 55 秒視為過期，可以接手')
  db = mk({}, { seed: { cpbl_scrape_state: [{ key: 'live_lock', updated_at: new Date(NOW.getTime() - 10000).toISOString() }] } })
  r = await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0 })
  ok(r.status === 'locked', 'E26 10 秒前才鎖的：不能接手')
  // 單場失敗
  db = mk({}, { games: [sched({ game_no: 2 })] }); nCalls = 0
  r = await runLiveTick(db, { now: NOW, delayMs: 0, fetchBox: async ({ gameSno }) => { if (gameSno === 2) throw new Error('找不到這場比賽（年份、賽事代碼或場次不存在）'); return box(false) } })
  ok(r.status === 'ok' && r.processed === 1 && r.errors === 1, 'E27 一場失敗不影響另一場', JSON.stringify(r))
  const er = db.t.cpbl_game_boxscores.find((x) => x.game_no === 2)
  ok(er?.last_error && er.last_error_at, 'E28 失敗原因記在那場比賽')
  r = await runLiveTick(db, { now: new Date(NOW.getTime() + MIN), delayMs: 0, fetchBox: okFetch })
  eq(r.status, 'idle', 'E29 失敗的比賽 1 分鐘後不會立刻重試（依間隔）')
  db = mk(); r = await runLiveTick(db, { now: NOW, delayMs: 0, fetchBox: async () => { throw new Error('找不到這場比賽') } })
  eq(r.status, 'error', 'E30 全部失敗 → 狀態 error')
  // 每輪最多場數
  const many = Array.from({ length: 5 }, (_, i) => sched({ game_no: 10 + i }))
  db = mk({ max_games_per_run: 2 }, { games: many }); nCalls = 0
  r = await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0 })
  ok(r.processed === 2 && r.due === 6, 'E31 每輪最多 2 場（到期 6 場）', JSON.stringify(r))
  r = await runLiveTick(db, { now: new Date(NOW.getTime() + MIN), fetchBox: okFetch, delayMs: 0 })
  ok(r.processed === 2, 'E32 沒抓到的留到下一分鐘（它們比較久沒抓、仍到期）', JSON.stringify(r))
  // 優先順序：比賽中 > 賽前
  const pre = sched({ game_no: 30, time: at('18:55').toISOString() })
  db = mk({ max_games_per_run: 1 }, { games: [pre] }); const picked = []
  await runLiveTick(db, { now: NOW, delayMs: 0, fetchBox: async ({ gameSno }) => { picked.push(gameSno); return box(false) } })
  eq(picked, [1], 'E33 名額有限時，比賽中的優先於賽前的')
  // 試算
  db = mk(); nCalls = 0
  r = await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0, dryRun: true })
  ok(r.status === 'dry' && nCalls === 0 && db.t.cpbl_game_boxscores.length === 0 && db.t.cpbl_live_runs.length === 0, 'E34 試算：不抓、不寫資料、不記錄')
  eq(r.games, [{ key: '2027-A-1', phase: 'live' }], 'E35 試算列出會抓的比賽與階段')
  ok(r.estimate === 20, 'E36 試算估計 20 credits')
  // 紀錄欄位
  db = mk(); r = await runLiveTick(db, { now: NOW, fetchBox: okFetch, delayMs: 0 })
  const lg = db.t.cpbl_live_runs[0]
  ok(lg.status === 'ok' && lg.due === 1 && lg.processed === 1 && lg.errors === 0 && lg.duration_ms >= 0 && lg.detail?.games?.[0]?.phase === 'live', 'E37 紀錄欄位完整（含階段明細）', JSON.stringify(lg))
  // 已結束的比賽 finished_at 保留
  const fin0 = at('21:00').toISOString()
  db = mk({}, { seed: { cpbl_game_boxscores: [{ season: 2027, kind_code: 'A', game_no: 1, game_date: '2027-04-10', finished: true, finished_at: fin0, fetched_at: fin0, fetch_count: 7 }] } })
  r = await runLiveTick(db, { now: at('21:05'), fetchBox: async () => box(true), delayMs: 0 })
  const kept = db.t.cpbl_game_boxscores[0]
  ok(kept.finished_at === fin0 && kept.fetch_count === 8, 'E38 賽後更新不改 finished_at、次數 +1', JSON.stringify(kept))
  // 跨午夜：昨天的比賽（23:30 開賽）凌晨仍在賽後窗口
  db = fakeDb({ cpbl_schedule: [sched({ date: '2027-04-10', time: at('21:30').toISOString() })], cpbl_live_config: [{ id: 1, ...DEFAULT_CONFIG, enabled: true }] }); nCalls = 0
  r = await runLiveTick(db, { now: at('00:10', '2027-04-11'), fetchBox: okFetch, delayMs: 0 })
  ok(r.status === 'ok' && nCalls === 1, 'E39 跨午夜：前一天 21:30 開打的比賽 00:10 還在抓（比賽中）')
}

// ═══ F. 後台狀態與用量 ═══════════════════════════════════════════════
{
  const db = mk({}, { seed: { cpbl_live_runs: [
    { id: 1, ran_at: at('18:00', '2027-04-03').toISOString(), status: 'ok', credits: 100, remaining: 9000, due: 1, processed: 1, errors: 0, finished: 0 },
    { id: 2, ran_at: at('19:00', '2027-04-04').toISOString(), status: 'ok', credits: 300, remaining: 8700, due: 1, processed: 1, errors: 0, finished: 0 },
    { id: 3, ran_at: at('17:00', '2027-03-30').toISOString(), status: 'ok', credits: 999, remaining: 12000 },
    { id: 4, ran_at: at('18:30').toISOString(), status: 'ok', credits: 50, remaining: 8650 },
  ] } })
  const u = await loadUsage(db, NOW)
  ok(u.monthCredits === 450, 'F1 本月用量只加本月的（450）', JSON.stringify(u))
  ok(u.todayCredits === 50, 'F2 今天用量 50')
  ok(u.lastRemaining === 8650, 'F3 最近回報剩餘 8650')
  ok(u.activeDays === 3 && u.perActiveDay === 150, 'F4 有比賽日平均 150', JSON.stringify(u))
  ok(u.projectedMonth === Math.round(450 / 10 * 30), 'F5 預估整月＝日均 × 30 天', String(u.projectedMonth))
  const s = await buildStatus(db, NOW)
  ok(s.games.length === 1 && s.games[0].phase === 'live' && s.games[0].due === true, 'F6 狀態裡有今天的比賽與階段')
  ok(s.runs.length === 4 && s.runs[0].id === 4, 'F7 紀錄由新到舊')
  ok(s.blocked === null, 'F8 沒有斷路器')
  ok(s.config.enabled === true && s.config.live_interval_min === 3, 'F9 回傳目前設定')
  const e = await loadUsage(fakeDb({ cpbl_live_config: [] }), NOW)
  ok(e.monthCredits === 0 && e.projectedMonth === null && e.lastRemaining === null, 'F10 完全沒紀錄時不會出錯')
}


// ═══ G. 延賽與卡住（雨延、暫停、保留）═════════════════════════════════════
{
  const g = { kindCode: 'A', start: at('18:35') }
  const p = (row, hhmm, c = cfg) => planGame(g, row, c, at(hhmm))
  const live = (extra) => ({ fetched_at: at('19:00').toISOString(), progress_at: at('19:00').toISOString(), status_text: '進行中', ...extra })
  // 官網狀態寫延賽／取消 → 立刻停
  for (const t of ['延賽', '比賽取消', '雨天延賽', '不比賽']) {
    eq(p({ fetched_at: at('18:00').toISOString(), status_text: t }, '18:10').phase, 'postponed', `G1 官網狀態「${t}」→ 停止`)
  }
  eq(p({ fetched_at: at('18:00').toISOString(), status_text: '延賽' }, '18:10').due, false, 'G2 延賽不再抓')
  eq(p({ fetched_at: at('19:00').toISOString(), status_text: '延賽' }, '23:00').phase, 'postponed', 'G3 開賽後才宣布延賽（雨天中止）也停')
  eq(p({ fetched_at: at('18:00').toISOString(), status_text: '比賽尚未開始' }, '18:10').phase, 'pre', 'G4 一般賽前狀態不受影響')
  eq(p({ finished: true, finished_at: at('21:10').toISOString(), status_text: '比賽結束' }, '21:12').phase, 'post', 'G5 已結束的比賽不會被誤判為延賽')
  eq(planGame({ kindCode: 'D', start: at('13:00') }, { status_text: '延賽' }, { ...cfg, include_minor: true }, at('16:30')).phase, 'postponed', 'G6 二軍延賽也停')
  // 卡住：開賽後很久比分都沒變
  eq(p(live(), '19:30').phase, 'live', 'G7 30 分鐘沒進度（還沒到 40）仍每 3 分鐘')
  const st = p(live(), '19:41')
  ok(st.phase === 'stalled' && st.intervalMin === 15, 'G8 40 分鐘沒進度 → 卡住、每 15 分鐘', JSON.stringify(st))
  ok(/沒有進度/.test(st.note), 'G9 附上說明')
  ok(!p(live({ fetched_at: at('19:41').toISOString() }), '19:50').due && p(live({ fetched_at: at('19:41').toISOString() }), '19:56').due, 'G10 卡住時每 15 分鐘才抓一次')
  eq(p(live(), '21:31').intervalMin, 15, 'G11 超過 150 分鐘沒動仍維持每 15 分鐘')
  eq(p(live({ progress_at: at('21:00').toISOString() }), '21:03').phase, 'live', 'G12 有進度（progress_at 更新）就回到每 3 分鐘')
  eq(p({ fetched_at: at('18:30').toISOString(), progress_at: at('18:00').toISOString() }, '18:36').phase, 'live', 'G13 賽前就沒變的進度不算卡住（從開賽起算）')
  eq(p(live(), '19:41', { ...cfg, stall_minutes: 0 }).phase, 'live', 'G14 判定卡住分鐘設 0 → 不啟用')
  eq(p(live(), '19:41', { ...cfg, stall_minutes: 60 }).phase, 'live', 'G15 自訂 60 分鐘：41 分鐘還不算')
  eq(p(live(), '20:00', { ...cfg, stall_minutes: 60, stalled_interval_min: 20 }).intervalMin, 20, 'G16 自訂卡住間隔 20')
  eq(p(live({ progress_at: null }), '20:30').phase, 'live', 'G17 舊資料沒有 progress_at（資料表還沒升級）→ 不誤判卡住')
  eq(planGame(g, live(), cfg, new Date(at('18:35').getTime() + 8 * 3600e3 + MIN)).phase, 'stale', 'G18 超過 8 小時仍不抓')
  ok(validateConfig({ stall_minutes: 601 }).error && validateConfig({ stalled_interval_min: 0 }).error && validateConfig({ sync_lineup: 1 }).error, 'G19 新設定的範圍驗證')

  // 完整時間軸 1：賽前 19:10 起官網宣布延賽 → 之後不再抓
  let s = await simulate({ games: [sched()], from: '17:00', to: '21:00', statusText: (cur) => (cur >= at('18:10') ? '延賽' : '比賽尚未開始') })
  let h = hms(s.calls, '2027-A-1')
  eq(h[h.length - 1], '18:10', 'G20 時間軸：18:10 抓到「延賽」後不再抓', JSON.stringify(h))
  ok(h.length === 4, 'G21 賽前 17:55、18:00、18:05、18:10 共 4 次、之後 0 次', JSON.stringify(h))
  eq(s.db.t.cpbl_live_runs.length, 4, 'G22 之後的空轉不記錄')
  // 完整時間軸 2：開賽後下雨，19:05 起比分不動，22:00 都沒復賽
  s = await simulate({ games: [sched()], from: '18:00', to: '23:30', stallFrom: '19:05' })
  h = hms(s.calls, '2027-A-1')
  const mins = (x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3))
  const gaps = h.slice(1).map((x, i) => mins(x) - mins(h[i]))
  ok(h.length < 60, 'G23 卡住的比賽請求量遠低於每 3 分鐘（原本會抓 ~110 次）', String(h.length))
  ok(gaps.includes(3) && gaps.includes(15) && !gaps.includes(30), 'G24 間隔 3 → 15 分鐘，不再拉長', JSON.stringify([...new Set(gaps)]))
  eq(gaps[gaps.length - 1], 15, 'G25 卡住超過 150 分鐘後仍維持每 15 分鐘')
  // 完整時間軸 3：雨停後復賽，進度恢復 → 回到每 3 分鐘
  s = await simulate({ games: [sched()], finishAt: { '2027-A-1': '22:40' }, from: '18:00', to: '23:00', stallFrom: '19:05', stallTo: null })
  ok(hms(s.calls, '2027-A-1').length > 0, 'G26 （基本）卡住時間軸能跑完')
}


// ═══ H. 先發打序同步（官網 box → starting_lineup）════════════════════════
{
  const { extractStarters, applyTeamLineup, syncGameLineups, canonTeam, matchPlayer, lineupHash } = await import('../src/lib/server/domains/adminCpbl/lineupSync.js')
  const NAMES = ['甲一', '乙二', '丙三', '丁四', '戊五', '己六', '庚七', '辛八', '壬九', '替補十', '外野手']
  const mkPlayers = (team, pre) => NAMES.map((n, i) => ({ player_id: `${pre}-${i + 1}`, name: `${pre}${n}`, original_name: null, batter_or_pitcher: 'batter', _team: team }))
  const mkDb = (extra = {}) => {
    const players = [...mkPlayers('統一獅', 'U'), ...mkPlayers('中信兄弟', 'C')]
    const hist = players.map((p, i) => ({ id: String(i), player_id: p.player_id, team: p._team, start_date: '1999-12-31', end_date: null }))
    return fakeDb({ player_list: players, player_team_history: hist, ...extra })
  }
  const bat = (pre, nos, vh, o = {}) => nos.map((n) => ({ name: `${pre}${NAMES[n - 1]}`, visitingHomeType: vh, starter: true, battingOrder: o.order?.[n] ?? n, positions: ['LF'], playerCode: `${pre}${n}` }))
  const box = (awayFull, homeFull, away, home) => ({ away: { teamName: awayFull }, home: { teamName: homeFull }, batters: [...away, ...home] })
  const full = [1, 2, 3, 4, 5, 6, 7, 8, 9]
  const D = '2027-04-10'
  const sync = (db, data, gameNo = 1, teamGames = new Map(), now = at('18:00')) => syncGameLineups(db, { date: D, gameNo, data, teamGames, now })
  const rowsOf = (db, team, gameNo) => db.t.starting_lineup.filter((r) => r.team === team && (gameNo === undefined || r.game_no === gameNo)).sort((a, b) => a.batting_no - b.batting_no)

  // 基本
  eq(canonTeam('統一7-ELEVEn獅'), '統一獅', 'H1 官網「統一7-ELEVEn獅」對應成「統一獅」')
  eq(canonTeam('中信兄弟'), '中信兄弟', 'H2 其他隊名不變')
  let db = mkDb()
  let r = await sync(db, box('統一7-ELEVEn獅', '中信兄弟', bat('U', full, 1), bat('C', full, 2)))
  eq(r.map((x) => x.status), ['inserted', 'inserted'], 'H3 兩隊都沒登錄 → 兩隊都寫入')
  eq(rowsOf(db, '統一獅').length, 9, 'H4 寫入 9 棒')
  ok(rowsOf(db, '統一獅').every((x) => x.source === 'auto' && x.game_no === 1 && x.date === D), 'H5 標記 source=auto、場次、日期')
  eq(rowsOf(db, '統一獅').map((x) => `${x.batting_no}${x.player_id}`).join(' '), '1U-1 2U-2 3U-3 4U-4 5U-5 6U-6 7U-7 8U-8 9U-9', 'H6 棒次與球員對得上')
  // 重跑：不動
  const before = JSON.stringify(db.t.starting_lineup)
  r = await sync(db, box('統一7-ELEVEn獅', '中信兄弟', bat('U', full, 1), bat('C', full, 2)), 1, new Map(), at('18:05'))
  eq(r.map((x) => x.status), ['same', 'same'], 'H7 官網沒變、已登錄 → 不動（same）')
  eq(JSON.stringify(db.t.starting_lineup), before, 'H8 資料列完全沒被改寫（id 不變、沒有重複）')
  eq(db.t.starting_lineup_official.length, 2, 'H9 每隊一筆官網快照')
  // 手動調整 → 官網沒變 → 保留
  const u = rowsOf(db, '統一獅')
  u.find((x) => x.batting_no === 1).player_id = 'U-9'; u.find((x) => x.batting_no === 9).player_id = 'U-1'; u.forEach((x) => { x.source = 'manual' })
  r = await sync(db, box('統一7-ELEVEn獅', '中信兄弟', bat('U', full, 1), bat('C', full, 2)), 1, new Map(), at('18:10'))
  eq(r[0].status, 'kept', 'H10 手動調整過、官網沒有更動 → 保留手動')
  ok(rowsOf(db, '統一獅').find((x) => x.batting_no === 1).player_id === 'U-9' && rowsOf(db, '統一獅').every((x) => x.source === 'manual'), 'H11 手動內容沒被蓋掉')
  ok(/與官網不同/.test(r[0].note), 'H12 後台會看到「與官網不同」的說明')
  // 官網有更動 → 覆寫
  r = await sync(db, box('統一7-ELEVEn獅', '中信兄弟', bat('U', full, 1, { order: { 1: 2, 2: 1 } }), bat('C', full, 2)), 1, new Map(), at('18:15'))
  eq(r[0].status, 'overwritten', 'H13 官網打序有更動（1、2 棒對調）→ 以官網為準覆寫')
  eq(rowsOf(db, '統一獅').map((x) => `${x.batting_no}${x.player_id}`).slice(0, 2), ['1U-2', '2U-1'], 'H14 內容已更新')
  ok(rowsOf(db, '統一獅').every((x) => x.source === 'auto') && rowsOf(db, '統一獅').length === 9, 'H15 仍是 9 列、來源 auto、沒有殘留舊列')
  eq(r[1].status, 'same', 'H16 另一隊沒變不受影響')
  // 手動先登錄（沒有場次欄位、官網還沒看過）→ 與官網相同：只補場次；不同：保留
  db = mkDb({ starting_lineup: full.map((n) => ({ id: `m${n}`, date: D, team: '統一獅', batting_no: n, player_id: `U-${n}`, game_no: null, source: 'manual' })) })
  r = await sync(db, box('統一7-ELEVEn獅', '中信兄弟', bat('U', full, 1), bat('C', full, 2)))
  eq(r[0].status, 'same', 'H17 手動已登錄且與官網相同 → 不動')
  ok(rowsOf(db, '統一獅').every((x) => x.game_no === 1 && x.source === 'manual' && x.id.startsWith('m')), 'H18 只補場次，來源仍是 manual、原資料列保留')
  db = mkDb({ starting_lineup: full.map((n) => ({ id: `m${n}`, date: D, team: '統一獅', batting_no: n, player_id: `U-${n === 1 ? 10 : n}`, game_no: null, source: 'manual' })) })
  r = await sync(db, box('統一7-ELEVEn獅', '中信兄弟', bat('U', full, 1), bat('C', full, 2)))
  eq(r[0].status, 'kept', 'H19 手動已登錄但與官網不同、官網第一次看到 → 保留手動，不覆寫')
  ok(rowsOf(db, '統一獅').every((x) => x.source === 'manual') && rowsOf(db, '統一獅')[0].player_id === 'U-10', 'H20 手動資料完全沒動')
  eq(r[1].status, 'inserted', 'H21 另一隊沒有手動登錄 → 照寫入')
  // 名字對不到 → 不寫、記錄原因
  db = mkDb()
  r = await sync(db, box('統一獅', '中信兄弟', [...bat('U', [1, 2, 3, 4, 5, 6, 7, 8], 1), { name: '查無此人', visitingHomeType: 1, starter: true, battingOrder: 9, positions: ['DH'] }], bat('C', full, 2)))
  eq(r[0].status, 'unresolved', 'H22 官網名字對不到球員 → 整隊不寫')
  ok(/9棒 查無此人（找不到球員）/.test(r[0].note), 'H23 說明哪一棒哪個名字有問題')
  eq(rowsOf(db, '統一獅').length, 0, 'H24 沒有寫入任何資料列')
  eq(db.t.starting_lineup_official.find((x) => x.team === '統一獅').status, 'unresolved', 'H25 快照記錄 unresolved 供後台顯示')
  // 同名多人
  db = mkDb(); db.t.player_list.push({ player_id: 'U-dup', name: 'U甲一', original_name: null }); db.t.player_team_history.push({ id: 'd', player_id: 'U-dup', team: '統一獅', start_date: '1999-12-31', end_date: null })
  r = await sync(db, box('統一獅', '中信兄弟', bat('U', full, 1), bat('C', full, 2)))
  ok(r[0].status === 'unresolved' && /同名多人/.test(r[0].note), 'H26 同隊同名兩人 → 不猜、不寫')
  // 轉隊：球員在那天不屬於該隊
  db = mkDb(); db.t.player_team_history.find((h) => h.player_id === 'U-1').end_date = '2027-04-01'
  r = await sync(db, box('統一獅', '中信兄弟', bat('U', full, 1), bat('C', full, 2)))
  ok(r[0].status === 'unresolved', 'H27 球員那天已離隊（歷史區間外）→ 對不到、不寫')
  // 還沒公布
  db = mkDb()
  r = await sync(db, box('統一獅', '中信兄弟', bat('U', [1, 2, 3], 1), []))
  ok(r[0].status === 'incomplete' && r[1].status === 'incomplete' && db.t.starting_lineup.length === 0, 'H28 官網只公布不到 9 棒 → 什麼都不做')
  r = await sync(db, { away: { teamName: '統一獅' }, home: { teamName: '中信兄弟' }, batters: [] })
  ok(r.every((x) => x.status === 'incomplete'), 'H29 完全沒有名單 → incomplete，不丟錯')
  // 替補球員（starter=false）、棒次 0（投手）不算
  db = mkDb()
  const noise = [{ name: 'U替補十', visitingHomeType: 1, starter: false, battingOrder: 3, positions: ['PH'] }, { name: 'U外野手', visitingHomeType: 1, starter: true, battingOrder: 0, positions: ['P'] }]
  r = await sync(db, box('統一獅', '中信兄弟', [...bat('U', full, 1), ...noise], bat('C', full, 2)))
  ok(r[0].status === 'inserted' && rowsOf(db, '統一獅').length === 9, 'H30 替補與棒次 0 的投手不會混進先發')
  // 雙重賽：同隊同天兩場分開記錄
  db = mkDb()
  const tg = new Map([['統一獅', [1, 2]], ['中信兄弟', [1]]])
  await sync(db, box('統一獅', '中信兄弟', bat('U', full, 1), bat('C', full, 2)), 1, tg)
  r = await sync(db, box('統一獅', '中信兄弟', bat('U', full, 1, { order: { 1: 3, 3: 1 } }), bat('C', full, 2)), 2, tg)
  eq(r[0].status, 'inserted', 'H31 雙重賽第二場不會被當成第一場的更動 → 另外寫入')
  eq([rowsOf(db, '統一獅', 1).length, rowsOf(db, '統一獅', 2).length], [9, 9], 'H32 兩場各 9 列、互不覆蓋')
  eq(rowsOf(db, '統一獅', 1)[0].player_id + rowsOf(db, '統一獅', 2)[0].player_id, 'U-1U-3', 'H33 兩場的 1 棒各是各自的人')
  eq(db.t.starting_lineup_official.filter((x) => x.team === '統一獅').length, 2, 'H34 快照也是每場一筆')
  // 雙重賽＋舊資料（沒有場次）：歸給第一場
  db = mkDb({ starting_lineup: full.map((n) => ({ id: `o${n}`, date: D, team: '統一獅', batting_no: n, player_id: `U-${n}`, game_no: null, source: 'manual' })) })
  r = await sync(db, box('統一獅', '中信兄弟', bat('U', full, 1), bat('C', full, 2)), 2, tg)
  eq(r[0].status, 'inserted', 'H35 雙重賽第二場：舊的沒場次資料不算它的 → 新寫入')
  ok(rowsOf(db, '統一獅').filter((x) => x.game_no === null).length === 9, 'H36 舊資料原封不動（第二場沒碰它）')
  r = await sync(db, box('統一獅', '中信兄弟', bat('U', full, 1), bat('C', full, 2)), 1, tg)
  eq(r[0].status, 'same', 'H37 第一場認領舊資料（相同 → 只補場次）')
  eq(rowsOf(db, '統一獅').filter((x) => x.game_no === 1).length, 9, 'H38 舊資料補上場次 1')
  // 失敗不擴散
  db = mkDb(); db.from = ((orig) => (t) => { if (t === 'starting_lineup') throw new Error('資料庫掛了'); return orig(t) })(db.from)
  r = await sync(db, box('統一獅', '中信兄弟', bat('U', full, 1), bat('C', full, 2)))
  ok(r.every((x) => x.status === 'error'), 'H39 資料庫錯誤 → 回報 error、不丟出例外')
  // lineupHash 與順序
  ok(lineupHash([{ no: 1, name: '甲 一' }]) === lineupHash([{ no: 1, name: '甲一' }]), 'H40 名字空白差異不當成更動')
  eq(matchPlayer([{ player_id: 'x', name: '魔神龍', original_name: 'Marcelo Martinez, 魔神樂' }], '魔神樂').status, 'ok', 'H41 外籍球員用 original_name 別名也對得上')
}

// ═══ I. 即時同步整合：賽前抓到名單就登錄 ══════════════════════════════════
{
  const NAMES = ['甲一', '乙二', '丙三', '丁四', '戊五', '己六', '庚七', '辛八', '壬九']
  const players = ['U', 'C'].flatMap((pre) => NAMES.map((n, i) => ({ player_id: `${pre}-${i + 1}`, name: `${pre}${n}`, original_name: null })))
  const hist = players.map((p, i) => ({ id: String(i), player_id: p.player_id, team: p.player_id[0] === 'U' ? '統一獅' : '中信兄弟', start_date: '1999-12-31', end_date: null }))
  const bats = (pre, vh) => NAMES.map((n, i) => ({ name: `${pre}${n}`, visitingHomeType: vh, starter: true, battingOrder: i + 1, positions: ['LF'] }))
  const withLineup = async () => ({ ...box(false), away: { teamName: '統一7-ELEVEn獅', runs: 0 }, home: { teamName: '中信兄弟', runs: 0 }, batters: [...bats('U', 1), ...bats('C', 2)] })
  const mkI = (config = {}) => fakeDb({ cpbl_schedule: [sched({ away: '統一獅', home: '中信兄弟' })], cpbl_live_config: [{ id: 1, ...DEFAULT_CONFIG, enabled: true, ...config }], player_list: players, player_team_history: hist })
  const lineupRows = (db) => db.t.starting_lineup.length
  let db = mkI(); let r
  r = await runLiveTick(db, { now: at('17:55'), fetchBox: withLineup, delayMs: 0 })
  eq(lineupRows(db), 18, 'I1 開賽前 40 分第一次抓到名單 → 兩隊 18 列寫入 starting_lineup')
  ok(db.t.starting_lineup.every((x) => x.game_no === 1 && x.source === 'auto' && x.date === '2027-04-10'), 'I2 帶場次與來源')
  ok(/登錄 2 隊先發打序/.test(r.message), 'I3 執行紀錄說明登錄了幾隊', r.message)
  ok(db.t.cpbl_live_runs[0].detail.lineup.length === 2, 'I4 紀錄明細有每隊結果')
  r = await runLiveTick(db, { now: at('18:00'), fetchBox: withLineup, delayMs: 0 })
  eq(lineupRows(db), 18, 'I5 下一輪名單沒變 → 不重複寫')
  ok(!/登錄/.test(r.message), 'I6 沒有新登錄不顯示')
  // 開關
  db = mkI({ sync_lineup: false })
  await runLiveTick(db, { now: at('17:55'), fetchBox: withLineup, delayMs: 0 })
  eq(lineupRows(db), 0, 'I7 同步打序關閉 → 不寫')
  // 開賽 10 分鐘後不再同步
  db = mkI()
  await runLiveTick(db, { now: at('18:46'), fetchBox: withLineup, delayMs: 0 })
  eq(lineupRows(db), 0, 'I8 開賽 11 分鐘後才第一次抓到 → 不再同步（先發名單已固定，交給手動）')
  db = mkI()
  await runLiveTick(db, { now: at('18:45'), fetchBox: withLineup, delayMs: 0 })
  eq(lineupRows(db), 18, 'I9 開賽後 10 分鐘內仍會同步')
  // 打序同步失敗不影響抓取
  db = mkI(); const real = db.from
  db.from = (t) => { if (t === 'starting_lineup') throw new Error('壞了'); return real(t) }
  r = await runLiveTick(db, { now: at('17:55'), fetchBox: withLineup, delayMs: 0 })
  ok(r.status === 'ok' && r.processed === 1, 'I10 打序同步出錯，抓取本身仍成功')
  // 二軍／延賽不同步
  db = mkI(); db.t.cpbl_schedule[0].major_game = false
  await runLiveTick(db, { now: at('16:00'), fetchBox: withLineup, delayMs: 0, trigger: 'manual' })
  eq(lineupRows(db), 0, 'I11 二軍不登錄先發打序')
}

console.log(`\n通過 ${pass} 項，失敗 ${fail} 項`)
process.exit(fail ? 1 : 0)
