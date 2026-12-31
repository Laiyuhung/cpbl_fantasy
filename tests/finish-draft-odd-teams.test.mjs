import test from 'node:test'
import assert from 'node:assert/strict'
import { freshLeagueDb, readRepo, markApplied, seedLeague, seedPlayers, seedPicks } from './pglite-league-fixture.mjs'

// #541：奇數隊聯盟收尾時，輪空（NULL）旋轉到陣列前半，manager_id_a 會被寫入 NULL（NOT NULL 欄位 → 整個收尾回滾）。
//   20270182 只改「寫入對戰」那一處：_home 是 NULL 就與 _away 交換。偶數隊行為不變。

const OLD = readRepo('supabase/migrations/20270171_draft_room_open_30min.sql')
const M77 = readRepo('supabase/migrations/20270177_finish_draft_function.sql')
const MIG = readRepo('supabase/migrations/20270182_finish_draft_odd_teams.sql')
const ROLLBACK = readRepo('supabase/rollbacks/rollback_finish_draft_odd_teams.sql')

const fnSql = (src, name) => {
  const a = src.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  assert.ok(a >= 0, `找不到 ${name}`)
  return src.slice(a, src.indexOf('END;$function$;', a) + 'END;$function$;'.length)
}
const lifecycleOnly = { sql: fnSql(OLD, 'update_league_lifecycle') }

async function freshDb() {
  const db = await freshLeagueDb([lifecycleOnly])
  await markApplied(db, '20270171_draft_room_open_30min')
  await db.exec(M77)
  return db
}

async function finish(db, teams, weeks) {
  const players = await seedPlayers(db, teams * 2)
  const { leagueId, members } = await seedLeague(db, { teams, status: 'pre-draft', settings: { post_draft_players_unfreeze_time: '1 day' }, weeks })
  await seedPicks(db, leagueId, members, 2, { playerIds: players.slice(0, teams * 2), pickedAgoMinutes: 0 })
  await db.query('select public.finish_draft_for_league($1)', [leagueId])
  const rows = (await db.query('select week_number, manager_id_a a, manager_id_b b from league_matchups where league_id = $1 order by week_number, a', [leagueId])).rows
  return { leagueId, members, rows }
}

test('靜態：20270182 的函式與 20270177 只差「寫入對戰」那一處；rollback 還原成 20270177', () => {
  const before = fnSql(M77, 'finish_draft_for_league')
  const after = fnSql(MIG, 'finish_draft_for_league')
  const oldPart = "                        _home_manager, -- 確保這一欄 NOT NULL，如果 _home 是 NULL 則交換\n                        _away_manager\n"
  const newPart = "                        COALESCE(_home_manager, _away_manager), -- manager_id_a 一定要有人：_home 是 NULL（輪空）就與 _away 交換（#541）\n                        CASE WHEN _home_manager IS NULL THEN NULL ELSE _away_manager END\n"
  assert.ok(before.includes(oldPart))
  assert.equal(before.replace(oldPart, newPart), after)
  assert.equal(fnSql(ROLLBACK, 'finish_draft_for_league'), before)
  assert.doesNotMatch(MIG + ROLLBACK, /cron\./, '不動排程')
  assert.doesNotMatch(ROLLBACK.replace(/--[^\n]*/g, ''), /cascade/i)
})

test('舊版（20270177）：3 隊聯盟收尾會因 manager_id_a 是 NULL 而失敗（重現 #541）', async () => {
  const db = await freshDb()
  try {
    await assert.rejects(finish(db, 3, 4), /manager_id_a|not-null|null value/i)
  } finally {
    await db.close()
  }
})

