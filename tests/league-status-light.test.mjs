import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { installFakeDb, requestScope, quiet } from './fake-postgrest.mjs'

// 總攬頁在選秀前輪詢聯盟狀態（#502）用的輕量端點：伺服器只查 league_statuses 一列；
// 前端只打 /status，讀到的新狀態順便寫回總覽快取（站內換頁再回來不會讀到舊狀態）。
const db = installFakeDb()
after(() => db.restore())
const { getLeagueStatusOnly } = await import('../src/lib/server/domains/leagueRead/index.js')
const { fetchLeagueStatusOnly, getLeagueOverview, clearLeagueOverviewCache, setCachedOverviewStatus } = await import('../src/lib/client/api/leagueRead.js')

const L = '00000000-0000-4000-8000-0000000000aa'

test('getLeagueStatusOnly：只查 league_statuses 一張表，回 { success, status }', async () => {
  db.calls.length = 0
  db.tables = { league_statuses: [{ league_id: L, status: 'drafting now' }], league_settings: [{ league_id: L }], league_members: [] }
  const out = await quiet(() => requestScope(() => getLeagueStatusOnly(L)))
  assert.deepEqual(out, { success: true, status: 'drafting now' })
  assert.deepEqual([...new Set(db.calls.map((c) => c.table))], ['league_statuses'])
})

test('getLeagueStatusOnly：查無狀態列回 unknown；資料庫失敗丟 500', async () => {
  db.tables = { league_statuses: [] }
  const out = await quiet(() => requestScope(() => getLeagueStatusOnly(L)))
  assert.equal(out.status, 'unknown')
  db.tables = { league_statuses: 'ERROR' }
  await assert.rejects(quiet(() => requestScope(() => getLeagueStatusOnly(L))), (e) => e.status === 500)
})

test('route：與 /api/league/[id] 相同的讀取權限（requireLeagueReadable）、no-store、只呼叫 getLeagueStatusOnly', () => {
  const src = readFileSync(new URL('../src/app/api/league/[leagueId]/status/route.js', import.meta.url), 'utf8')
  assert.match(src, /requireLeagueReadable\(leagueId,\s*\{\s*allowInvited:\s*true\s*\}\)/)
  assert.match(src, /'Cache-Control':\s*'no-store'/)
  assert.match(src, /getLeagueStatusOnly\(leagueId\)/)
  assert.doesNotMatch(src, /getLeagueOverview|overview-bootstrap/)
})

function mockFetch(handler) {
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init })
    const r = handler(String(url), init)
    return { ok: r.status < 400, status: r.status, json: async () => r.body }
  }
  return calls
}

test('fetchLeagueStatusOnly：打 /status（no-store）、回狀態字串，沒有總覽快取時不報錯', async () => {
  clearLeagueOverviewCache(L)
  const calls = mockFetch(() => ({ status: 200, body: { success: true, status: 'pre-draft' } }))
  assert.equal(await fetchLeagueStatusOnly(L), 'pre-draft')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, `/api/league/${L}/status`)
  assert.equal(calls[0].init.cache, 'no-store')
  await assert.rejects(fetchLeagueStatusOnly(''), /缺少 leagueId/)
})

test('fetchLeagueStatusOnly：讀到新狀態會同步寫回總覽快取，之後 getLeagueOverview（不強制重讀）拿到新狀態；其他欄位不變', async () => {
  clearLeagueOverviewCache(L)
  let status = 'pre-draft'
  const calls = mockFetch((url) => url.endsWith('/overview-bootstrap')
    ? { status: 200, body: { success: true, status, league: { league_name: 'ZZ' }, members: [1, 2] } }
    : { status: 200, body: { success: true, status } })
  const first = await getLeagueOverview(L)
  assert.equal(first.status, 'pre-draft')
  status = 'drafting now'
  assert.equal(await fetchLeagueStatusOnly(L), 'drafting now')
  const cached = await getLeagueOverview(L) // 走快取，不會再打 overview-bootstrap
  assert.equal(cached.status, 'drafting now')
  assert.deepEqual(cached.members, [1, 2])
  assert.equal(cached.league.league_name, 'ZZ')
  assert.equal(calls.filter((c) => c.url.endsWith('/overview-bootstrap')).length, 1)
  clearLeagueOverviewCache(L)
})

test('setCachedOverviewStatus：沒有快取或狀態相同都不動', async () => {
  clearLeagueOverviewCache(L)
  setCachedOverviewStatus(L, 'drafting now') // 沒有快取：不丟錯
  mockFetch(() => ({ status: 200, body: { success: true, status: 'pre-draft', members: [] } }))
  const a = await getLeagueOverview(L)
  setCachedOverviewStatus(L, 'pre-draft')
  assert.equal(await getLeagueOverview(L), a) // 狀態相同：同一個物件
  clearLeagueOverviewCache(L)
})

