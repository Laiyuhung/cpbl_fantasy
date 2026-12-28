// 玩家積分結算的記憶體假資料層（tests/rating-settle.test.mjs 用）。不是 *.test.mjs，不會被當成測試。
// 介面和 src/lib/server/domains/rating/repo.js 一樣（回傳 { data, error }），資料列用資料庫的欄位名稱（snake_case）。
// tests/fake-postgrest.mjs 的寫入不會改動資料表，沒辦法驗證「刪掉重寫」，所以結算服務用這個假的 repo 測。
//   const repo = createFakeRatingRepo({ matchups, scoring: { L1: 'Head-to-Head' }, testLeagues: ['L9'] })
//   repo.failNext('upsertHistory')   // 下一次呼叫回傳錯誤
//   repo.calls                       // 呼叫紀錄 [{ fn, args }]

const clone = (x) => JSON.parse(JSON.stringify(x))

export function createFakeRatingRepo({ matchups = [], scoring = {}, testLeagues = [], history = [], ratings = [] } = {}) {
  const state = { matchups: clone(matchups), scoring: { ...scoring }, testLeagues: [...testLeagues], history: clone(history), ratings: clone(ratings), cronRuns: [], failures: new Set(), calls: [] }
  const hKey = (r) => `${r.matchup_id}|${r.manager_id}`
  const maybeFail = (fn, args) => {
    state.calls.push({ fn, args })
    if (state.failures.has(fn)) {
      state.failures.delete(fn)
      return { error: { message: `${fn} 假失敗` } }
    }
    return null
  }
  const sortHistory = (rows) => rows.sort((x, y) => (x.batch_date < y.batch_date ? -1 : x.batch_date > y.batch_date ? 1 : hKey(x) < hKey(y) ? -1 : 1))

  return {
    state,
    get calls() { return state.calls },
    failNext(fn) { state.failures.add(fn) },
    callsTo(fn) { return state.calls.filter((c) => c.fn === fn) },

    async listMatchups(fromDate, beforeDate) {
      const fail = maybeFail('listMatchups', [fromDate, beforeDate])
      if (fail) return { data: null, ...fail }
      return { data: clone(state.matchups.filter((m) => m.end_date >= fromDate && m.end_date < beforeDate && m.manager_id_b != null)), error: null }
    },
    async listScoringTypes(leagueIds) {
      const fail = maybeFail('listScoringTypes', [leagueIds])
      if (fail) return { data: null, ...fail }
      return { data: leagueIds.filter((id) => id in state.scoring).map((id) => ({ league_id: id, scoring_type: state.scoring[id] })), error: null }
    },
    async listTestLeagueIds() {
      return { data: state.testLeagues.map((league_id) => ({ league_id })), error: null }
    },
    async listHistory(fromDate) {
      const fail = maybeFail('listHistory', [fromDate])
      if (fail) return { data: null, ...fail }
      return { data: clone(sortHistory(state.history.filter((r) => r.batch_date >= fromDate))), error: null }
    },
    async listRatings() {
      return { data: clone(state.ratings), error: null }
    },
    async deleteHistoryFrom(fromDate) {
      const fail = maybeFail('deleteHistoryFrom', [fromDate])
      if (fail) return fail
      state.history = state.history.filter((r) => r.batch_date < fromDate)
      return { error: null }
    },
    async upsertHistory(rows) {
      const fail = maybeFail('upsertHistory', [clone(rows)])
      if (fail) return fail
      const byKey = new Map(state.history.map((r) => [hKey(r), r]))
      for (const r of clone(rows)) byKey.set(hKey(r), r)
      state.history = [...byKey.values()]
      return { error: null }
    },
    async upsertRatings(rows) {
      const fail = maybeFail('upsertRatings', [clone(rows)])
      if (fail) return fail
      const byKey = new Map(state.ratings.map((r) => [r.manager_id, r]))
      for (const r of clone(rows)) byKey.set(r.manager_id, r)
      state.ratings = [...byKey.values()]
      return { error: null }
    },
    async deleteRatings(ids) {
      const fail = maybeFail('deleteRatings', [ids])
      if (fail) return fail
      state.ratings = state.ratings.filter((r) => !ids.includes(r.manager_id))
      return { error: null }
    },
    async logCronRun(entry) {
      state.cronRuns.push(entry)
      return { error: null }
    },
  }
}

/** 資料庫欄位名稱的對戰列（ZZ 假資料）。 */
let seq = 0
export const dbMatchup = (over = {}) => ({
  id: over.id ?? `mm${String(++seq).padStart(4, '0')}`,
  league_id: 'L1',
  week_number: 1,
  week_type: 'regular_season',
  end_date: '2027-04-05',
  manager_id_a: 'ZZ-A',
  manager_id_b: 'ZZ-B',
  winner_manager_id: 'ZZ-A',
  is_tie: false,
  score_a: 6,
  score_b: 4,
  tie_categories_count: 0,
  ...over,
})
