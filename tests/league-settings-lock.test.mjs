import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { installFakeDb, requestScope, sessionCookies, quiet } from './fake-postgrest.mjs'

// #459：選秀後鎖定的欄位，伺服器也要逐欄擋（以前只有編輯頁的畫面在鎖）。
// 規則在 src/lib/shared/leagueSettingsLock.js；這裡測純函式（各階段 × 各欄位、值沒變、型別差異）與 PUT /api/league-settings 的整合。
const db = installFakeDb()
after(() => db.restore())
const lock = await import('../src/lib/shared/leagueSettingsLock.js')
const schema = await import('../src/lib/shared/leagueSettingsSchema.js')
const { PUT } = await import('../src/app/api/league-settings/route.js')
const { POST_DRAFT_LOCKED_FIELDS, settingLockReason, lockedSettingViolations, lockedViolationMessage, hasDraftOrderFromPicks, sameValue } = lock
const { formToRow, rowToForm, defaultSettings } = schema

const L = '00000000-0000-4000-8000-0000000000aa'
const U = '00000000-0000-4000-8000-0000000000bb'

// 一個合法的聯盟設定（資料庫格式）與對應的表單
function baseSettings() {
  const f = defaultSettings({ startScoring: '2027.3.27', playoffsStart: '2027.8.28', leagueName: '測試聯盟' })
  f.general['Live Draft Time'] = '2027-03-10T20:00'
  f.scoring['Batter Stat Categories'] = ['Runs (R)', 'Home Runs (HR)', 'Runs Batted In (RBI)']
  f.scoring['Pitcher Stat Categories'] = ['Wins (W)', 'Strikeouts (K)']
  return f
}
const baseRow = () => formToRow(baseSettings())
const clone = (x) => JSON.parse(JSON.stringify(x))
const formOf = (row = baseRow()) => rowToForm(row, defaultSettings(), { keepDates: true })

// 每個鎖定欄位怎麼「改一下」
const CHANGES = {
  'Draft Type': (f) => { f.general['Draft Type'] = 'Snake Draft' },
  'Draft Order Type': (f) => { f.general['Draft Order Type'] = 'linear' },
  'Start Scoring On': (f) => { f.scoring['Start Scoring On'] = '2027.4.3' },
  'Live Draft Pick Time': (f) => { f.general['Live Draft Pick Time'] = '2 Minutes' },
  'Live Draft Time': (f) => { f.general['Live Draft Time'] = '2027-03-11T20:00' },
  'Max Teams': (f) => { f.general['Max Teams'] = '8' },
  'Scoring Type': (f) => { f.general['Scoring Type'] = 'Head-to-Head One Win' },
  'Post Draft Waiver Time': (f) => { f.waivers['Post Draft Waiver Time'] = '3 days' },
  'Roster Positions': (f) => { f.roster['Roster Positions'] = { ...f.roster['Roster Positions'], C: 2 } },
  'Foreigner On Team Limit': (f) => { f.roster['Foreigner On Team Limit'] = 'No limit' },
  'Foreigner Active Limit': (f) => { f.roster['Foreigner Active Limit'] = '1' },
  'Batter Stat Categories': (f) => { f.scoring['Batter Stat Categories'] = [...f.scoring['Batter Stat Categories'], 'Stolen Bases (SB)'] },
  'Pitcher Stat Categories': (f) => { f.scoring['Pitcher Stat Categories'] = ['Wins (W)'] },
  'Make League Publicly Viewable': (f) => { f.league['Make League Publicly Viewable'] = 'Yes' },
  'Public Join Approval': (f) => { f.league['Public Join Approval'] = 'Yes' },
  'Invite Permissions': (f) => { f.league['Invite Permissions'] = 'Managers can invite' },
}

// 不在鎖定清單裡、任何階段（賽季中以外）都可以改的欄位
const FREE_CHANGES = [
  (f) => { f.general['League Name'] = '改名了' },
  (f) => { f.acquisitions['Max Acquisitions per Week'] = '3' },
  (f) => { f.waivers['Waiver Players Time'] = '3 days' },
  (f) => { f.trading['Trade Review'] = 'Commissioner reviews' },
  (f) => { f.trading['Trade Reject Time'] = '3 days' },
  (f) => { f.roster['Min Innings pitched per team per week'] = '30' },
  (f) => { f.playoffs['Playoff Reseeding'] = 'No' },
]

