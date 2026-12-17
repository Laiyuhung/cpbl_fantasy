// #382 故障注入／併發測試的共用工具：在資料庫裡建一個「隔離的 schema」（zz_atomic_382），
// 放「會寫持有權、每日名單、異動紀錄、Waiver、交易」的資料表與函式的複本（函式定義取自正式庫當下的版本，
// 只把表／函式的 schema 改指向複本），測試完整個 schema 丟掉。正式庫的資料與函式完全不會被碰到。
//
// 為什麼不用 mock：要驗證的是「資料庫交易有沒有真的 all-or-nothing」，必須讓真正的函式在真正的資料庫裡跑，
// 並在每個寫入步驟（用資料表上的觸發器）注入失敗，再用另一條連線查資料庫前後狀態。
import fs from 'node:fs'
import { createRequire } from 'node:module'
import crypto from 'node:crypto'
const require = createRequire(import.meta.url)

export const SCHEMA = 'zz_atomic_382'
// 被複製的資料表（建立結構，不複製資料；參考資料另外塞進最小需要的列）
const TABLES = [
  'cpbl_schedule', 'league_members', 'league_player_ownership', 'league_playoff_eliminated', 'league_roster_positions',
  'league_schedule', 'league_settings', 'pending_trade', 'player_list', 'real_life_player_status', 'schedule_week',
  'transactions', 'waiver_claims', 'waiver_priority',
]
// 被複製的函式（含它們呼叫到的函式）
const FUNCS = [
  'add_drop_player', 'roster_move', 'sync_roster_forward', 'process_daily_waivers', 'acquisition_window',
  'process_accepted_trades', 'fn_sync_roster_after_trade', 'fn_validate_trade_roster', 'trade_deadline_date', 'trade_deadline_passed',
]
// 這幾張表掛故障注入觸發器
const WATCH = ['league_player_ownership', 'league_roster_positions', 'transactions', 'waiver_claims', 'waiver_priority', 'pending_trade']

export function dbUrl() {
  if (process.env.SUPABASE_DB_URL) return process.env.SUPABASE_DB_URL
  for (const f of ['.env.local', '../../.env.local']) {
    try {
      const m = fs.readFileSync(new URL(`../../${f.replace('../../', '')}`, import.meta.url), 'utf8').match(/^SUPABASE_DB_URL=(.*)$/m)
      if (m) return m[1].trim().replace(/^"|"$/g, '')
    } catch { /* 下一個 */ }
  }
  return null
}

export async function connect(url, { isolated = true } = {}) {
  const { Client } = require('pg')
  // 測試連線的 search_path 只指向隔離 schema：函式漏改成指向正式表時會直接報錯，而不是默默碰到正式資料
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false }, options: isolated ? `-c search_path=${SCHEMA}` : undefined })
  await c.connect()
  return c
}

const uuid = () => crypto.randomUUID()
export { uuid }

// 把 public 的函式定義改寫成指向隔離 schema：只改「被複製的表／函式」的 public. 前綴；型別（enum）仍用 public
function rewrite(sql, names) {
  let out = sql
  for (const n of names) out = out.replace(new RegExp(`\\bpublic\\.${n}\\b`, 'g'), `${SCHEMA}.${n}`)
  out = out.replace(/SET search_path TO 'public'/g, `SET search_path TO '${SCHEMA}'`)
  out = out.replace(/set search_path\s*=\s*public(\s*,\s*pg_temp)?/gi, `set search_path = ${SCHEMA}`)
  return out
}

const stripMigration = (sql) => sql.split(/\r?\n/).filter((l) => !/^\s*(begin|commit);\s*$/i.test(l)
  && !/^\s*(insert into|delete from) public\.schema_migrations/i.test(l) && !/^\s*notify pgrst/i.test(l)
  && !/^\s*(revoke|grant)\s+(all|execute)\s+on function/i.test(l)).join('\n')