test('fetchLeagueStatusOnly：無權限（403）原樣丟出 status，輪詢器靠它永久停止', async () => {
  mockFetch(() => ({ status: 403, body: { success: false, error: '無權限' } }))
  await assert.rejects(fetchLeagueStatusOnly(L), (e) => e.status === 403)
})

// 總攬頁的接線（沒有 DOM 可測，用原始碼固定行為；真實瀏覽器行為見 PR 描述的 Playwright 驗證）
const pageSrc = readFileSync(new URL('../src/app/league/[leagueId]/page.js', import.meta.url), 'utf8')
const panelSrc = readFileSync(new URL('../src/components/overview/DraftPanel.js', import.meta.url), 'utf8')
const tickSrc = readFileSync(new URL('../src/hooks/useDraftPhaseTick.js', import.meta.url), 'utf8')

test('總攬頁：輪詢只更新狀態——onStatus 直接是 setLeagueStatus，不重載整頁、不導頁、不重讀整個總覽（#502）', () => {
  const start = pageSrc.indexOf('useDraftStatusPolling({')
  assert.ok(start > 0, '找不到 useDraftStatusPolling 呼叫')
  const block = pageSrc.slice(start, pageSrc.indexOf('});', start) + 3)
  assert.match(block, /onStatus:\s*setLeagueStatus,/)
  assert.match(block, /fetchStatus:\s*\(\)\s*=>\s*fetchLeagueStatusOnly\(leagueId\)/)
  assert.doesNotMatch(block, /setLoading|setBootstrapReady|setReloadTick|router|push\(|replace\(|reload|forceRefresh|getLeagueOverview|location/)
})

test('總攬頁與面板：狀態變成 drafting now 時不自動導向選秀室，只顯示按鈕（維護者 2026-12-29 決定）', () => {
  assert.equal([...pageSrc.matchAll(/router\.push\(`\/league\/\$\{leagueId\}\/draft`\)/g)].length, 1) // 只有按鈕的 onEnterDraft 會導向
  assert.match(pageSrc, /onEnterDraft=\{\(\) => router\.push\(`\/league\/\$\{leagueId\}\/draft`\)\}/)
  assert.doesNotMatch(panelSrc, /useEffect|router|location|push\(/)
})

test('面板文案：準備中、系統正在開始、不再有舊的「等待系統開始」', () => {
  assert.match(panelSrc, /選秀室準備中，請稍後/)
  assert.match(panelSrc, /選秀時間已到，系統正在開始選秀…/)
  assert.match(panelSrc, /頁面會自動更新/)
  assert.doesNotMatch(panelSrc, /等待系統開始/)
  assert.match(panelSrc, /draftPanelPhase\(\{ now: Date\.now\(\), draftTime, status: leagueStatus \}\)/)
})

test('面板：輪詢放棄後（stalled）改顯示「選秀似乎沒有正常開始」，不能再說「頁面會自動更新」（#508）', () => {
  assert.match(panelSrc, /phase === 'stalled'/)
  assert.match(panelSrc, /data-testid="draft-phase-stalled"/)
  assert.match(panelSrc, /選秀似乎沒有正常開始/)
  assert.match(panelSrc, /請聯絡聯盟管理員，或重新整理頁面/)
  const from = panelSrc.indexOf("phase === 'stalled'")
  const to = panelSrc.indexOf("(phase === 'countdown'")
  assert.ok(from > 0 && to > from, '找不到 stalled 區塊')
  assert.doesNotMatch(panelSrc.slice(from, to), /自動更新|正在開始選秀/, 'stalled 區塊不能說會自動更新')
  // 「頁面會自動更新」只屬於 starting 區塊
  const startFrom = panelSrc.indexOf("phase === 'starting'")
  assert.ok(startFrom > 0 && startFrom < from)
  assert.match(panelSrc.slice(startFrom, from), /頁面會自動更新/)
})

test('面板：階段邊界到點時重繪（歸零後倒數不再更新，沒有這個計時器會永遠停在「系統正在開始選秀」），而且只重繪、不讀 API、不導頁（#508）', () => {
  assert.match(panelSrc, /useDraftPhaseTick\(\{ draftTime, status: leagueStatus \}\)/)
  assert.match(tickSrc, /msUntilPanelChange\(\{ now: Date\.now\(\), draftTime, status \}\)/)
  assert.match(tickSrc, /setTimeout\(\(\) => setTick\(/)
  assert.match(tickSrc, /clearTimeout\(timer\)/)
  assert.doesNotMatch(tickSrc, /router|location|push\(|replace\(|fetch|apiFetch|getLeague/)
})
