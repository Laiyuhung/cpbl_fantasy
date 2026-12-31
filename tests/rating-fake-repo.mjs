// 玩家積分結算的記憶體假資料層（tests/rating-settle.test.mjs 用）。不是 *.test.mjs，不會被當成測試。
// 介面和 src/lib/server/domains/rating/repo.js 一樣（回傳 { data, error }），資料列用資料庫的欄位名稱（snake_case）。
// tests/fake-postgrest.mjs 的寫入不會改動資料表，沒辦法驗證「刪掉重寫」，所以結算服務用這個假的 repo 測。
//   const repo = createFakeRatingRepo({ matchups, scoring: { L1: 'Head-to-Head' }, testLeagues: ['L9'] })
//   實力分用的資料（#484 PR 4b-2）：weekly（v_weekly_manager_stats 的列）、members（league_members 的列）、rosters（league_id → roster_positions）
//   repo.failNext('applyReplay')     // 下一次呼叫回傳錯誤（寫入是單一交易：失敗時資料表完全不變）
//   repo.holdLock()                  // 模擬另一個結算正持有 advisory lock：applyReplay 回傳 busy
//   repo.beforeApply = async () => {} // applyReplay 讀取指紋比對之前執行（測試用來模擬「讀取之後、寫入之前，別的結算改了資料」）
//   repo.calls                       // 呼叫紀錄 [{ fn, args }]

const clone = (x) => JSON.parse(JSON.stringify(x))

export function createFakeRatingRepo({ matchups = [], scoring = {}, testLeagues = [], history = [], ratings = [], weekly = [], members = [], rosters = {} } = {}) {
  const state = {
    matchups: clone(matchups), scoring: { ...scoring }, testLeagues: [...testLeagues], history: clone(history), ratings: clone(ratings),
    weekly: clone(weekly), members: clone(members), rosters: clone(rosters), cronRuns: [], failures: new Set(), calls: [], nextId: 1, locked: false,
  }
  for (const r of state.history) r.id = r.id ?? state.nextId++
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
    holdLock() { state.locked = true },
    releaseLock() { state.locked = false },
    callsTo(fn) { return state.calls.filter((c) => c.fn === fn) },

    async listMatchups(fromDate, beforeDate) {
      const fail = maybeFail('listMatchups', [fromDate, beforeDate])
      if (fail) return { data: null, ...fail }
      return { data: clone(state.matchups.filter((m) => m.end_date >= fromDate && m.end_date < beforeDate && m.manager_id_b != null)), error: null }
    },
    async listLeagueSettings() {
      const fail = maybeFail('listLeagueSettings', [])
      if (fail) return { data: null, ...fail }
      const ids = [...new Set([...Object.keys(state.scoring), ...Object.keys(state.rosters)])].sort()
      return { data: ids.map((id) => ({ league_id: id, scoring_type: state.scoring[id] ?? null, roster_positions: state.rosters[id] ?? null })), error: null }
    },
    async listWeeklyStats(fromWeekStart) {
      const fail = maybeFail('listWeeklyStats', [fromWeekStart])
      if (fail) return { data: null, ...fail }
      return { data: clone(state.weekly.filter((r) => r.week_start >= fromWeekStart)), error: null }
    },
    async listLeagueMembers() {
      const fail = maybeFail('listLeagueMembers', [])
      if (fail) return { data: null, ...fail }
      return { data: clone(state.members), error: null }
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
    // 對應資料庫的 rating_apply_replay：鎖 → 讀取指紋比對 → 同一個交易內刪除、寫回、更新、移除。拿不到鎖回傳 busy，指紋不符回傳 stale（都沒有任何改動）。
    async applyReplay({ expectedCount, expectedMaxId, fromDate, history: newHistory, upsert, remove }) {
      const fail = maybeFail('applyReplay', [clone({ expectedCount, expectedMaxId, fromDate, history: newHistory, upsert, remove })])
      if (fail) return { data: null, ...fail }
      if (this.beforeApply) await this.beforeApply()
      if (state.locked) return { data: { status: 'busy' }, error: null }
      const maxId = state.history.reduce((m, r) => Math.max(m, r.id ?? 0), 0)
      if (state.history.length !== expectedCount || maxId !== expectedMaxId) return { data: { status: 'stale' }, error: null }
      // 先在副本上做完全部變更，最後一次換進去（模擬交易：中途出錯就整個不生效）
      let nextHistory = state.history
      let deleted = 0
      let inserted = 0
      if (fromDate != null) {
        if (newHistory.some((r) => r.batch_date < fromDate)) return { data: null, error: { message: '歷史列的結算日早於起始日' } }
        nextHistory = state.history.filter((r) => r.batch_date < fromDate)
        deleted = state.history.length - nextHistory.length
        let nextId = state.nextId
        const byKey = new Map(nextHistory.map((r) => [hKey(r), r]))
        for (const r of clone(newHistory)) {
          const old = byKey.get(hKey(r))
          byKey.set(hKey(r), { ...r, id: old?.id ?? nextId++ })
          inserted++
        }
        state.nextId = nextId
        nextHistory = [...byKey.values()]
      }
      const byManager = new Map(state.ratings.map((r) => [r.manager_id, r]))
      for (const r of clone(upsert)) byManager.set(r.manager_id, r)
      for (const id of remove) byManager.delete(id)
      state.history = nextHistory
      state.ratings = [...byManager.values()]
      return { data: { status: 'applied', deleted, inserted, upserted: upsert.length, removed: remove.length }, error: null }
    },
    // 通知：與資料庫一樣以 (manager, dedupe) 去重；回傳實際新增的筆數
    async notifyMany(rows) {
      const fail = maybeFail('notifyMany', [rows])
      if (fail) return { data: null, ...fail }
      state.notifications ??= []
      let n = 0
      for (const r of clone(rows)) {
        if (state.notifications.some((x) => x.manager === r.manager && x.dedupe === r.dedupe)) continue
        state.notifications.push(r)
        n++
      }
      return { data: n, error: null }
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