/** 建立隔離 schema。migrations：要疊在正式庫現況上的 migration 檔（相對於 repo 根目錄）。 */
export async function setup(url, { migrations = [] } = {}) {
  const admin = await connect(url, { isolated: false })
  await admin.query(`drop schema if exists ${SCHEMA} cascade`)
  await admin.query(`create schema ${SCHEMA}`)
  for (const t of TABLES) await admin.query(`create table ${SCHEMA}.${t} (like public.${t} including all)`)
  const names = [...TABLES, ...FUNCS, 'drop_player']
  const defs = await admin.query("select p.proname, pg_get_functiondef(p.oid) d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname = any($1)", [FUNCS])
  for (const r of defs.rows) await admin.query(rewrite(r.d, names))
  for (const m of migrations) {
    const sql = fs.readFileSync(new URL(`../../${m}`, import.meta.url), 'utf8')
    await admin.query(rewrite(stripMigration(sql), names))
  }
  // 故障注入：BEFORE ROW 觸發器。zz.fail（連線層級）決定失敗點：
  //   {"step": N}                              這個交易的第 N 次資料列寫入（所有受監控的表合計）失敗
  //   {"t": 表, "op": "INSERT|UPDATE|DELETE", "key": 欄位, "val": 值}   該表該動作、且這列的欄位等於值時失敗
  await admin.query(`
    create or replace function ${SCHEMA}.fail_hook() returns trigger language plpgsql as $$
    declare spec jsonb; step int; r jsonb;
    begin
      begin spec := nullif(current_setting('zz.fail', true), '')::jsonb; exception when others then spec := null; end;
      if spec is null then return coalesce(new, old); end if;
      r := coalesce(to_jsonb(new), to_jsonb(old));
      if spec ? 'step' then
        step := coalesce(nullif(current_setting('zz.step', true), '')::int, 0) + 1;
        perform set_config('zz.step', step::text, true);
        if step = (spec->>'step')::int then
          raise exception 'FAULT step=% (%.%)', step, TG_TABLE_NAME, TG_OP using errcode = 'XX382';
        end if;
      elsif spec->>'t' = TG_TABLE_NAME and spec->>'op' = TG_OP
        and (not (spec ? 'key') or coalesce(to_jsonb(new)->>(spec->>'key'), to_jsonb(old)->>(spec->>'key')) = spec->>'val') then
        raise exception 'FAULT %.% (%=%)', TG_TABLE_NAME, TG_OP, spec->>'key', spec->>'val' using errcode = 'XX382';
      end if;
      return coalesce(new, old);
    end $$`)
  for (const t of WATCH) {
    await admin.query(`create trigger zz_fail before insert or update or delete on ${SCHEMA}.${t} for each row execute function ${SCHEMA}.fail_hook()`)
  }
  // 參考資料：球員（本地 30 位、外籍 6 位）與他們的真實身分
  await admin.query(`insert into ${SCHEMA}.player_list select * from (select * from public.player_list where lower(coalesce(identity::text,'')) <> 'foreigner' order by player_id limit 30) a`)
  await admin.query(`insert into ${SCHEMA}.player_list select * from (select * from public.player_list where lower(coalesce(identity::text,'')) = 'foreigner' order by player_id limit 6) b`)
  await admin.query(`insert into ${SCHEMA}.real_life_player_status select * from public.real_life_player_status where player_id in (select player_id from ${SCHEMA}.player_list)`)
  await admin.query(`insert into ${SCHEMA}.schedule_week select * from public.schedule_week`)
  return admin
}

export async function teardown(url) {
  const admin = await connect(url, { isolated: false })
  await admin.query(`drop schema if exists ${SCHEMA} cascade`)
  await admin.end()
}

export const q = async (c, sql, params) => (await c.query(sql, params)).rows
export const setFault = (c, spec) => c.query("select set_config('zz.fail', $1, false)", [spec ? JSON.stringify(spec) : ''])
export const clearFault = (c) => setFault(c, null)

// ───────────── 測試資料 ─────────────
export const ROSTER_CONFIG = { C: 1, '1B': 1, SP: 1, RP: 1, BN: 2, NA: 1 } // 合計 7；先發（不含 NA）6
export const LIMITS = { total: 7, active: 6, foreign_total: 2, foreign_active: 1 }

/** 取今天（台灣）起 n 天的日期字串 */
export async function dates(c, n = 5) {
  const rows = await q(c, "select ((now() at time zone 'Asia/Taipei')::date + g)::text d from generate_series(0, $1::int - 1) g order by 1", [n])
  return rows.map((r) => r.d)
}

/**
 * 建一個全新的測試聯盟（每個測試各自一個，彼此不干擾）。
 * managers：m1..m3；m1 已有 5 位球員（C、1B、SP、RP、BN；先發上限 6，只剩 1 格），m2 已有 2 位；其餘球員都是 FA。
 */