// 改「選秀方式」成非網路選秀時，選秀時間與每次時限也會一起被清成空值（formToRow 的既有行為），所以它們也算被改動
const ALSO_CHANGED = { 'Draft Type': ['Live Draft Pick Time', 'Live Draft Time'] }
const expectedKeys = (key) => [key, ...(ALSO_CHANGED[key] || [])].sort()

const violate = (status, change, { hasDraftOrder = false, row = baseRow() } = {}) => {
  const f = formOf(row)
  change(f)
  return lockedSettingViolations({ status, hasDraftOrder, oldRow: row, newSettings: f })
}

test('鎖定清單：16 個欄位，key 都對得到資料庫欄位', () => {
  assert.equal(POST_DRAFT_LOCKED_FIELDS.length, 16)
  const labels = new Set(schema.LEAGUE_SETTINGS_FIELDS.map((x) => x.label))
  for (const f of POST_DRAFT_LOCKED_FIELDS) assert.ok(labels.has(f.key), `${f.key} 要是設定欄位`)
  assert.deepEqual(Object.keys(CHANGES).sort(), POST_DRAFT_LOCKED_FIELDS.map((f) => f.key).sort(), '測試要涵蓋每一個鎖定欄位')
})

test('選秀後・開季前、選秀進行中：改任何一個鎖定欄位都會被擋，而且只回報那一個欄位', () => {
  for (const status of ['post-draft & pre-season', 'drafting now']) {
    for (const [key, change] of Object.entries(CHANGES)) {
      const v = violate(status, change)
      assert.deepEqual(v.map((x) => x.key).sort(), expectedKeys(key), `${status}：改 ${key}`)
      assert.ok(v.every((x) => x.reason === 'post-draft'))
    }
  }
})

test('選秀後：沒鎖的欄位（名稱、Waiver 期間、交易設定、每週 Add、最低局數、季後賽細節）仍可修改', () => {
  for (const status of ['post-draft & pre-season', 'drafting now', 'pre-draft']) {
    for (const change of FREE_CHANGES) assert.deepEqual(violate(status, change), [], status)
  }
})

test('選秀前（沒有選秀順序）：什麼都可以改', () => {
  for (const change of Object.values(CHANGES)) assert.deepEqual(violate('pre-draft', change), [])
})

test('選秀順序已產生：只鎖「選秀方式」「選秀時間」「每次選秀時限」與「選秀順位方式」（選秀方式 #503 P2 加入）', () => {
  for (const [key, change] of Object.entries(CHANGES)) {
    const v = violate('pre-draft', change, { hasDraftOrder: true })
    const expected = expectedKeys(key).filter((k) => k === 'Live Draft Time' || k === 'Live Draft Pick Time' || k === 'Draft Order Type' || k === 'Draft Type')
    assert.deepEqual(v.map((x) => x.key).sort(), expected, key)
    assert.ok(v.every((x) => x.reason === 'draft-order'))
  }
})

test('值沒有改動就不算違規：整份設定原樣送回（含型別、順序、空值的差異）', () => {
  const row = baseRow()
  // 原樣送回
  assert.deepEqual(lockedSettingViolations({ status: 'post-draft & pre-season', oldRow: row, newSettings: formOf(row) }), [])
  // 型別差異：Max Teams '6' vs 6、外籍上限字串 vs 整數
  const f = formOf(row)
  f.general['Max Teams'] = String(row.max_teams); f.roster['Foreigner On Team Limit'] = String(row.foreigner_on_team_limit)
  assert.deepEqual(lockedSettingViolations({ status: 'post-draft & pre-season', oldRow: row, newSettings: f }), [])
  // 項目換順序、守位物件換鍵的順序
  const g = formOf(row)
  g.scoring['Batter Stat Categories'] = [...g.scoring['Batter Stat Categories']].reverse()
  g.roster['Roster Positions'] = Object.fromEntries(Object.entries(g.roster['Roster Positions']).reverse())
  assert.deepEqual(lockedSettingViolations({ status: 'post-draft & pre-season', oldRow: row, newSettings: g }), [])
})

