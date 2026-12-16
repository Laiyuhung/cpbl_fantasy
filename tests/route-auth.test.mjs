// 每個 API route「匯出的每一個方法」（GET／POST／PUT／PATCH／DELETE）都必須有權限檢查，或列在下面的白名單（附理由）。
// 目的：擋下「新增 route／方法時忘了加權限」——C03～C05 的問題就是這樣進來的。
// 以前是整個檔案一起判斷（只要檔案裡有一個方法有檢查，其他方法也算過），會漏掉「POST 有檢查、GET 沒有」這種缺口（#179）。
// 現在逐個方法判斷：新增公開方法時，請在 PUBLIC_HANDLERS 加一行「路徑#方法」並寫清楚理由；
// 補上權限檢查後記得把它從白名單拿掉（測試會提醒）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve('src/app/api')
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']

// 這些寫法算「有權限檢查」：require*()（auth.js、cronAuth 等）、getSessionUserId、isSiteAdmin、secretMatches。
// 整個方法轉接到別的 route（export { POST } from '@/app/api/...'）時，權限由那邊把關。
const AUTH_CALL = /\brequire\w+\(|\bgetSessionUserId\b|\bsecretMatches\(|\bisSiteAdmin\(|\baccess:\s*'(?:session|leagueMember|leagueAdmin|leagueAdminOrSiteAdmin|siteAdmin|cron)'/ // withApi 的 access 選項也算（public 不算）

const PUBLIC_HANDLERS = {
  // 登入前／帳號流程：本來就不能要求登入
  'login/route.js#POST': '登入本身',
  'login/unlock/route.js#POST': '用解鎖信 token 解鎖',
  'logout/route.js#POST': '登出（只清 cookie）',
  'register/route.js#POST': '註冊',
  'forgot-password/route.js#POST': '忘記密碼（回應一律相同，防帳號探測）',
  'reset-password/route.js#POST': '用信裡的 token 重設',
  'resend-verification/route.js#POST': '重寄驗證信（回應一律相同）',
  'verify-email/route.js#GET': '用信裡的 token 驗證',
  // 公開資訊
  'health/route.js#GET': '健康檢查（只回「資料庫通不通」與耗時，不含任何資料；監控服務要能不登入呼叫）',
  'announcements/route.js#GET': '公告（維護模式下也要能讀）',
  'public-leagues/route.js#GET': '公開聯盟列表',
  'cpbl-schedule/route.js#GET': '中職公開賽程',
  'schedule/route.js#POST': '中職公開賽程',
  'schedule-dates/route.js#GET': '賽程日期（公開）',
  'starting-status/route.js#GET': '先發名單（公開的比賽資訊）',
  'league-settings/start-dates/route.js#GET': '開季日期選項（不涉及任何聯盟的資料，建立聯盟表單用）',
  'system-settings/create-league/route.js#GET': '「是否開放建立聯盟」的公開旗標（建立聯盟頁要先知道）；修改需要網站管理員（POST）',
  'admin/photo-privacy/route.js#GET': '「球員照片是否公開」的公開旗標（頁面要先知道要不要顯示照片）；修改需要網站管理員（PATCH）',
  'playerslist/route.js#GET': '全站球員清單（球員頁、未登入也能看；模擬賽季資料由 viewerSeesTestData 過濾）；新增球員（POST）需要網站管理員',
  'playerStats/route.js#POST': '球員數據（公開）',
  'playerStats/batting-summary/route.js#GET': '球員數據（公開）',
  'playerStats/pitching-summary/route.js#GET': '球員數據（公開）',
  'playerStats/daily-batting/route.js#POST': '球員數據（公開）',
  'playerStats/daily-pitching/route.js#POST': '球員數據（公開）',
  'playerStats/game-day-status/route.js#GET': '比賽日狀態（公開）',
  'playerStats/player/[playerId]/route.js#GET': '球員數據（公開）',
  'playerStats/recent-games/route.js#GET': '球員近期比賽（公開）',
  'history/[leagueId]/available/route.js#GET': '只回「這個聯盟有沒有歷史頁」的布林值；沒登入、不是成員都回 available: false（登入與成員檢查在 standings 領域的 getHistoryAvailability）',
}

function routeFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) routeFiles(p, out)
    else if (e.name === 'route.js') out.push(p)
  }
  return out
}

