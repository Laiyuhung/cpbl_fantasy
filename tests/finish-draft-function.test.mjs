import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { freshLeagueDb, readRepo, markApplied, seedLeague, seedPlayers, seedPicks } from './pglite-league-fixture.mjs'

// #503 P1：update_league_lifecycle 的「選秀結束收尾」抽成 finish_draft_for_league（純搬移，行為不變）。
//   1. 靜態：新函式本體＝20270171 的 DRAFT END 迴圈本體（逐字）；lifecycle 只把迴圈本體換成 PERFORM；rollback 還原成 20270171。
//   2. 等價：同一份資料、同一個亂數種子，「只有 20270171」與「20270171＋20270177」兩個資料庫跑 update_league_lifecycle()，各表結果完全相同。
//   3. 直接呼叫 finish_draft_for_league：手動登錄（pre-draft 狀態、籤表完整）也能完成收尾；找不到聯盟就報錯。
//   4. migration：前置檢查、重複套用、授權、rollback 兩次後可再套用。

const OLD = readRepo('supabase/migrations/20270171_draft_room_open_30min.sql')
const MIG = readRepo('supabase/migrations/20270177_finish_draft_function.sql')
const ROLLBACK = readRepo('supabase/rollbacks/rollback_finish_draft_function.sql')

const fnSql = (src, name) => {
  const a = src.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  assert.ok(a >= 0, `找不到 ${name}`)
  return src.slice(a, src.indexOf('END;$function$;', a) + 'END;$function$;'.length)
}
const OLD_LIFECYCLE = fnSql(OLD, 'update_league_lifecycle')
const NEW_LIFECYCLE = fnSql(MIG, 'update_league_lifecycle')
const FINISH = fnSql(MIG, 'finish_draft_for_league')
// 20270171 只取函式定義（不執行 pg_cron 的排程段落，PGlite 沒有 cron）
const OLD_ONLY = { sql: OLD_LIFECYCLE }

const loopBody = (fn) => {
  const start = fn.indexOf('    LOOP\n        -- A. [日期初始化]') + '    LOOP\n'.length
  const end = fn.indexOf('    END LOOP;\n\n    ---------------------------------------------------------------------------\n    -- 3. SEASON START')
  assert.ok(start > 100 && end > start)
  return fn.slice(start, end)
}

test('靜態：finish_draft_for_league 的本體＝20270171 DRAFT END 迴圈本體（逐字）；lifecycle 只把迴圈本體換成 PERFORM；rollback 還原成 20270171', () => {
  const body = loopBody(OLD_LIFECYCLE)
  assert.ok(FINISH.includes(body), '迴圈本體逐字搬進 finish_draft_for_league')
  assert.ok(FINISH.endsWith(`${body}END;$function$;`), '搬過去的本體之後就是函式結尾，沒有多加任何步驟')
  assert.match(FINISH, /SELECT lset\.league_id, lset\.post_draft_players_unfreeze_time\s+INTO _target_league\s+FROM league_settings lset\s+WHERE lset\.league_id = p_league_id;/)
  assert.match(FINISH, /IF NOT FOUND THEN\s+RAISE EXCEPTION/)
  assert.doesNotMatch(FINISH.split('BEGIN')[0], /SECURITY DEFINER/, '與 update_league_lifecycle 一樣是 security invoker')

  // lifecycle：把新版的 PERFORM 換回原本的迴圈本體、把變數宣告換回原本的，要與 20270171 逐字相同
  const perform = '        -- 選秀結束的收尾搬到 finish_draft_for_league（#503 P1，內容原封不動），手動登錄送出時也呼叫同一支\n        PERFORM public.finish_draft_for_league(_target_league.league_id);\n'
  assert.ok(NEW_LIFECYCLE.includes(perform))
  const oldDecl = OLD_LIFECYCLE.slice(OLD_LIFECYCLE.indexOf('$function$DECLARE') + 17, OLD_LIFECYCLE.indexOf('BEGIN\n    ----'))
  const newDecl = NEW_LIFECYCLE.slice(NEW_LIFECYCLE.indexOf('$function$DECLARE') + 17, NEW_LIFECYCLE.indexOf('BEGIN\n    ----'))
  assert.equal(NEW_LIFECYCLE.replace(perform, body).replace(newDecl, oldDecl), OLD_LIFECYCLE, '除了迴圈本體與變數宣告，其他逐字相同')
  assert.ok(FINISH.includes(oldDecl), '原本的變數宣告全部搬進新函式')

  assert.equal(fnSql(ROLLBACK, 'update_league_lifecycle'), OLD_LIFECYCLE, 'rollback 還原成 20270171 的定義')
  assert.match(ROLLBACK, /drop function if exists public\.finish_draft_for_league\(uuid\);/)
  assert.doesNotMatch(ROLLBACK.replace(/--[^\n]*/g, ''), /cascade/i, 'drop 不加 cascade')
  assert.doesNotMatch(MIG + ROLLBACK, /cron\./, '不動排程')
})