test('舊資料：空值、舊的 NA 格鍵 Minor、帶秒數的選秀時間，編輯頁原樣送回也不會被誤判', () => {
  const row = baseRow()
  const legacy = { ...row, public_join_requires_approval: null, make_league_publicly_viewable: null, invite_permissions: null, foreigner_active_limit: null }
  legacy.roster_positions = { ...row.roster_positions, Minor: 1 }
  delete legacy.roster_positions.NA
  legacy.live_draft_time = '2027-03-10T12:00:30+00:00'
  const f = formOf(legacy) // 編輯頁載入時的轉換
  assert.deepEqual(lockedSettingViolations({ status: 'post-draft & pre-season', hasDraftOrder: true, oldRow: legacy, newSettings: f }), [])
})

test('賽季中的狀態：所有欄位（除了名稱）都回報為鎖定；名稱不鎖；未知狀態不額外鎖', () => {
  for (const status of ['in season', 'playoffs', 'post-season', 'finished', 'in-season']) {
    assert.equal(settingLockReason({ status, key: 'Max Teams' }), 'season')
    assert.equal(settingLockReason({ status, key: 'Trade Review' }), 'season')
    assert.equal(settingLockReason({ status, key: 'League Name' }), null)
  }
  assert.equal(settingLockReason({ status: 'draft reset', key: 'Max Teams' }), null)
  assert.equal(settingLockReason({ status: undefined, key: 'Max Teams' }), null)
  assert.equal(settingLockReason({ status: 'pre-draft', hasDraftOrder: true, key: 'Live Draft Time' }), 'draft-order')
})

test('中文訊息列出被改的欄位；選秀順序的欄位另外說明', () => {
  const v = violate('post-draft & pre-season', (f) => { CHANGES['Max Teams'](f); CHANGES['Live Draft Time'](f) })
  assert.match(lockedViolationMessage(v), /選秀後這些設定已鎖定，不能修改：選秀時間、隊伍數/)
  const w = violate('pre-draft', CHANGES['Live Draft Pick Time'], { hasDraftOrder: true })
  assert.match(lockedViolationMessage(w), /選秀順序已產生，這些設定不能修改：每次選秀時限/)
})

test('hasDraftOrderFromPicks：籤表有任何一筆就算已產生（剛產生、player_id 全是空的也算；#469）', () => {
  assert.equal(hasDraftOrderFromPicks([]), false)
  assert.equal(hasDraftOrderFromPicks(null), false)
  assert.equal(hasDraftOrderFromPicks(undefined), false)
  assert.equal(hasDraftOrderFromPicks([{ player_id: null }]), true, '籤表剛產生，還沒有人選')
  assert.equal(hasDraftOrderFromPicks([{ pick_id: 1 }]), true, '只查 pick_id 也行')
  assert.equal(hasDraftOrderFromPicks([{ player_id: null }, { player_id: 'p1' }]), true)
})

// ── #470：值的等值比較（sameValue 是 lockedSettingViolations 判斷「有沒有真的改動」的核心） ──
test('sameValue：選秀時間——同一個時間點的不同寫法算沒改，差一分鐘算改了', () => {
  const t = 'live_draft_time'
  assert.equal(sameValue(t, '2027-03-10T12:00:00+00:00', '2027-03-10T12:00:00.000Z'), true, '+00:00 與 Z')
  assert.equal(sameValue(t, '2027-03-10T12:00:00Z', '2027-03-10T20:00:00+08:00'), true, '台灣時區寫法')
  assert.equal(sameValue(t, '2027-03-10T12:00:00+00:00', '2027-03-10T12:00:30+00:00'), false, '差 30 秒')
  assert.equal(sameValue(t, '2027-03-10T12:00:00Z', '2027-03-10T12:01:00Z'), false, '差一分鐘')
  assert.equal(sameValue(t, null, null), true)
  assert.equal(sameValue(t, '2027-03-10T12:00:00Z', null), false, '清空選秀時間算改動')
  assert.equal(sameValue(t, null, '2027-03-10T12:00:00Z'), false)
})