export async function seedLeague(c, { extraRoster = {} } = {}) {
  const league = uuid(); const [m1, m2, m3] = [uuid(), uuid(), uuid()]
  const days = await dates(c, 5)
  const players = (await q(c, "select player_id, lower(coalesce(identity::text,'')) = 'foreigner' as is_foreign from player_list order by is_foreign, player_id")).map((r) => ({ id: r.player_id, foreign: r.is_foreign }))
  const local = players.filter((p) => !p.foreign); const foreign = players.filter((p) => p.foreign)
  await c.query(`insert into league_settings select (jsonb_populate_record(null::league_settings, to_jsonb(s) || jsonb_build_object('league_id', $1::uuid, 'league_name', 'ZZ-ATOMIC', 'roster_positions', $2::jsonb, 'max_acquisitions_per_week', 'No maximum', 'trade_end_date', 'No trade deadline'))).* from (select * from public.league_settings order by (league_name = 'TEST0117') desc, created_at limit 1) s`, [league, JSON.stringify(ROSTER_CONFIG)])
  for (const m of [m1, m2, m3]) await c.query("insert into league_members (league_id, manager_id, nickname, role) values ($1,$2,'zz','member')", [league, m])
  await c.query("insert into league_schedule (league_id, week_number, week_type, week_start, week_end, week_label) values ($1, 1, 'regular_season', $2, $3, 'W1')", [league, days[0], days[days.length - 1]])
  const put = async (mgr, plist, positions) => {
    const ids = plist.map((p) => p.id)
    positions = positions.slice(0, ids.length)
    if (!ids.length) return
    await c.query("insert into league_player_ownership (league_id, manager_id, player_id, status, acquired_at) select $1, $2, unnest($3::uuid[]), 'On Team', now() - interval '3 days'", [league, mgr, ids])
    await c.query("insert into transactions (league_id, player_id, manager_id, transaction_type, transaction_time, trade_group_id) select $1, unnest($3::uuid[]), $2, 'ADD', now() - interval '3 days', gen_random_uuid()", [league, mgr, ids])
    await c.query('insert into league_roster_positions (league_id, manager_id, player_id, position, game_date) select $1, $2, p.id, p.pos, d from unnest($3::uuid[], $4::text[]) p(id, pos) cross join unnest($5::date[]) d', [league, mgr, ids, positions, days])
  }
  const owned = { m1: local.slice(0, 5), m2: local.slice(5, 7), ...extraRoster }
  await put(m1, owned.m1, ['C', '1B', 'SP', 'RP', 'BN'])
  await put(m2, owned.m2, ['C', 'BN'])
  const free = local.slice(7); const freeForeign = foreign
  return { league, m1, m2, m3, days, owned, free, freeForeign, today: days[0], seasonEnd: days[days.length - 1] }
}

// ───────────── 快照與不變條件 ─────────────
export async function snapshot(c, league) {
  const t = async (sql) => JSON.stringify(await q(c, sql, [league]))
  const parts = [
    await t('select * from league_player_ownership where league_id = $1 order by player_id'),
    await t('select * from league_roster_positions where league_id = $1 order by game_date, player_id'),
    await t('select * from transactions where league_id = $1 order by transaction_id'),
    await t('select * from waiver_claims where league_id = $1 order by id'),
    await t('select * from waiver_priority where league_id = $1 order by manager_id'),
    await t('select * from pending_trade where league_id = $1 order by id'),
  ]
  return crypto.createHash('md5').update(parts.join('|')).digest('hex')
}

/**
 * 不變條件；回傳違反清單（空陣列＝全部成立）。每一條都寫明「哪張表、哪個條件」。
 * opts：{ limits（預設 LIMITS）, weekLimit, winStart, winEnd, days }
 */