for (const teams of [3, 5]) {
  test(`20270182：${teams} 隊聯盟收尾成功；每週每隊出現一次、輪空輪流、manager_id_a 沒有 NULL`, async () => {
    const db = await freshDb()
    try {
      await db.exec(MIG)
      const weeks = teams * 2 // 兩輪完整循環
      const { leagueId, members, rows } = await finish(db, teams, weeks)
      assert.equal((await db.query('select status from league_statuses where league_id = $1', [leagueId])).rows[0].status, 'post-draft & pre-season')
      assert.ok(rows.every((r) => r.a), 'manager_id_a 都有人')
      const byWeek = new Map()
      for (const r of rows) byWeek.set(r.week_number, [...(byWeek.get(r.week_number) ?? []), r])
      assert.equal(byWeek.size, weeks)
      const byes = new Map(members.map((m) => [m, 0]))
      for (const [, ms] of byWeek) {
        assert.equal(ms.length, Math.ceil(teams / 2), '每週 ceil(N/2) 列（含一列輪空）')
        const byeRows = ms.filter((r) => r.b === null)
        assert.equal(byeRows.length, 1, '每週剛好一列輪空：manager_id_a 放真人、manager_id_b 是 NULL')
        const seen = ms.flatMap((r) => [r.a, r.b]).filter(Boolean)
        assert.equal(seen.length, teams, '每隊每週都出現一次')
        assert.equal(new Set(seen).size, teams)
        assert.ok(seen.every((x) => members.includes(x)))
        byes.set(byeRows[0].a, byes.get(byeRows[0].a) + 1)
      }
      assert.deepEqual([...byes.values()], Array(teams).fill(2), '輪空輪流：每隊輪空次數相同')
    } finally {
      await db.close()
    }
  })
}

test('20270182：偶數隊（4 隊）的對戰與 20270177 完全相同（同一個亂數種子）', async () => {
  const run = async (withFix) => {
    const db = await freshDb()
    try {
      if (withFix) await db.exec(MIG)
      await db.query('select setseed(0.42)')
      const players = await seedPlayers(db, 8)
      const { leagueId, members } = await seedLeague(db, { teams: 4, status: 'pre-draft', settings: { post_draft_players_unfreeze_time: '1 day' }, weeks: 4 })
      await seedPicks(db, leagueId, members, 2, { playerIds: players, pickedAgoMinutes: 0 })
      await db.query('select setseed(0.42)')
      await db.query('select public.finish_draft_for_league($1)', [leagueId])
      const idx = (id) => members.indexOf(id)
      return (await db.query('select week_number, manager_id_a a, manager_id_b b from league_matchups where league_id = $1 order by week_number, a', [leagueId])).rows.map((r) => [r.week_number, idx(r.a), idx(r.b)])
    } finally {
      await db.close()
    }
  }
  const a = await run(false)
  const b = await run(true)
  assert.equal(a.length, 8)
  assert.equal(b.length, 8)
  assert.deepEqual(b.map((r) => [r[0]]), a.map((r) => [r[0]]))
  assert.equal(new Set(b.map((r) => `${r[0]}:${[r[1], r[2]].sort()}`)).size, 8, '每週兩場、沒有重複')
})

test('migration：沒套用 20270177 時明確報錯；可重複套用；授權不變；rollback 兩次後可再套用', async () => {
  const bare = await freshLeagueDb([lifecycleOnly])
  try {
    await assert.rejects(bare.exec(MIG), /請先套用 20270177_finish_draft_function\.sql/)
  } finally {
    await bare.close()
  }
  const db = await freshDb()
  try {
    const def = async () => (await db.query(`select pg_get_functiondef(p.oid) d from pg_proc p where p.proname = 'finish_draft_for_league'`)).rows[0].d
    const oldDef = await def()
    await db.exec(MIG)
    await db.exec(MIG)
    const newDef = await def()
    assert.notEqual(newDef, oldDef)
    const priv = (await db.query(`select has_function_privilege('anon', 'public.finish_draft_for_league(uuid)', 'execute') a, has_function_privilege('authenticated', 'public.finish_draft_for_league(uuid)', 'execute') u, has_function_privilege('service_role', 'public.finish_draft_for_league(uuid)', 'execute') s`)).rows[0]
    assert.deepEqual(priv, { a: false, u: false, s: true })
    assert.ok((await db.query(`select 1 from schema_migrations where version = '20270182_finish_draft_odd_teams'`)).rows.length)
    await db.exec(ROLLBACK)
    await db.exec(ROLLBACK)
    assert.equal(await def(), oldDef)
    assert.equal((await db.query(`select 1 from schema_migrations where version = '20270182_finish_draft_odd_teams'`)).rows.length, 0)
    await db.exec(MIG)
    assert.equal(await def(), newDef)
  } finally {
    await db.close()
  }
})
