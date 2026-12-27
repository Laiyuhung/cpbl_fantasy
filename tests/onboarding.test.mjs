import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb, requestScope, quiet } from './fake-postgrest.mjs'

// 首頁第一次登入新手引導（#418 第 3 期）：要不要顯示的決策（純函式）、首頁 bootstrap 帶出的狀態、記錄「看過了」的 API。
const db = installFakeDb()
after(() => db.restore())
const { onboardingPlan, ONBOARDING_STEPS, guideHref } = await import('../src/lib/shared/onboarding.js')
const { getHomeBootstrap, markOnboardingSeen } = await import('../src/lib/server/domains/leagueRead/index.js')
const { _auth } = await import('../src/lib/server/handler.js')
const { POST } = await import('../src/app/api/user/onboarding/route.js')

const U = '00000000-0000-4000-8000-0000000000bb'

test('onboardingPlan：只有登入且「確定沒看過」才顯示；訪客、看過、不知道都不顯示', () => {
  assert.equal(onboardingPlan({ isGuest: false, onboardingSeen: false }).show, true)
  assert.equal(onboardingPlan({ isGuest: true, onboardingSeen: false }).show, false, '訪客不顯示')
  assert.equal(onboardingPlan({ isGuest: false, onboardingSeen: true }).show, false, '看過了')
  assert.equal(onboardingPlan({ isGuest: false, onboardingSeen: null }).show, false, '欄位還沒建／查不到：寧可不顯示')
  assert.equal(onboardingPlan({ isGuest: false }).show, false, '沒帶狀態')
  assert.equal(onboardingPlan().show, false)
})

test('onboardingPlan：已經在聯盟裡的人略過「建立或加入聯盟」', () => {
  const fresh = onboardingPlan({ onboardingSeen: false, leagueCount: 0 })
  assert.equal(fresh.joined, false)
  assert.deepEqual(fresh.steps.map((s) => s.key), ['league', 'draft', 'roster', 'matchup'])
  const joined = onboardingPlan({ onboardingSeen: false, leagueCount: 2 })
  assert.equal(joined.joined, true)
  assert.deepEqual(joined.steps.map((s) => s.key), ['draft', 'roster', 'matchup'])
  assert.equal(ONBOARDING_STEPS.length, 4, '原始步驟清單沒被改動')
})

test('guideHref：有章節連到章節，沒有就連到教學首頁', () => {
  assert.equal(guideHref(null), '/guide')
  assert.equal(guideHref('create-league'), '/guide/create-league')
})

function setupHome(managerRow, { failOnboarding = false } = {}) {
  db.calls.length = 0
  db.tables = {
    managers: [{ manager_id: U, name: '甲', email_verified: true, ...managerRow }],
    announcements: [],
    cpbl_schedule: [],
    system_settings: [],
    league_members: [],
    league_invites: [],
    leagues: [],
  }
  if (failOnboarding) {
    // 模擬欄位還沒建：只有選到 onboarding_seen_at 的查詢回 400
    const real = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      if (String(input).includes('select=onboarding_seen_at')) {
        return new Response(JSON.stringify({ code: '42703', message: 'column managers.onboarding_seen_at does not exist' }), { status: 400, headers: { 'content-type': 'application/json' } })
      }
      return real(input, init)
    }
    return () => { globalThis.fetch = real }
  }
  return () => {}
}
const runHome = () => quiet(() => requestScope(() => getHomeBootstrap(U)))

test('getHomeBootstrap：新帳號（onboarding_seen_at 為空）→ user.onboarding_seen = false', async () => {
  const restore = setupHome({ onboarding_seen_at: null })
  try {
    const out = await runHome()
    assert.equal(out.user.onboarding_seen, false)
    assert.equal(out.user.name, '甲', '原本的欄位不受影響')
  } finally { restore() }
})

test('getHomeBootstrap：看過的帳號 → true', async () => {
  const restore = setupHome({ onboarding_seen_at: '2026-12-27T00:00:00Z' })
  try { assert.equal((await runHome()).user.onboarding_seen, true) } finally { restore() }
})

test('getHomeBootstrap：欄位還沒建（查詢失敗）→ null，首頁照常載入', async () => {
  const restore = setupHome({}, { failOnboarding: true })
  try {
    const out = await runHome()
    assert.equal(out.user.onboarding_seen, null)
    assert.equal(out.user.name, '甲', '首頁其他資料不受影響')
    assert.equal(out.isGuest, false)
  } finally { restore() }
})

test('getHomeBootstrap：訪客沒有 user，也不查 onboarding', async () => {
  setupHome({})
  const out = await quiet(() => requestScope(() => getHomeBootstrap(null)))
  assert.equal(out.user, null)
  assert.equal(db.calls.some((c) => c.params.some(([, v]) => String(v).includes('onboarding_seen_at'))), false)
})