// ───────────── 等價：同一份資料、同一個亂數種子，兩個資料庫的結果完全相同 ─────────────
/** 用 JS 產生固定的 UUID，兩個資料庫寫入完全相同的資料 */
// 開始計分日用「台灣今天」往前後推算（#535 審查）：寫死日期的話，過了那天收尾案例就會在同一次呼叫被開季（in season）
const twDate = (ms, days) => {
  const d = new Date(ms + 8 * 3600_000)
  d.setUTCDate(d.getUTCDate() + days)
  return `${d.getUTCFullYear()}.${d.getUTCMonth() + 1}.${d.getUTCDate()}`
}
function buildPlan() {
  const leagues = []
  const now = Date.now()
  const future = twDate(now, 30) // 收尾案例：開始計分日在 30 天後，收尾後停在 post-draft & pre-season
  const add = (name, { teams, rounds, status, lastPickAgo, liveDraftIn = null, startScoring = future, unfreeze = '1 day', weeks = 4, picked = true }) => {
    const members = Array.from({ length: teams }, () => randomUUID())
    const players = Array.from({ length: teams * rounds }, () => randomUUID())
    leagues.push({ name, id: randomUUID(), members, players, teams, rounds, status, lastPickAgo, liveDraftIn, startScoring, unfreeze, weeks, picked })
  }
  add('收尾：最後一手 20 分鐘前', { teams: 4, rounds: 3, status: 'drafting now', lastPickAgo: 20 })
  // 隊數一律偶數：鎖定隊伍要求成員人數是偶數（setTeamsFinalized），奇數隊的輪空寫法（manager_id_a 可能是 null）正式流程走不到
  add('收尾：6 隊、解凍 2 天', { teams: 6, rounds: 2, status: 'drafting now', lastPickAgo: 16, unfreeze: '2 days' })
  add('不收尾：最後一手 5 分鐘前', { teams: 4, rounds: 2, status: 'drafting now', lastPickAgo: 5 })
  add('開放選秀室：選秀前 10 分鐘', { teams: 4, rounds: 2, status: 'pre-draft', liveDraftIn: '10 minutes', picked: false })
  add('開季：post-draft 且開始計分日已過', { teams: 4, rounds: 2, status: 'post-draft & pre-season', startScoring: twDate(now, -1), picked: false })
  const extraPlayers = Array.from({ length: 6 }, () => randomUUID()) // 沒被任何聯盟選走的球員（進 Waiver）
  return { leagues, extraPlayers, now }
}

async function applyPlan(db, plan) {
  for (const p of [...plan.leagues.flatMap((l) => l.players), ...plan.extraPlayers]) await db.query(`insert into player_list (player_id, name) values ($1, 'ZZ')`, [p])
  for (const l of plan.leagues) {
    await db.query(
      `insert into league_settings (league_id, post_draft_players_unfreeze_time, start_scoring_on, live_draft_time) values ($1, $2, $3, case when $4::text is null then null else now() + $4::interval end)`,
      [l.id, l.unfreeze, l.startScoring, l.liveDraftIn],
    )
    await db.query('insert into league_statuses (league_id, status) values ($1, $2)', [l.id, l.status])
    await db.query('insert into league_finalized_status (league_id, updated_by) values ($1, $2)', [l.id, l.members[0]])
    for (const [i, m] of l.members.entries()) await db.query('insert into league_members (league_id, manager_id, joined_at) values ($1, $2, $3)', [l.id, m, new Date(Date.UTC(2026, 11, 1 + i))])
    for (let w = 1; w <= l.weeks; w++) {
      await db.query(`insert into league_schedule (league_id, week_number, week_type, week_start, week_end) values ($1, $2, $3, date '2027-03-29' + ($2 - 1) * 7, date '2027-03-29' + ($2 - 1) * 7 + 6)`, [l.id, w, w === l.weeks ? 'playoffs' : 'regular_season'])
    }
    let pick = 1
    for (let r = 1; r <= l.rounds; r++) {
      const order = r % 2 ? l.members : [...l.members].reverse()
      for (const m of order) {
        const picked = l.picked || l.status === 'drafting now'
        const isLast = pick === l.teams * l.rounds
        await db.query(
          `insert into draft_picks (league_id, round_number, pick_number, manager_id, player_id, picked_at) values ($1, $2, $3, $4, $5, $6)`,
          [l.id, r, pick, m, picked ? l.players[pick - 1] : null, picked ? new Date(plan.now - (isLast ? l.lastPickAgo : 30) * 60_000) : null],
        )
        pick++
      }
    }
  }
}