test('sameValue：守位——換鍵的順序、舊的 NA 鍵 Minor 算沒改；增減一格或改數量算改了', () => {
  const r = 'roster_positions'
  const a = { C: 1, '1B': 1, BN: 3, NA: 1 }
  assert.equal(sameValue(r, a, { NA: 1, BN: 3, '1B': 1, C: 1 }), true, '鍵順序不同')
  assert.equal(sameValue(r, { C: 1, '1B': 1, BN: 3, Minor: 1 }, a), true, '舊的 Minor 鍵等於 NA')
  assert.equal(sameValue(r, a, { ...a, C: 2 }), false, '改數量')
  assert.equal(sameValue(r, a, { ...a, '2B': 1 }), false, '多一個守位')
  const { C, ...withoutC } = a
  assert.equal(sameValue(r, a, withoutC), false, '少一個守位')
  assert.equal(sameValue(r, a, { ...a, NA: 2 }), false, 'NA 格數量不同')
})

test('lockedSettingViolations：守位與選秀時間的實際流程——原樣送回不算改動，改了才算', () => {
  const row = baseRow()
  const legacy = { ...row, roster_positions: { ...row.roster_positions, Minor: 1 }, live_draft_time: '2027-03-10T12:00:00+00:00' }
  delete legacy.roster_positions.NA
  const same = formOf(legacy)
  assert.deepEqual(lockedSettingViolations({ status: 'post-draft & pre-season', hasDraftOrder: true, oldRow: legacy, newSettings: same }), [])
  const changedPos = formOf(legacy)
  changedPos.roster['Roster Positions'] = { ...changedPos.roster['Roster Positions'], C: 2 }
  assert.deepEqual(lockedSettingViolations({ status: 'post-draft & pre-season', oldRow: legacy, newSettings: changedPos }).map((v) => v.key), ['Roster Positions'])
  const changedTime = formOf(legacy)
  changedTime.general['Live Draft Time'] = '2027-03-10T20:01'
  assert.deepEqual(lockedSettingViolations({ status: 'post-draft & pre-season', oldRow: legacy, newSettings: changedTime }).map((v) => v.key), ['Live Draft Time'])
})

// ── PUT /api/league-settings 整合 ──
async function put(status, mutate, { picks = [], role = 'Commissioner', picksError = false } = {}) {
  const row = { league_id: L, ...baseRow() }
  const settings = formOf(row)
  mutate(settings)
  db.calls.length = 0
  db.tables = {
    managers: [{ manager_id: U, password: 'pw', email_verified: true }],
    league_members: [{ league_id: L, manager_id: U, role }],
    league_statuses: [{ league_id: L, status }],
    league_settings: [row],
    draft_picks: picksError ? 'ERROR' : picks.map((p, i) => ({ league_id: L, pick_id: i + 1, ...p })),
  }
  const req = new Request('http://x.test/api/league-settings', { method: 'PUT', body: JSON.stringify({ league_id: L, settings }) })
  const cookies = await sessionCookies(U, 'pw')
  const res = await quiet(() => requestScope(() => PUT(req), cookies))
  return { res, body: await res.json().catch(() => ({})), wrote: db.calls.some((c) => c.table === 'league_settings' && c.method !== 'GET') }
}

test('PUT：選秀後直接呼叫 API 改被鎖欄位 → 403、不寫入；訊息列出欄位', async () => {
  const { res, body, wrote } = await put('post-draft & pre-season', (f) => { CHANGES['Scoring Type'](f); CHANGES['Max Teams'](f) })
  assert.equal(res.status, 403)
  assert.deepEqual(body.lockedFields.sort(), ['Max Teams', 'Scoring Type'])
  assert.match(body.error, /計分方式/)
  assert.equal(wrote, false)
})

test('PUT：選秀進行中也一樣會擋', async () => {
  const { res, wrote } = await put('drafting now', CHANGES['Roster Positions'])
  assert.equal(res.status, 403); assert.equal(wrote, false)
})

test('PUT：選秀後只改沒鎖的欄位（名稱、交易設定）→ 不被鎖定規則擋下，會往下寫入', async () => {
  const { res, wrote } = await put('post-draft & pre-season', (f) => { FREE_CHANGES[0](f); FREE_CHANGES[3](f) })
  assert.notEqual(res.status, 403)
  assert.equal(wrote, true, '通過檢查後會更新 league_settings')
})

