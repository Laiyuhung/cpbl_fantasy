// 測試用的假資料庫：攔下 supabaseAdmin 的 fetch，用記憶體裡的資料表回應 PostgREST 請求。
// 不是 *.test.mjs，不會被當成測試；由測試檔 import。
//
//   import { installFakeDb } from './fake-postgrest.mjs'
//   const db = installFakeDb()                        // 要在 import supabaseAdmin 相關模組「之前」呼叫（會設定環境變數）
//   db.tables = { player_list: [...], v_batter_positions: 'ERROR' }  // 'ERROR'：這張表回 500
//   db.calls                                         // [{ table, method, params }]
//   db.restore()                                     // 還原真的 fetch
// 注意：要測的模組請在檔案開頭（第一個 test() 之前）全部 import 完；在 test() 之間 await import 的話，
// 前面的測試可能已經跑完並觸發 after(() => db.restore())，後面的查詢就會打到真的網路。
//
// 支援的範圍只到本專案測試需要的程度：
//   · 過濾：eq、neq、in、is（null／true／false）、not.is、gte、lte、gt、lt；or=(...) 與其他運算子會被忽略（回傳不過濾）
//   · 排序：order=col.asc|desc（多欄）；分頁：offset／limit
//   · 單筆：.single()（Accept: vnd.pgrst.object+json）沒有剛好一列時回 406 PGRST116；.maybeSingle() 由 supabase-js 自己處理
//   · 計數：Prefer: count=exact 時回 content-range；HEAD 不回內容
//   · 寫入（POST／PATCH／DELETE）：只記錄呼叫（含 body）並回空陣列，資料表不變
//   · rpc：db.rpc = { 函式名: (參數) => 回傳值 }；沒設定的 rpc 回空陣列
//   · select 只看最外層欄位；巢狀關聯（player:player_list(...)）請直接放在測試資料列裡

import { AsyncLocalStorage } from 'node:async_hooks'
// Next 的請求範圍（cookies()）需要全域的 AsyncLocalStorage；要在任何 import next/headers 的模組載入前設好
globalThis.AsyncLocalStorage ??= AsyncLocalStorage

const json = (body, status = 200, headers = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

function parseValue(v) {
  if (v === 'null') return null
  if (v === 'true') return true
  if (v === 'false') return false
  return v
}

function splitList(inner) {
  return inner.split(',').map((s) => s.trim().replace(/^"(.*)"$/, '$1'))
}

function matches(row, col, expr) {
  const v = row[col]
  const s = v === null || v === undefined ? null : String(v)
  let m
  if ((m = /^not\.is\.(.*)$/.exec(expr))) return !matches(row, col, `is.${m[1]}`)
  if ((m = /^is\.(.*)$/.exec(expr))) return parseValue(m[1]) === null ? v === null || v === undefined : v === parseValue(m[1])
  if ((m = /^eq\.(.*)$/.exec(expr))) return s === m[1]
  if ((m = /^neq\.(.*)$/.exec(expr))) return s !== m[1]
  if ((m = /^in\.\((.*)\)$/.exec(expr))) return splitList(m[1]).includes(s)
  if ((m = /^gte\.(.*)$/.exec(expr))) return s !== null && s >= m[1]
  if ((m = /^lte\.(.*)$/.exec(expr))) return s !== null && s <= m[1]
  if ((m = /^gt\.(.*)$/.exec(expr))) return s !== null && s > m[1]
  if ((m = /^lt\.(.*)$/.exec(expr))) return s !== null && s < m[1]
  return true // 其他運算子（not.in、like…）不模擬
}

function topLevelColumns(select) {
  if (!select || select === '*') return null
  const cols = []
  let depth = 0, cur = ''
  for (const ch of select) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) { cols.push(cur.trim()); cur = '' } else cur += ch
  }
  if (cur.trim()) cols.push(cur.trim())
  if (cols.some((c) => c === '*')) return null
  return cols.map((c) => c.split('(')[0].split(':')[0].trim())
}