// 從 openIdx（一個 '{'）開始，取出配對的大括號區塊
function balanced(src, openIdx) {
  let d = 0
  for (let i = openIdx; i < src.length; i++) {
    if (src[i] === '{') d++
    else if (src[i] === '}' && --d === 0) return src.slice(openIdx, i + 1)
  }
  return src.slice(openIdx)
}

// 檔案裡區域函式 name 的本體（function 宣告或 const 箭頭函式）；找不到回空字串
function definitionOf(src, name) {
  const fn = new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`).exec(src)
  if (fn) return balanced(src, src.indexOf('{', src.indexOf(')', fn.index)))
  const cn = new RegExp(`const\\s+${name}\\s*=`).exec(src)
  if (!cn) return ''
  // 常數（SETTING_KEY 之類）不是函式：只收「箭頭函式」，並且只取到下一個頂層宣告之前
  const rest = src.slice(cn.index + cn[0].length)
  if (!/^\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>/.test(rest)) return ''
  const next = rest.search(/\n(?:export\s|async\s+function|function|const\s)/)
  return next < 0 ? rest : rest.slice(0, next)
}

// 一個方法的「有效文字」：它自己的本體，加上它呼叫到的同檔案函式（最多 3 層），權限檢查常包在 helper 裡
function effectiveText(src, text, self, depth = 0, seen = new Set([self])) {
  if (depth > 3) return text
  let out = text
  // 不只看「呼叫」，也看被當參數傳出去的函式（export const GET = withTiming(handleGet)）
  const called = new Set([...text.matchAll(/\b([A-Za-z_]\w*)\b/g)].map((m) => m[1]))
  for (const name of called) {
    if (seen.has(name)) continue
    const def = definitionOf(src, name)
    if (!def) continue
    seen.add(name)
    out += '\n' + effectiveText(src, def, name, depth + 1, seen)
  }
  return out
}

/** 一支 route 檔裡匯出的所有方法：[{ method, text, delegated }] */
export function handlersOf(src) {
  const list = []
  for (const m of src.matchAll(/export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b/g)) {
    const open = src.indexOf('{', src.indexOf(')', m.index))
    list.push({ method: m[1], text: effectiveText(src, balanced(src, open), m[1]) })
  }
  for (const m of src.matchAll(/export\s+const\s+(GET|POST|PUT|PATCH|DELETE)\s*=/g)) {
    // 只取到下一個 export 之前，避免把同檔案其他方法的權限檢查算進來
    const rest = src.slice(m.index + m[0].length)
    const next = rest.search(/\nexport\s/)
    list.push({ method: m[1], text: effectiveText(src, next < 0 ? rest : rest.slice(0, next), m[1]) })
  }
  for (const m of src.matchAll(/export\s*\{([^}]*)\}\s*from\s*['"]@\/app\/api\//g)) {
    for (const name of m[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      if (METHODS.includes(name)) list.push({ method: name, text: '', delegated: true })
    }
  }
  return list
}

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/')
const handlers = routeFiles(ROOT).flatMap((p) => {
  const src = fs.readFileSync(p, 'utf8')
  return handlersOf(src).map((h) => ({ key: `${rel(p)}#${h.method}`, secured: Boolean(h.delegated) || AUTH_CALL.test(h.text) }))
})
const routes = routeFiles(ROOT).map((p) => ({ rel: rel(p), src: fs.readFileSync(p, 'utf8') }))

