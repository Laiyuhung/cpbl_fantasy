// 測試用的假 PostgREST：把 supabaseAdmin 發出的 HTTP 請求（global fetch）接到記憶體裡的資料表。
// 只支援測試會用到的部分：GET 的 eq／in／ilike 篩選、single／maybeSingle、insert／update／upsert／delete、rpc。
//   const db = installFakePostgrest({ league_members: [...] }, { rpc: { transfer_league_manager: (args) => ({ ok: true }) } })
//   db.calls → [{ method, table, filters, body }]；db.fail[table] = { message, code } 讓那張表的下一個請求回錯誤
// 呼叫前要先設好 NEXT_PUBLIC_SUPABASE_URL／SUPABASE_SERVICE_ROLE_KEY（supabaseAdmin 第一次使用時才讀）。
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

function parseFilters(params) {
  const filters = []
  for (const [key, raw] of params) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(key)) continue
    const m = /^(eq|in|neq|gte|lte|ilike)\.(.*)$/.exec(raw)
    if (!m) continue
    let value = m[2]
    if (m[1] === 'in') value = value.replace(/^\(|\)$/g, '').split(',').map((v) => v.replace(/^"|"$/g, ''))
    filters.push({ col: key, op: m[1], value })
  }
  return filters
}

const matches = (row, filters) => filters.every(({ col, op, value }) => {
  const v = row[col] == null ? row[col] : String(row[col])
  if (op === 'eq') return v === value
  if (op === 'neq') return v !== value
  if (op === 'in') return value.includes(v)
  if (op === 'ilike') { // % 是萬用字元，\ 跳脫
    const re = new RegExp('^' + value.replace(/\\(.)|%|[.*+?^${}()|[\]\\]/g, (m, esc) => (esc !== undefined ? esc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : m === '%' ? '.*' : '\\' + m)) + '$', 'i')
    return v != null && re.test(v)
  }
  return true
})

export function installFakePostgrest(tables = {}, { rpc = {} } = {}) {
  process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'http://127.0.0.1:1'
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-key'
  const db = { tables: structuredClone(tables), calls: [], fail: {}, rpc }
  const realFetch = globalThis.fetch
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url)
    const method = (init.method || 'GET').toUpperCase()
    const headers = new Headers(init.headers || {})
    const path = url.pathname.replace(/^\/rest\/v1\//, '')
    const body = init.body ? JSON.parse(init.body) : undefined
    if (path.startsWith('rpc/')) {
      const name = path.slice(4)
      db.calls.push({ method, rpc: name, body })
      if (db.fail[`rpc:${name}`]) { const e = db.fail[`rpc:${name}`]; delete db.fail[`rpc:${name}`]; return json(e, 400) }
      const fn = db.rpc[name]
      if (!fn) return json({ message: `function ${name} does not exist`, code: '42883' }, 404)
      return json(await fn(body))
    }
    const table = path
    const filters = parseFilters(url.searchParams)
    db.calls.push({ method, table, filters, body })
    if (db.fail[table]) { const e = db.fail[table]; delete db.fail[table]; return json(e, 400) }
    const rows = (db.tables[table] ||= [])
    const wantsObject = (headers.get('accept') || '').includes('vnd.pgrst.object')
    const returning = (headers.get('prefer') || '').includes('return=representation')

    if (method === 'GET' || method === 'HEAD') {
      const hit = rows.filter((r) => matches(r, filters))
      if (wantsObject) {
        if (hit.length !== 1) return json({ code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${hit.length} rows` }, 406)
        return json(hit[0])
      }
      return json(hit)
    }
    if (method === 'POST') { // insert／upsert
      const list = Array.isArray(body) ? body : [body]
      const onConflict = url.searchParams.get('on_conflict')
      for (const r of list) {
        const i = onConflict ? rows.findIndex((x) => String(x[onConflict]) === String(r[onConflict])) : -1
        if (i >= 0) rows[i] = { ...rows[i], ...r }
        else rows.push({ ...r })
      }
      return returning ? json(list) : new Response(null, { status: 201 })
    }
    if (method === 'PATCH') {
      const hit = rows.filter((r) => matches(r, filters))
      hit.forEach((r) => Object.assign(r, body))
      return returning ? json(hit) : new Response(null, { status: 204 })
    }
    if (method === 'DELETE') {
      const keep = rows.filter((r) => !matches(r, filters))
      const removed = rows.filter((r) => matches(r, filters))
      db.tables[table] = keep
      return returning ? json(removed) : new Response(null, { status: 204 })
    }
    return json({ message: 'unsupported' }, 400)
  }
  db.restore = () => { globalThis.fetch = realFetch }
  return db
}