test('markOnboardingSeen：只寫自己的列，而且只在還是 NULL 時才寫（冪等，不改第一次的時間）', async () => {
  db.calls.length = 0
  db.tables = { managers: [] }
  const out = await quiet(() => requestScope(() => markOnboardingSeen(U)))
  assert.deepEqual(out, { ok: true })
  const patch = db.calls.find((c) => c.table === 'managers' && c.method === 'PATCH')
  assert.ok(patch, '有送出更新')
  const params = Object.fromEntries(patch.params)
  assert.equal(params.manager_id, `eq.${U}`)
  assert.equal(params.onboarding_seen_at, 'is.null', '已經有時間的不再覆蓋')
  assert.ok(!Number.isNaN(Date.parse(patch.body.onboarding_seen_at)), '寫入的是時間')
  assert.deepEqual(Object.keys(patch.body), ['onboarding_seen_at'], '只改這一欄')
})

test('POST /api/user/onboarding：沒登入 401、不碰資料庫；登入後用 session 的身分寫入（不收 user_id）', async () => {
  const realGet = _auth.getSessionUserId
  try {
    db.calls.length = 0
    _auth.getSessionUserId = async () => null
    const denied = await quiet(() => POST(new Request('http://x.test/api/user/onboarding', { method: 'POST', body: '{}' }), { params: Promise.resolve({}) }))
    assert.equal(denied.status, 401)
    assert.equal(db.calls.length, 0)

    _auth.getSessionUserId = async () => U
    const other = '00000000-0000-4000-8000-0000000000cc'
    const res = await quiet(() => requestScope(() => POST(new Request('http://x.test/api/user/onboarding', { method: 'POST', body: JSON.stringify({ user_id: other, manager_id: other }) }), { params: Promise.resolve({}) })))
    assert.equal(res.status, 200)
    const patch = db.calls.find((c) => c.table === 'managers' && c.method === 'PATCH')
    assert.equal(Object.fromEntries(patch.params).manager_id, `eq.${U}`, '就算請求自稱別人，也只改登入者自己的')
  } finally { _auth.getSessionUserId = realGet }
})

test('migration 20270164：只加欄位、不回填（現有帳號和新帳號一樣是 NULL，都會看到一次引導）；可重複執行；登記 schema_migrations', async () => {
  const { readFileSync } = await import('node:fs')
  const sql = readFileSync(new URL('../supabase/migrations/20270164_onboarding_seen.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n').replace(/--[^\n]*/g, '')
  assert.match(sql, /alter table public\.managers add column if not exists onboarding_seen_at timestamptz/, '可重複執行：add column if not exists')
  assert.doesNotMatch(sql, /\bupdate\s+public\.managers/i, '不回填：現有帳號保持 NULL')
  assert.doesNotMatch(sql, /\b(delete|truncate)\b/i, '不動任何資料')
  assert.match(sql, /insert into public\.schema_migrations \(version\) values \('20270164_onboarding_seen'\) on conflict do nothing/)
  const rollback = readFileSync(new URL('../supabase/rollbacks/rollback_onboarding_seen.sql', import.meta.url), 'utf8')
  assert.match(rollback, /drop column if exists onboarding_seen_at/)
  assert.match(rollback, /delete from public\.schema_migrations where version = '20270164_onboarding_seen'/)
})

test('首頁有接上引導：用 onboardingPlan 決定顯示、按鈕與教學連結都會記錄看過', async () => {
  const { readFileSync } = await import('node:fs')
  const home = readFileSync(new URL('../src/app/home/page.js', import.meta.url), 'utf8')
  assert.match(home, /onboardingPlan\(\{ isGuest, onboardingSeen, leagueCount: leagues\.length \}\)/)
  assert.match(home, /!loading && onboarding\.show && !onboardingDismissed/)
  assert.match(home, /onSeen=\{handleOnboardingSeen\}/)
  const modal = readFileSync(new URL('../src/components/OnboardingModal.js', import.meta.url), 'utf8')
  assert.equal((modal.match(/onClick=\{onSeen\}/g) || []).length >= 3, true, '「開始使用」、整份教學連結、章節教學連結都記錄看過')
  assert.match(modal, /onClose=\{onDismiss\}/, '右上角 X／Esc／點背景只是這次先關掉')
})

test('每個引導步驟都有教學連結，章節都存在；第一步同時連到加入與建立聯盟', async () => {
  const { getGuideChapter } = await import('../src/lib/shared/guideContent.js')
  for (const step of ONBOARDING_STEPS) {
    assert.ok(step.guides.length >= 1, `${step.key} 沒有教學連結`)
    for (const g of step.guides) {
      assert.ok(getGuideChapter(g.slug), `${step.key}：沒有章節 ${g.slug}`)
      assert.ok(g.label && g.label.length >= 3, `${step.key}：連結要有文字`)
    }
  }
  assert.deepEqual(ONBOARDING_STEPS[0].guides.map((g) => g.slug), ['join-league', 'create-league'])
  assert.deepEqual(ONBOARDING_STEPS.slice(1).map((s) => s.guides.map((g) => g.slug)), [['draft'], ['roster'], ['matchups']])
})

test('引導視窗：每個教學連結都是「點了就記錄看過」（onSeen）', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../src/components/OnboardingModal.js', import.meta.url), 'utf8')
  assert.match(src, /step\.guides\.map\(\(g\) =>/)
  assert.match(src, /href=\{guideHref\(g\.slug\)\} onClick=\{onSeen\}/)
})