test('掃描器本身：找得到各種匯出寫法，並逐方法判斷', () => {
  const src = `
    async function helper() { return getSessionUserId() }
    export async function GET() { return 1 }
    export async function POST() { const u = await helper(); return u }
    export const PUT = withApi(async () => { const { errorResponse } = await requireSelf(); return errorResponse })
    export const DELETE = withTiming(handleDelete)
    async function handleDelete() { return 2 }
  `
  const byMethod = Object.fromEntries(handlersOf(src).map((h) => [h.method, AUTH_CALL.test(h.text)]))
  assert.deepEqual(byMethod, { GET: false, POST: true, PUT: true, DELETE: false })
  // withApi 的 access：public 不算，其他等級（含 leagueAdminOrSiteAdmin）都算
  assert.equal(AUTH_CALL.test("withApi(h, { access: 'public' })"), false)
  assert.equal(AUTH_CALL.test("withApi(h, { access: 'leagueAdminOrSiteAdmin' })"), true)
  assert.deepEqual(handlersOf("export { POST } from '@/app/api/admin/x/route'").map((h) => [h.method, h.delegated]), [['POST', true]])
})

test('每個 API route 的每個方法都有權限檢查，或列在公開白名單', () => {
  const missing = handlers.filter((h) => !h.secured && !(h.key in PUBLIC_HANDLERS)).map((h) => h.key)
  assert.deepEqual(missing, [], `這些方法沒有權限檢查也不在白名單：\n${missing.join('\n')}\n→ 加上 requireSelf／requireLeagueMember／requireSiteAdmin 等，或在 tests/route-auth.test.mjs 的 PUBLIC_HANDLERS 加上並寫明理由`)
})

test('白名單沒有過期項目（方法還在、而且確實沒有權限呼叫）', () => {
  const byKey = new Map(handlers.map((h) => [h.key, h]))
  const stale = []
  for (const k of Object.keys(PUBLIC_HANDLERS)) {
    const h = byKey.get(k)
    if (!h) stale.push(`${k}（方法已不存在）`)
    else if (h.secured) stale.push(`${k}（已經有權限檢查，請從白名單拿掉）`)
  }
  assert.deepEqual(stale, [])
})

// 文件與程式註解裡引用的 src/ 路徑都必須真的存在（#156：改檔名後文件沒跟著改）
test('文件與註解引用的 src/ 路徑都存在', () => {
  const files = ['README.md', 'CHECKLIST.md', ...fs.readdirSync('docs').filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)]
  const missing = []
  for (const f of files) {
    if (!fs.existsSync(f)) continue
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/(?<![\w/@.-])(src\/[\w\-./\[\]()]+\.(?:js|jsx|mjs|css))/g)) {
      const p = m[1].replace(/\.$/, '')
      if (!fs.existsSync(p)) missing.push(`${f}: ${p}`)
    }
  }
  assert.deepEqual(missing, [])
})

