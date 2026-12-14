// 每支 API route 都必須有權限檢查，或列在下面的白名單（附理由）。
// 目的：擋下「新增 route 時忘了加權限」——C03～C05 的問題就是這樣進來的。
// 新增公開 route 時，請在 PUBLIC_ROUTES 加一行並寫清楚理由；補上權限檢查後，記得把它從白名單拿掉（測試會提醒）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve('src/app/api')

// 這些寫法算「有權限檢查」：require*()（auth.js、cronAuth 等）、getSessionUserId、
// 整個轉接到別的 route（export { POST } from ...，權限由那邊把關）
const AUTH_CALL = /\brequire\w+\(|\bgetSessionUserId\b|\bsecretMatches\(|^export\s*\{[^}]*\}\s*from\s*['"]@\/app\/api\//m

const PUBLIC_ROUTES = {
  // 登入前／帳號流程：本來就不能要求登入
  'login/route.js': '登入本身',
  'login/unlock/route.js': '用解鎖信 token 解鎖',
  'logout/route.js': '登出',
  'register/route.js': '註冊',
  'forgot-password/route.js': '忘記密碼（回應一律相同，防帳號探測）',
  'reset-password/route.js': '用信裡的 token 重設',
  'resend-verification/route.js': '重寄驗證信（回應一律相同）',
  'verify-email/route.js': '用信裡的 token 驗證',
  // 公開的聯盟與賽程資料
  'health/route.js': '健康檢查（只回「資料庫通不通」與耗時，不含任何資料；監控服務要能不登入呼叫）',
  'announcements/route.js': '公告（維護模式下也要能讀）',
  'public-leagues/route.js': '公開聯盟列表',
  'cpbl-schedule/route.js': '中職公開賽程',
  'schedule/route.js': '中職公開賽程',
  'schedule-dates/route.js': '賽程日期（公開）',
  'starting-status/route.js': '先發名單（公開的比賽資訊）',
  'playerStats/route.js': '球員數據（公開）',
  'playerStats/batting-summary/route.js': '球員數據（公開）',
  'playerStats/pitching-summary/route.js': '球員數據（公開）',
  'playerStats/daily-batting/route.js': '球員數據（公開）',
  'playerStats/daily-pitching/route.js': '球員數據（公開）',
  'playerStats/game-day-status/route.js': '比賽日狀態（公開）',
  'playerStats/player/[playerId]/route.js': '球員數據（公開）',
  'playerStats/recent-games/route.js': '球員近期比賽（公開）',
  // 委派給有 requireCronSecret 的 handler.js
  'cron/cpbl-probe/route.js': '委派 handler.js（requireCronSecret）',
  'cron/cpbl-probe-hkg/route.js': '委派 handler.js（requireCronSecret）',
  'cron/cpbl-probe-hnd/route.js': '委派 handler.js（requireCronSecret）',
  'cron/cpbl-probe-sin/route.js': '委派 handler.js（requireCronSecret）',
  // 已知缺口：聯盟內資料的 GET 沒有「可讀」檢查，等 #69／#70 (C04/C05) 處理後從這裡移除
  'draft-timeline/route.js': '待處理：C04（#69）',
  'league-settings/start-dates/route.js': '待處理：C04（#69）',
  'league/[leagueId]/draft/roster/route.js': '待處理：C04（#69）',
  'league/[leagueId]/player-detail/route.js': '待處理：C04（#69）',
  'league/[leagueId]/playoff-matchups/route.js': '待處理：C04（#69）',
  'league/[leagueId]/rankings/route.js': '待處理：C04（#69）',
}

function routeFiles(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) routeFiles(p, out)
    else if (e.name === 'route.js') out.push(p)
  }
  return out
}

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/')
const routes = routeFiles(ROOT).map((p) => ({ rel: rel(p), src: fs.readFileSync(p, 'utf8') }))
const hasAuth = (src) => AUTH_CALL.test(src)

test('每支 API route 都有權限檢查，或列在公開白名單', () => {
  const missing = routes.filter((r) => !hasAuth(r.src) && !(r.rel in PUBLIC_ROUTES)).map((r) => r.rel)
  assert.deepEqual(missing, [], `這些 route 沒有權限檢查也不在白名單：\n${missing.join('\n')}\n→ 加上 requireSelf／requireLeagueMember／requireSiteAdmin 等，或在 tests/route-auth.test.mjs 的 PUBLIC_ROUTES 加上並寫明理由`)
})

test('白名單沒有過期項目（檔案還在、而且確實沒有權限呼叫）', () => {
  const byRel = new Map(routes.map((r) => [r.rel, r]))
  const stale = []
  for (const k of Object.keys(PUBLIC_ROUTES)) {
    const r = byRel.get(k)
    if (!r) stale.push(`${k}（檔案已不存在）`)
    else if (hasAuth(r.src)) stale.push(`${k}（已經有權限檢查，請從白名單拿掉）`)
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
// 這裡只檢查檔案裡有呼叫 requireSelfInLeague／requireLeagueMember／requireLeagueRole；逐個方法的檢查見 #179。
const LEAGUE_WRITE_ROUTES = [
  'league/[leagueId]/ownership/route.js',
  'league/[leagueId]/transaction/add-drop/route.js',
  'league/[leagueId]/draft/queue/route.js',
  'waiver_claims/route.js',
  'watched/route.js',
  'trade/respond/route.js',
  'trade/veto/route.js',
  'trade/pending/route.js',
]
test('聯盟寫入類 route 都有檢查聯盟成員', () => {
  const byRel = new Map(routes.map((r) => [r.rel, r]))
  const missing = LEAGUE_WRITE_ROUTES.filter((k) => !/requireSelfInLeague|requireLeagueMember|requireLeagueRole/.test(byRel.get(k)?.src || ''))
  assert.deepEqual(missing, [])
})
