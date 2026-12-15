import test from 'node:test'
import assert from 'node:assert/strict'
import { createLeagueRepo } from '../src/lib/server/repos/leagueRepo.js'

// 假 client：記錄查詢條件，回傳預先設定好的列
function fake(tables) {
  const log = []
  return {
    log,
    from(table) {
      const q = { table, cols: null, filters: [] }
      const done = (single) => {
        log.push({ table, cols: q.cols, filters: q.filters })
        let rows = (tables[table] || []).filter((r) => q.filters.every(([c, v]) => r[c] === v))
        if (single) return Promise.resolve({ data: rows[0] ?? null, error: null })
        return Promise.resolve({ data: rows, error: null })
      }
      const chain = {
        select(c) { q.cols = c; return chain },
        eq(c, v) { q.filters.push([c, v]); return chain },
        maybeSingle: () => done(true),
        then: (res, rej) => done(false).then(res, rej),
      }
      return chain
    },
  }
}

const tables = {
  league_settings: [{ league_id: 'L1', max_teams: 4, league_name: 'A' }],
  league_statuses: [{ league_id: 'L1', status: 'pre-draft' }],
  league_members: [{ league_id: 'L1', manager_id: 'm1', role: 'Commissioner', nickname: 'x' }, { league_id: 'L1', manager_id: 'm2', role: 'member', nickname: 'y' }, { league_id: 'L2', manager_id: 'm1', role: 'member', nickname: 'z' }],
}

test('getSettings：依聯盟與指定欄位查；查無此聯盟 data 為 null', async () => {
  const db = fake(tables); const repo = createLeagueRepo(db)
  assert.equal((await repo.getSettings('L1', 'max_teams')).data.max_teams, 4)
  assert.deepEqual(db.log[0].cols, 'max_teams')
  assert.equal((await repo.getSettings('L1')).data.league_name, 'A')
  assert.equal(db.log[1].cols, '*')
  const none = await repo.getSettings('NOPE', 'max_teams')
  assert.deepEqual([none.data, none.error], [null, null])
})

test('getStatus：只回狀態字串；查無回 null', async () => {
  const repo = createLeagueRepo(fake(tables))
  assert.deepEqual(await repo.getStatus('L1'), { data: 'pre-draft', error: null })
  assert.deepEqual(await repo.getStatus('NOPE'), { data: null, error: null })
})

test('getMember／listMembers：只看這個聯盟', async () => {
  const repo = createLeagueRepo(fake(tables))
  assert.equal((await repo.getMember('L1', 'm2')).data.role, 'member')
  assert.equal((await repo.getMember('L1', 'nobody')).data, null)
  assert.deepEqual((await repo.listMembers('L1', 'manager_id')).data.map((m) => m.manager_id), ['m1', 'm2'])
  assert.equal((await repo.listMembers('L2')).data.length, 1)
})