test('PUT：選秀後整份原樣送回 → 不被擋', async () => {
  const { res } = await put('post-draft & pre-season', () => {})
  assert.notEqual(res.status, 403)
})

test('PUT：選秀前、沒有選秀順序 → 鎖定規則不介入', async () => {
  const { res } = await put('pre-draft', (f) => { CHANGES['Scoring Type'](f); CHANGES['Max Teams'](f) })
  assert.notEqual(res.status, 403)
})

test('PUT：選秀順序已產生 → 改選秀時間 403；改其他設定不擋', async () => {
  const picks = [{ pick_number: 1, manager_id: U, player_id: 'p1' }]
  const a = await put('pre-draft', CHANGES['Live Draft Time'], { picks })
  assert.equal(a.res.status, 403); assert.deepEqual(a.body.lockedFields, ['Live Draft Time'])
  const b = await put('pre-draft', CHANGES['Scoring Type'], { picks })
  assert.notEqual(b.res.status, 403)
})

test('PUT：籤表剛產生（player_id 全是空的）也算選秀順序已產生 → 改選秀時間 403、每次時限 403；改其他設定不擋（#469）', async () => {
  const picks = [{ pick_number: 1, round_number: 1, manager_id: U, player_id: null }, { pick_number: 2, round_number: 1, manager_id: U, player_id: null }]
  const a = await put('pre-draft', CHANGES['Live Draft Time'], { picks })
  assert.equal(a.res.status, 403); assert.deepEqual(a.body.lockedFields, ['Live Draft Time']); assert.equal(a.wrote, false)
  const b = await put('pre-draft', CHANGES['Live Draft Pick Time'], { picks })
  assert.equal(b.res.status, 403); assert.deepEqual(b.body.lockedFields, ['Live Draft Pick Time'])
  const c = await put('pre-draft', CHANGES['Scoring Type'], { picks })
  assert.notEqual(c.res.status, 403)
  const none = await put('pre-draft', CHANGES['Live Draft Time'], { picks: [] })
  assert.notEqual(none.res.status, 403, '沒有籤表時還可以改選秀時間（例如重設選秀時間之後）')
})

test('PUT：讀取 draft_picks 失敗 → 500、不寫入（不能因為查不到就放行或誤擋；#470）', async () => {
  const { res, body, wrote } = await put('pre-draft', CHANGES['Live Draft Time'], { picksError: true })
  assert.equal(res.status, 500)
  assert.match(body.error, /讀取選秀資料失敗/)
  assert.equal(wrote, false)
})

test('PUT：賽季中仍然只能改名稱（既有規則）', async () => {
  const { res, body } = await put('in season', (f) => { f.general['League Name'] = '新名字'; CHANGES['Max Teams'](f) })
  assert.equal(res.status, 200); assert.equal(body.onlyNameUpdated, true)
})

test('PUT：不是管理員 → 照舊 403（不是鎖定規則）', async () => {
  const { res, body } = await put('post-draft & pre-season', () => {}, { role: 'member' })
  assert.equal(res.status, 403); assert.equal(body.lockedFields, undefined)
})

test('編輯頁與伺服器都用同一份規則，沒有各寫一份', () => {
  const page = readFileSync(new URL('../src/app/league/[leagueId]/edit_league_settings/page.js', import.meta.url), 'utf8')
  const route = readFileSync(new URL('../src/app/api/league-settings/route.js', import.meta.url), 'utf8')
  assert.match(page, /isSettingLocked\(\{ status, hasDraftOrder, hasOfflineDraft, key \}\)/) // hasOfflineDraft：手動登錄已開始（#503 P4）
  assert.doesNotMatch(page, /postDraftRestrictedFields/)
  assert.match(route, /lockedSettingViolations\(\{/)
  assert.match(route, /hasDraftOrderFromPicks\(pickRows\)/)
  const svc = readFileSync(new URL('../src/lib/server/domains/leagueRead/service.js', import.meta.url), 'utf8')
  assert.match(svc, /hasDraftOrderFromPicks\(draftPicks\)/, '設定頁 bootstrap 與伺服器檢查用同一個「選秀順序已產生」定義')
})