// 'use server' 是給 Server Actions 用的：寫在 route 檔會把匯出的 GET／POST 變成可被偽造的 server action 呼叫（#177）
test("src/app/api 底下的 route 不得出現 'use server'", () => {
  const bad = routes.filter((r) => /^\s*['"]use server['"]/m.test(r.src)).map((r) => r.rel)
  assert.deepEqual(bad, [])
})

// 會寫入聯盟資料的 route：不能只確認「id 是本人」，還要確認是這個聯盟的成員（#65／#173）。
// 這裡只檢查檔案裡有呼叫 requireSelfInLeague／requireLeagueMember／requireLeagueRole，或 withApi 宣告 access: 'leagueMember'／'leagueAdmin'；
// 逐個方法的檢查見 #179（名單領域逐方法的存取等級見下一個測試）。
const LEAGUE_WRITE_ROUTES = [
  'league/[leagueId]/ownership/route.js',
  'league/[leagueId]/transaction/add-drop/route.js',
  'league/[leagueId]/roster/move/route.js',
  'league/[leagueId]/draft/queue/route.js',
  'waiver_claims/route.js',
  'watched/route.js',
  'trade/respond/route.js',
  'trade/veto/route.js',
  'trade/pending/route.js',
]
test('聯盟寫入類 route 都有檢查聯盟成員', () => {
  const byRel = new Map(routes.map((r) => [r.rel, r]))
  // 已遷移到領域的 route（交易）：成員檢查在領域的 service（用 assertLeagueMember 丟 ApiError），route 檔本身只剩身分確認
  const domainSrc = { trade: fs.readFileSync(new URL('../src/lib/server/domains/trade/service.js', import.meta.url), 'utf8') }
  const missing = LEAGUE_WRITE_ROUTES.filter((k) => {
    const src = byRel.get(k)?.src || ''
    if (/requireSelfInLeague|requireLeagueMember|requireLeagueRole|\baccess:\s*'league(?:Member|Admin)'/.test(src)) return false
    return !(k.startsWith('trade/') && /import .*domains\/trade/.test(src) && /assertLeagueMember\(/.test(domainSrc.trade))
  })
  assert.deepEqual(missing, [])
})

// 名單領域（#315）：每支 route 的每個方法都在 withApi 宣告存取等級，不在 route 裡自己呼叫 requireSelf／requireSelfInLeague。
// 「請求裡的 manager_id 必須是本人」改用 assertSelf（在宣告的存取檢查之後）。
// 例外寫在值裡：ownership GET 公開聯盟的訪客也能讀（#69），用 requireLeagueReadable；
// waiver_claims/manage 的 DELETE／PUT 不帶聯盟編號，只要求登入（資料庫函式只動登入者自己的申請）。
const ROSTER_ACCESS = {
  'league/[leagueId]/acquisitions/route.js#GET': 'leagueMember',
  'league/[leagueId]/acquisitions/bulk/route.js#POST': 'leagueMember',
  'league/[leagueId]/ownership/route.js#GET': 'requireLeagueReadable',
  'league/[leagueId]/ownership/route.js#POST': 'leagueMember',
  'league/[leagueId]/ownership/route.js#DELETE': 'leagueMember',
  'league/[leagueId]/roster/route.js#GET': 'leagueMember',
  'league/[leagueId]/roster/move/route.js#POST': 'leagueMember',
  'league/[leagueId]/transaction/add-drop/route.js#POST': 'leagueMember',
  'league/[leagueId]/transactions/route.js#GET': 'leagueMember',
  'league/[leagueId]/weekly-ip/route.js#GET': 'leagueMember',
  'waiver_claims/route.js#POST': 'leagueMember',
  'waiver_claims/manage/route.js#GET': 'leagueMember',
  'waiver_claims/manage/route.js#PUT': 'session',
  'waiver_claims/manage/route.js#DELETE': 'session',
  'watched/route.js#GET': 'leagueMember',
  'watched/route.js#POST': 'leagueMember',
  'watched/route.js#DELETE': 'leagueMember',
}
test('名單領域的 route：每個方法宣告的存取等級和清單一致', () => {
  const actual = {}
  for (const r of routes.filter((r) => /domains\/roster['"]/.test(r.src))) {
    assert.doesNotMatch(r.src, /\brequireSelf(?:InLeague)?\(/, `${r.rel} 不應該在 route 裡呼叫 requireSelf／requireSelfInLeague（改宣告 access ＋ assertSelf）`)
    for (const h of handlersOf(r.src)) {
      const declared = /\baccess:\s*'(\w+)'/.exec(h.text)?.[1]
      actual[`${r.rel}#${h.method}`] = declared || (/requireLeagueReadable\(/.test(h.text) ? 'requireLeagueReadable' : '（未宣告）')
    }
  }
  assert.deepEqual(actual, ROSTER_ACCESS)
})