export async function invariants(c, league, { limits = LIMITS, weekLimit = null, winStart = null, winEnd = null, weekManager = null, days } = {}) {
  const bad = []
  const dup = await q(c, 'select player_id, count(*)::int n from league_player_ownership where league_id = $1 group by 1 having count(*) > 1', [league])
  for (const r of dup) bad.push(`league_player_ownership：球員 ${r.player_id} 有 ${r.n} 筆持有（同一球員在聯盟內持有權必須唯一）`)

  const missing = await q(c, `select o.player_id, o.manager_id, d::date as d from league_player_ownership o
      cross join unnest($2::date[]) d
      where o.league_id = $1 and o.status = 'On Team' and o.manager_id is not null
        and not exists (select 1 from league_roster_positions r where r.league_id = o.league_id and r.player_id = o.player_id and r.manager_id = o.manager_id and r.game_date = d)`, [league, days])
  for (const r of missing) bad.push(`league_roster_positions：持有但不在每日名單上（球員 ${r.player_id.slice(0, 8)}、日期 ${r.d}）`)

  const orphan = await q(c, `select r.player_id, r.manager_id, r.game_date::text d from league_roster_positions r
      where r.league_id = $1 and r.game_date = any($2::date[])
        and not exists (select 1 from league_player_ownership o where o.league_id = r.league_id and o.player_id = r.player_id and o.manager_id = r.manager_id and o.status = 'On Team')`, [league, days])
  for (const r of orphan) bad.push(`league_roster_positions：在名單上但沒有持有（球員 ${r.player_id.slice(0, 8)}、日期 ${r.d}）`)

  const dupRoster = await q(c, 'select player_id, game_date::text d, count(*)::int n from league_roster_positions where league_id = $1 group by 1,2 having count(*) > 1', [league])
  for (const r of dupRoster) bad.push(`league_roster_positions：同一球員同一天有 ${r.n} 列（${r.d}）`)

  const caps = await q(c, `select r.manager_id, r.game_date::text d, count(*)::int total,
        count(*) filter (where upper(r.position) not in ('NA','MINOR','IL','DL'))::int active,
        count(*) filter (where lower(btrim(coalesce(pl.identity::text,''))) = 'foreigner')::int ft,
        count(*) filter (where lower(btrim(coalesce(pl.identity::text,''))) = 'foreigner' and upper(r.position) not in ('NA','MINOR','IL','DL'))::int fa
      from league_roster_positions r left join player_list pl on pl.player_id = r.player_id where r.league_id = $1 and r.game_date = any($2::date[]) group by 1,2`, [league, days])
  for (const r of caps) {
    if (r.total > limits.total) bad.push(`league_roster_positions：名單人數 ${r.total} 超過上限 ${limits.total}（經理人 ${r.manager_id.slice(0, 8)}、${r.d}）`)
    if (r.active > limits.active) bad.push(`league_roster_positions：先發人數 ${r.active} 超過上限 ${limits.active}（${r.d}）`)
    if (limits.foreign_total && r.ft > limits.foreign_total) bad.push(`league_roster_positions：外籍名單 ${r.ft} 超過上限 ${limits.foreign_total}（${r.d}）`)
    if (limits.foreign_active && r.fa > limits.foreign_active) bad.push(`league_roster_positions：外籍先發 ${r.fa} 超過上限 ${limits.foreign_active}（${r.d}）`)
  }
  const posCfg = await q(c, 'select roster_positions from league_settings where league_id = $1', [league])
  const cfg = posCfg[0]?.roster_positions || {}
  const perPos = await q(c, "select manager_id, game_date::text d, position, count(*)::int n from league_roster_positions where league_id = $1 and game_date = any($2::date[]) and position <> 'BN' group by 1,2,3", [league, days])
  for (const r of perPos) if (cfg[r.position] !== undefined && r.n > cfg[r.position]) bad.push(`league_roster_positions：守位 ${r.position} 有 ${r.n} 人，超過上限 ${cfg[r.position]}（${r.d}）`)

  // 異動紀錄與實際結果：每位球員最後一筆 ADD／DROP（含 WAIVER）決定現在該是誰持有
  const last = await q(c, `select distinct on (t.player_id) t.player_id, t.manager_id, t.transaction_type from transactions t
      where t.league_id = $1 and t.transaction_type in ('ADD','DROP','WAIVER ADD','WAIVER DROP','TRADE') order by t.player_id, t.transaction_time desc, t.transaction_id desc`, [league])
  for (const t of last) {
    const own = (await q(c, "select manager_id, status from league_player_ownership where league_id = $1 and player_id = $2", [league, t.player_id]))[0]
    if ((/ADD$/.test(t.transaction_type) || t.transaction_type === 'TRADE') && !(own && own.status === 'On Team' && own.manager_id === t.manager_id)) bad.push(`transactions：最後一筆是 ${t.transaction_type}，但球員 ${t.player_id.slice(0, 8)} 現在不是該經理人持有`)
    if (/DROP$/.test(t.transaction_type) && own && own.manager_id === t.manager_id && own.status === 'On Team') bad.push(`transactions：最後一筆是 ${t.transaction_type}，但球員 ${t.player_id.slice(0, 8)} 仍由該經理人持有`)
  }
  const dupTx = await q(c, "select trade_group_id, player_id, transaction_type, count(*)::int n from transactions where league_id = $1 and transaction_type in ('ADD','DROP') group by 1,2,3 having count(*) > 1", [league])
  for (const r of dupTx) bad.push(`transactions：同一個動作（群組 ${String(r.trade_group_id).slice(0, 8)}）重複記了 ${r.n} 筆 ${r.transaction_type}`)
  const dupWaiverTx = await q(c, "select player_id, count(*)::int n from transactions where league_id = $1 and transaction_type = 'WAIVER ADD' group by 1 having count(*) > (select count(*) from waiver_claims w where w.league_id = $1 and w.player_id = transactions.player_id and w.status = 'Success')", [league])
  for (const r of dupWaiverTx) bad.push(`transactions：球員 ${r.player_id.slice(0, 8)} 的 WAIVER ADD（${r.n}）比成功的申請多（重複履行）`)

  if (weekLimit !== null) {
    const wk = await q(c, "select manager_id, count(*)::int n from transactions where league_id = $1 and transaction_type in ('ADD','WAIVER ADD') and transaction_time >= $2 and transaction_time <= $3 and trade_group_id is not null and ($5::uuid is null or manager_id = $5::uuid) group by 1 having count(*) > $4", [league, winStart, winEnd, weekLimit, weekManager])
    for (const r of wk) bad.push(`transactions：本週異動次數 ${r.n} 超過上限 ${weekLimit}（經理人 ${r.manager_id.slice(0, 8)}）`)
  }
  return bad
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