async function results(db) {
  const q = async (sql) => (await db.query(sql)).rows
  return {
    statuses: await q('select league_id, status from league_statuses order by league_id'),
    ownership: await q('select league_id, player_id, status, manager_id, off_waiver from league_player_ownership order by league_id, player_id'),
    roster: await q('select league_id, manager_id, player_id, game_date, position from league_roster_positions order by league_id, player_id, game_date'),
    waiver: await q('select league_id, manager_id, rank from waiver_priority order by league_id, rank'),
    matchups: await q('select league_id, week_number, week_type, start_date, end_date, manager_id_a, manager_id_b from league_matchups order by league_id, week_number, manager_id_a'),
    picks: await q('select league_id, pick_number, manager_id, player_id, picked_at from draft_picks order by league_id, pick_number'),
  }
}

test('等價：同一份資料、同一個亂數種子，抽出前（20270171）與抽出後（＋20270177）的 update_league_lifecycle 各表結果完全相同', async () => {
  const plan = buildPlan()
  const before = await freshLeagueDb([OLD_ONLY])
  const after = await freshLeagueDb([OLD_ONLY])
  try {
    await markApplied(after, '20270171_draft_room_open_30min')
    await after.exec(MIG)
    await applyPlan(before, plan)
    await applyPlan(after, plan)
    for (const db of [before, after]) {
      await db.query('select setseed(0.42)')
      await db.query('select public.update_league_lifecycle()')
    }
    const a = await results(before)
    const b = await results(after)
    assert.deepEqual(b, a, '兩邊完全相同')

    // 確認這份資料真的走過每一段（否則「相同」沒有意義）
    const status = Object.fromEntries(a.statuses.map((s) => [s.league_id, s.status]))
    const [done4, done6, notYet, opening, season] = plan.leagues
    assert.equal(status[done4.id], 'post-draft & pre-season')
    assert.equal(status[done6.id], 'post-draft & pre-season')
    assert.equal(status[notYet.id], 'drafting now', '最後一手未滿 15 分鐘：不收尾')
    assert.equal(status[opening.id], 'drafting now', 'DRAFT START 段')
    assert.equal(status[season.id], 'in season', 'SEASON START 段')
    const own = (l) => a.ownership.filter((o) => o.league_id === l.id)
    assert.equal(own(done4).filter((o) => o.status === 'On Team').length, 12)
    assert.ok(own(done4).filter((o) => o.status === 'Waiver').length > 0, '沒被選走的球員進 Waiver')
    assert.equal(own(notYet).length, 0)
    assert.equal(a.waiver.filter((w) => w.league_id === done6.id).length, 6)
    assert.equal(a.matchups.filter((m) => m.league_id === done6.id).length, 9, '3 週例行賽 × 3 場（最後一週是季後賽，不排）')
    assert.ok(own(done6).filter((o) => o.status === 'Waiver').every((o) => o.off_waiver), '解凍日有寫入')
    assert.ok(a.roster.filter((r) => r.league_id === done4.id).length > 0)
  } finally {
    await before.close()
    await after.close()
  }
})