export function installFakeDb() {
  process.env.NEXT_PUBLIC_SUPABASE_URL ||= 'http://127.0.0.1:54321'
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-key'
  const realFetch = globalThis.fetch
  const db = {
    tables: {},
    rpc: {},
    calls: [],
    restore() { globalThis.fetch = realFetch },
  }
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    const m = /\/rest\/v1\/(?:rpc\/)?([A-Za-z_0-9]+)/.exec(url.pathname)
    if (!m) return realFetch(input, init)
    const table = m[1]
    const method = (init.method || 'GET').toUpperCase()
    const headers = new Headers(init.headers || {})
    const params = [...url.searchParams.entries()]
    const body = typeof init.body === 'string' && init.body !== 'undefined' ? JSON.parse(init.body) : undefined
    db.calls.push({ table, method, params, body })

    const source = db.tables[table]
    if (source === 'ERROR') return json({ message: `boom: ${table}`, code: 'XX000' }, 500)
    if (url.pathname.includes('/rpc/') && db.rpc[table]) {
      const out = await db.rpc[table](body)
      // 回傳 { __error: {code, message}, status }：模擬資料庫函式丟錯（PostgREST 會回非 2xx 與錯誤內容）
      if (out && out.__error) return json(out.__error, out.status || 400)
      return json(out)
    }
    // db.writeRows[table]：寫入（POST／PATCH／DELETE）要回傳的列；沒設定就是空陣列（代表沒有列被改到）
    if (method !== 'GET' && method !== 'HEAD') return json(db.writeRows?.[table] ?? [])

    let rows = Array.isArray(source) ? source.slice() : []
    let order = null, offset = 0, limit = null, select = null
    for (const [k, v] of params) {
      if (k === 'select') select = v
      else if (k === 'order') order = v
      else if (k === 'offset') offset = Number(v)
      else if (k === 'limit') limit = Number(v)
      else if (k === 'or' || k === 'and' || k.includes('.')) continue
      else rows = rows.filter((r) => matches(r, k, v))
    }
    if (order) {
      const keys = order.split(',').map((o) => { const [col, dir] = o.split('.'); return { col, desc: dir === 'desc' } })
      rows.sort((a, b) => {
        for (const { col, desc } of keys) {
          if (a[col] === b[col]) continue
          const r = a[col] === null || a[col] === undefined ? 1 : b[col] === null || b[col] === undefined ? -1 : a[col] < b[col] ? -1 : 1
          return desc ? -r : r
        }
        return 0
      })
    }
    const total = rows.length
    rows = rows.slice(offset, limit === null ? undefined : offset + limit)
    const cols = topLevelColumns(select)
    if (cols) rows = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => cols.includes(k))))

    const extra = /count=exact/.test(headers.get('Prefer') || '') ? { 'content-range': `${offset}-${offset + rows.length - 1}/${total}` } : {}
    if (method === 'HEAD') return new Response(null, { status: 200, headers: extra })
    if ((headers.get('Accept') || '').includes('vnd.pgrst.object')) {
      if (rows.length !== 1) return json({ code: 'PGRST116', details: `The result contains ${rows.length} rows`, message: 'JSON object requested, multiple (or no) rows returned' }, 406)
      return json(rows[0], 200, extra)
    }
    return json(rows, 200, extra)
  }
  return db
}

// 在 Next 的請求範圍裡執行 fn：next/headers 的 cookies() 需要它，測試裡用給定的 cookie 模擬。
//   requestScope(fn)                                  沒有登入的訪客
//   requestScope(fn, await sessionCookies('u1', 'pw'))  已登入 u1（假資料庫的 managers 要有 { manager_id: 'u1', password: 'pw' }）
export async function requestScope(fn, cookies = {}) {
  const { workAsyncStorage } = await import('next/dist/server/app-render/work-async-storage.external.js')
  const { workUnitAsyncStorage } = await import('next/dist/server/app-render/work-unit-async-storage.external.js')
  const { RequestCookies } = await import('next/dist/server/web/spec-extension/cookies.js')
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ')
  const headers = new Headers(cookie ? { cookie } : {})
  return workAsyncStorage.run({ route: '/test' }, () =>
    workUnitAsyncStorage.run({ type: 'request', phase: 'render', cookies: new RequestCookies(headers) }, fn))
}

// 已登入的 cookie（真的簽章，伺服器端照正常流程驗證；密碼版本與世代從假資料庫的 managers 讀）
export async function sessionCookies(userId, password, epoch = 0) {
  const { USER_COOKIE, SESSION_COOKIE, issueSession, passwordVersion } = await import('../src/lib/shared/session.js')
  return { [USER_COOKIE]: userId, [SESSION_COOKIE]: await issueSession(userId, await passwordVersion(password), epoch) }
}

// 測試裡暫時關掉 console.error（預期中的錯誤 log 不要洗版）
export async function quiet(fn) {
  const orig = console.error
  console.error = () => {}
  try { return await fn() } finally { console.error = orig }
}
