// 記憶體假的 supabase client（測試用，只支援即時同步／打序同步用到的操作）
const PK = { cpbl_game_boxscores: ['season', 'kind_code', 'game_no'], cpbl_scrape_state: ['key'], cpbl_live_config: ['id'], cpbl_live_runs: ['id'], cpbl_schedule: ['uuid'], starting_lineup: ['id'], starting_lineup_official: ['game_date', 'game_no', 'team'], player_list: ['player_id'], player_team_history: ['id'] }
export function fakeDb(seed = {}) {
  const t = { starting_lineup: [], starting_lineup_official: [], player_list: [], player_team_history: [], cpbl_game_boxscores: [], cpbl_scrape_state: [], cpbl_live_config: [], cpbl_live_runs: [], cpbl_schedule: [], ...seed }
  let runId = 0
  const pkOf = (table, r) => PK[table].map((k) => r[k]).join('|')
  const from = (table) => {
    const rows = t[table]
    let mode = 'select', filters = [], orders = [], lim = null, rng = null, payload = null, opts = {}, wantRows = false
    const q = {
      select() { if (mode !== 'select') wantRows = true; return q },
      eq(c, v) { filters.push((r) => r[c] === v); return q },
      in(c, vs) { filters.push((r) => vs.includes(String(r[c]).slice(0, 10)) || vs.includes(r[c])); return q },
      gte(c, v) { filters.push((r) => r[c] !== null && r[c] !== undefined && String(r[c]) >= String(v)); return q },
      lte(c, v) { filters.push((r) => String(r[c]) <= String(v)); return q },
      lt(c, v) { filters.push((r) => String(r[c]) < String(v)); return q },
      not(c, op, v) { filters.push((r) => !(op === 'is' && v === null ? r[c] === null || r[c] === undefined : false)); return q },
      order(c, o = {}) { orders.push([c, o.ascending !== false]); return q },
      limit(n) { lim = n; return q },
      range(a, b) { rng = [a, b]; return q },
      insert(p) { mode = 'insert'; payload = p; return q },
      upsert(p, o = {}) { mode = 'upsert'; payload = p; opts = o; return q },
      update(p) { mode = 'update'; payload = p; return q },
      delete() { mode = 'delete'; return q },
      maybeSingle() { return Promise.resolve(run()).then((r) => ({ data: r.data?.[0] ?? null, error: r.error })) },
      then(res, rej) { return Promise.resolve(run()).then(res, rej) },
    }
    function run() {
      const match = (r) => filters.every((f) => f(r))
      if (mode === 'insert') {
        const list = Array.isArray(payload) ? payload : [payload]
        for (const p of list) { const r = { ...p }; if (table === 'cpbl_live_runs') r.id = ++runId; if (table === 'starting_lineup' && !r.id) r.id = `L${++runId}`; rows.push(r) }
        return { data: null, error: null }
      }
      if (mode === 'upsert') {
        const list = Array.isArray(payload) ? payload : [payload]
        for (const p of list) {
          const i = rows.findIndex((r) => pkOf(table, r) === pkOf(table, p))
          if (i >= 0) { if (!opts.ignoreDuplicates) rows[i] = { ...rows[i], ...p } } else rows.push({ ...p })
        }
        return { data: null, error: null }
      }
      if (mode === 'update') {
        const hit = rows.filter(match)
        hit.forEach((r) => Object.assign(r, payload))
        return { data: wantRows ? hit.map((r) => ({ ...r })) : null, error: null }
      }
      if (mode === 'delete') { for (let i = rows.length - 1; i >= 0; i--) if (match(rows[i])) rows.splice(i, 1); return { data: null, error: null } }
      let out = rows.filter(match).map((r) => ({ ...r }))
      for (const [c, asc] of [...orders].reverse()) out.sort((a, b) => (a[c] < b[c] ? -1 : a[c] > b[c] ? 1 : 0) * (asc ? 1 : -1))
      if (rng) out = out.slice(rng[0], rng[1] + 1)
      if (lim !== null) out = out.slice(0, lim)
      return { data: out, error: null }
    }
    return q
  }
  return { from, t }
}