// ───────────── 直接呼叫（手動登錄送出時的用法） ─────────────
test('finish_draft_for_league：pre-draft 狀態、籤表完整（手動登錄送出的情況）也能完成收尾；找不到聯盟就報錯', async () => {
  const db = await freshLeagueDb([OLD_ONLY])
  try {
    await markApplied(db, '20270171_draft_room_open_30min')
    await db.exec(MIG)
    const players = await seedPlayers(db, 10)
    const { leagueId, members } = await seedLeague(db, { teams: 4, status: 'pre-draft', settings: { post_draft_players_unfreeze_time: '1 day' }, weeks: 3 })
    await seedPicks(db, leagueId, members, 2, { playerIds: players.slice(0, 8), pickedAgoMinutes: 0 })
    await db.query('select public.finish_draft_for_league($1)', [leagueId])
    const status = (await db.query('select status from league_statuses where league_id = $1', [leagueId])).rows[0].status
    assert.equal(status, 'post-draft & pre-season')
    const own = (await db.query(`select status, count(*)::int n from league_player_ownership where league_id = $1 group by status order by status`, [leagueId])).rows
    assert.deepEqual(own, [{ status: 'On Team', n: 8 }, { status: 'Waiver', n: 2 }])
    assert.equal((await db.query('select count(*)::int n from waiver_priority where league_id = $1', [leagueId])).rows[0].n, 4)
    assert.equal((await db.query('select count(*)::int n from league_matchups where league_id = $1', [leagueId])).rows[0].n, 6, '3 週 × 2 場')

    await assert.rejects(db.query('select public.finish_draft_for_league($1)', ['00000000-0000-0000-0000-000000000000']), /找不到聯盟/)
  } finally {
    await db.close()
  }
})

// ───────────── migration 本身 ─────────────
test('migration：沒套用 20270171 時明確報錯；可重複套用；只有 service_role 能執行；rollback 兩次後還原成 20270171，之後可再套用', async () => {
  const bare = await freshLeagueDb([OLD_ONLY])
  try {
    await assert.rejects(bare.exec(MIG), /請先套用 20270171_draft_room_open_30min\.sql/)
  } finally {
    await bare.close()
  }

  const db = await freshLeagueDb([OLD_ONLY])
  try {
    await markApplied(db, '20270171_draft_room_open_30min')
    const def = async (name) => (await db.query(`select pg_get_functiondef(p.oid) d from pg_proc p where p.proname = $1`, [name])).rows[0]?.d ?? null
    const oldDef = await def('update_league_lifecycle')
    await db.exec(MIG)
    await db.exec(MIG)
    const versions = (await db.query('select version from schema_migrations order by version')).rows.map((r) => r.version)
    assert.deepEqual(versions, ['20270171_draft_room_open_30min', '20270177_finish_draft_function'])
    const priv = (await db.query(`select has_function_privilege('anon', 'public.finish_draft_for_league(uuid)', 'execute') a, has_function_privilege('authenticated', 'public.finish_draft_for_league(uuid)', 'execute') u, has_function_privilege('service_role', 'public.finish_draft_for_league(uuid)', 'execute') s`)).rows[0]
    assert.deepEqual(priv, { a: false, u: false, s: true })
    const newDef = await def('update_league_lifecycle')
    assert.notEqual(newDef, oldDef)

    await db.exec(ROLLBACK)
    await db.exec(ROLLBACK)
    assert.equal(await def('update_league_lifecycle'), oldDef, 'rollback 後與 20270171 相同')
    assert.equal(await def('finish_draft_for_league'), null, '函式已刪除')
    assert.deepEqual((await db.query('select version from schema_migrations order by version')).rows.map((r) => r.version), ['20270171_draft_room_open_30min'])

    await db.exec(MIG)
    assert.equal(await def('update_league_lifecycle'), newDef, '可再套用')
  } finally {
    await db.close()
  }
})

test('靜態比對在 CRLF 換行下也成立：readRepo 統一成 LF（Windows 的 git 可能取出 CRLF，#535 審查）', async () => {
  const { normalizeEol } = await import('./pglite-league-fixture.mjs')
  for (const text of [OLD, MIG, ROLLBACK]) {
    const crlf = text.replace(/\n/g, '\r\n')
    assert.notEqual(crlf, text)
    assert.equal(normalizeEol(crlf), text)
  }
  // 用 CRLF 版本走一次同樣的比對：先統一換行，再取函式與迴圈本體
  const oldLifecycle = fnSql(normalizeEol(OLD.replace(/\n/g, '\r\n')), 'update_league_lifecycle')
  const finish = fnSql(normalizeEol(MIG.replace(/\n/g, '\r\n')), 'finish_draft_for_league')
  assert.ok(finish.includes(loopBody(oldLifecycle)))
})
