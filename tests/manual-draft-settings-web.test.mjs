// #503／#511 手動登錄選秀 P2 的網站端：登錄期限、設定對照、選秀方式檢查、設定鎖定原因、解除鎖定改用資料庫函式、
// 手動登錄聯盟不能產生線上選秀順序與使用待選清單。資料庫函式本身見 manual-draft-settings.test.mjs。
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { installFakeDb, requestScope, quiet } from './fake-postgrest.mjs'

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')
const db = installFakeDb()
after(() => db.restore())

const deadline = await import('../src/lib/shared/manualDraftDeadline.js')
const schema = await import('../src/lib/shared/leagueSettingsSchema.js')
const lock = await import('../src/lib/shared/leagueSettingsLock.js')
const { applyNewSeasonDates } = await import('../src/lib/shared/leagueFormMap.js')
const { initDraft, addToQueue, reorderQueue } = await import('../src/lib/server/domains/draft/index.js')
const { setTeamsFinalized } = await import('../src/lib/server/domains/standings/service.js')
const run = (fn) => quiet(() => requestScope(fn))

// ── 登錄期限 ──

test('登錄期限：台灣日期 ↔ 當天 23:59（台灣）的時間點；不存在的日期與格式不對回 null／空字串', () => {
  assert.equal(deadline.manualDeadlineToIso('2027-03-20'), '2027-03-20T15:59:00.000Z')
  assert.equal(deadline.manualDeadlineFromIso('2027-03-20T15:59:00.000Z'), '2027-03-20')
  assert.equal(deadline.manualDeadlineFromIso('2027-03-20T16:00:00.000Z'), '2027-03-21', '用台灣日期，不是 UTC 日期')
  for (const bad of ['', null, undefined, '2027-02-30', '2027/03/20', '2027-3-20', '2027-03-20T10:00']) assert.equal(deadline.manualDeadlineToIso(bad), null, String(bad))
  assert.equal(deadline.manualDeadlineFromIso(null), '')
  assert.equal(deadline.manualDeadlineFromIso('nope'), '')
})

test('登錄期限的上限：開始計分日前 max(2, 選秀後 Waiver 天數 + 1) 天（決定 5.9 選項 ②）', () => {
  assert.equal(deadline.postDraftUnfreezeDays('1 day'), 1)
  assert.equal(deadline.postDraftUnfreezeDays('3 days'), 3)
  assert.equal(deadline.postDraftUnfreezeDays(null), 0)
  const start = '2027.3.28'
  assert.equal(deadline.latestManualDeadlineDate({ startScoringOn: start, postDraftWaiverTime: '1 day' }), '2027-03-26')
  assert.equal(deadline.latestManualDeadlineDate({ startScoringOn: start, postDraftWaiverTime: '2 days' }), '2027-03-25')
  assert.equal(deadline.latestManualDeadlineDate({ startScoringOn: start, postDraftWaiverTime: '3 days' }), '2027-03-24')
  assert.equal(deadline.latestManualDeadlineDate({ startScoringOn: start, postDraftWaiverTime: '0 days' }), '2027-03-26', '至少 2 天')
  assert.equal(deadline.latestManualDeadlineDate({ startScoringOn: '2027.3.1', postDraftWaiverTime: '2 days' }), '2027-02-26', '跨月')
  assert.equal(deadline.latestManualDeadlineDate({ startScoringOn: 'March 28', postDraftWaiverTime: '1 day' }), null)
  // 依上限送出時，解凍日（送出當天 + 天數 + 1，與資料庫 finish_draft_for_league 相同）不晚於開始計分日
  for (const days of [0, 1, 2, 3, 7]) {
    const latest = deadline.latestManualDeadlineDate({ startScoringOn: start, postDraftWaiverTime: `${days} days` })
    const unfreeze = new Date(`${latest}T00:00:00Z`); unfreeze.setUTCDate(unfreeze.getUTCDate() + days + 1)
    assert.ok(unfreeze.toISOString().slice(0, 10) <= '2027-03-28', `${days} 天`)
  }
})

test('登錄期限的檢查：必填、有效日期、晚於現在、不晚於上限（剛好上限可以、多一天不行）', () => {
  const base = { startScoringOn: '2027.3.28', postDraftWaiverTime: '2 days', now: Date.parse('2027-03-01T00:00:00+08:00') }
  assert.equal(deadline.manualDeadlineError({ ...base, date: '' }).code, 'REQUIRED')
  assert.equal(deadline.manualDeadlineError({ ...base, date: '2027-02-30' }).code, 'INVALID')
  assert.equal(deadline.manualDeadlineError({ ...base, date: '2027-02-28' }).code, 'PAST')
  assert.equal(deadline.manualDeadlineError({ ...base, date: '2027-03-01' }), null, '今天 23:59 還沒到')
  assert.equal(deadline.manualDeadlineError({ ...base, date: '2027-03-01', now: Date.parse('2027-03-01T23:59:00+08:00') }).code, 'PAST')
  assert.equal(deadline.manualDeadlineError({ ...base, date: '2027-03-25' }), null)
  const late = deadline.manualDeadlineError({ ...base, date: '2027-03-26' })
  assert.equal(late.code, 'TOO_LATE'); assert.equal(late.latest, '2027-03-25'); assert.match(late.message, /2027-03-25/)
  assert.equal(deadline.manualDeadlineError({ ...base, startScoringOn: '', date: '2027-03-10' }).code, 'NO_START')
})

// ── 設定對照（leagueSettingsSchema）──

test('設定對照：登錄期限只有手動登錄才寫；編輯頁讀回台灣日期，續開留空；順位方式手動登錄也保留', () => {
  const f = schema.defaultSettings({ startScoring: '2027.3.28', playoffsStart: '2027.8.28', leagueName: 'ZZ' })
  assert.equal(f.general['Manual Draft Deadline'], '')
  f.general['Manual Draft Deadline'] = '2027-03-20'
  assert.equal(schema.formToRow(f).manual_draft_deadline, null, '線上即時選秀存 null')
  f.general['Draft Type'] = 'Manual Entry'
  f.general['Draft Order Type'] = 'commissioner'
  const row = schema.formToRow(f)
  assert.equal(row.manual_draft_deadline, '2027-03-20T15:59:00.000Z')
  assert.equal(row.live_draft_time, null)
  assert.equal(row.live_draft_pick_time, null)
  assert.equal(row.draft_order_type, 'commissioner')
  assert.equal(schema.rowToForm(row, schema.defaultSettings(), { keepDates: true }).general['Manual Draft Deadline'], '2027-03-20')
  assert.equal(schema.rowToForm(row, schema.defaultSettings()).general['Manual Draft Deadline'], '', '續開不沿用')
  const renewed = applyNewSeasonDates({ ...schema.rowToForm(row, schema.defaultSettings(), { keepDates: true }) }, row, {}, schema.defaultSettings())
  assert.equal(renewed.general['Manual Draft Deadline'], '')
})

test('omitUnchangedManualDraftDeadline：沒有值、原本也沒有值才不送（migration 還沒套用也能建立／編輯）；要清空或有值都送', () => {
  const row = { league_name: 'L', manual_draft_deadline: null }
  assert.ok(!('manual_draft_deadline' in schema.omitUnchangedManualDraftDeadline(row)))
  assert.ok(!('manual_draft_deadline' in schema.omitUnchangedManualDraftDeadline(row, { league_name: 'L' })), '欄位還不存在')
  assert.ok('manual_draft_deadline' in schema.omitUnchangedManualDraftDeadline(row, { manual_draft_deadline: '2027-03-20T15:59:00Z' }), '原本有值要清空')
  assert.ok('manual_draft_deadline' in schema.omitUnchangedManualDraftDeadline({ manual_draft_deadline: '2027-03-20T15:59:00Z' }))
  assert.equal(schema.omitUnchangedManualDraftDeadline(null), null)
})

test('選秀方式：資料庫接受兩個值，表單選項與伺服器也開放手動登錄（#503 P5）；其他值擋下，沒改動的舊值不擋', () => {
  assert.deepEqual(schema.DRAFT_TYPES, ['Live Draft', 'Manual Entry'])
  assert.match(read('supabase/migrations/20270178_manual_draft_settings.sql'), /check \(draft_type is null or draft_type in \('Live Draft', 'Manual Entry'\)\)/)
  assert.deepEqual(schema.SETTING_OPTIONS['Draft Type'], schema.DRAFT_TYPES)
  assert.equal(schema.draftTypeChangeError('Live Draft'), null)
  assert.equal(schema.draftTypeChangeError('Manual Entry'), null)
  assert.equal(schema.draftTypeChangeError('Manual Entry', 'Live Draft'), null)
  assert.match(schema.draftTypeChangeError('Snake Draft'), /選秀方式只能選：線上即時選秀、手動登錄/)
  assert.equal(schema.draftTypeChangeError('Snake Draft', 'Snake Draft'), null, '沒改動的舊值不擋')
  assert.equal(schema.draftTypeChangeError('Live Draft', null), null)
  assert.ok(schema.draftTypeChangeError(undefined))
  // 伺服器建立與修改都檢查；登錄期限在選了手動登錄時檢查；觸發器擋下時回 409
  const route = read('src/app/api/league-settings/route.js')
  assert.match(route, /draftTypeChangeError\(settings\?\.general\?\.\['Draft Type'\], null\)/)
  assert.match(route, /draftTypeChangeError\(settings\?\.general\?\.\['Draft Type'\], currentSettings\?\.draft_type\)/)
  assert.equal((route.match(/manualDeadlineError\(/g) || []).length, 2)
  assert.match(route, /DRAFT_TYPE_LOCKED/)
  // 表單：登錄期限只有選了手動登錄才顯示
  for (const f of ['src/components/leagueForm/CreateLeagueForm.js', 'src/app/league/[leagueId]/edit_league_settings/page.js']) {
    assert.match(read(f), /key === 'Manual Draft Deadline' && settings\.general\['Draft Type'\] !== 'Manual Entry'/, f)
  }
  const labels = read('src/components/leagueForm/labels.js')
  assert.match(labels, /'Manual Draft Deadline': \{ label: '登錄期限'/)
  assert.match(labels, /'Manual Entry': '手動登錄'/)
})

// ── 設定鎖定 ──

test('設定鎖定：手動登錄開始後（hasOfflineDraft）鎖六個欄位，登錄期限不鎖；排在 draft-order 前面', () => {
  for (const key of lock.OFFLINE_DRAFT_LOCKED_KEYS) {
    assert.equal(lock.settingLockReason({ status: 'pre-draft', hasDraftOrder: true, hasOfflineDraft: true, key }), 'offline-draft', key)
  }
  assert.equal(lock.settingLockReason({ status: 'pre-draft', hasDraftOrder: true, hasOfflineDraft: true, key: 'Manual Draft Deadline' }), null)
  assert.equal(lock.settingLockReason({ status: 'pre-draft', hasOfflineDraft: true, key: 'Start Scoring On' }), null)
  assert.equal(lock.settingLockReason({ status: 'pre-draft', hasDraftOrder: true, hasOfflineDraft: true, key: 'Live Draft Time' }), 'draft-order')
  assert.equal(lock.settingLockReason({ status: 'post-draft & pre-season', hasOfflineDraft: true, key: 'Max Teams' }), 'post-draft', '選秀後的規則優先')
  assert.equal(lock.settingLockReason({ status: 'pre-draft', hasDraftOrder: true, key: 'Draft Type' }), 'draft-order', '選秀順序產生後選秀方式也鎖')
  // 沒傳 hasOfflineDraft 的呼叫（P3 之前）結果不變
  assert.equal(lock.settingLockReason({ status: 'pre-draft', hasDraftOrder: false, key: 'Max Teams' }), null)
  const msg = lock.lockedViolationMessage([{ key: 'Max Teams', label: '隊伍數', reason: 'offline-draft' }, { key: 'Live Draft Time', label: '選秀時間', reason: 'draft-order' }])
  assert.match(msg, /手動登錄已經開始，這些設定不能修改（請先放棄草稿）：隊伍數/)
  assert.match(msg, /選秀順序已產生，這些設定不能修改：選秀時間/)
})

test('設定鎖定：登錄期限值相同（時間格式不同）不算改動；手動登錄開始後改隊伍數算違規', () => {
  const f = schema.defaultSettings({ startScoring: '2027.3.28', playoffsStart: '2027.8.28', leagueName: 'ZZ' })
  f.general['Draft Type'] = 'Manual Entry'; f.general['Manual Draft Deadline'] = '2027-03-20'
  const oldRow = { ...schema.formToRow(f), manual_draft_deadline: '2027-03-20T23:59:00+08:00' }
  assert.deepEqual(lock.lockedSettingViolations({ status: 'pre-draft', hasDraftOrder: true, hasOfflineDraft: true, oldRow, newSettings: f }), [])
  const g = JSON.parse(JSON.stringify(f)); g.general['Max Teams'] = '8'
  assert.deepEqual(lock.lockedSettingViolations({ status: 'pre-draft', hasDraftOrder: true, hasOfflineDraft: true, oldRow, newSettings: g }).map((v) => [v.key, v.reason]), [['Max Teams', 'offline-draft']])
  const h = JSON.parse(JSON.stringify(f)); h.general['Manual Draft Deadline'] = '2027-03-22'
  assert.deepEqual(lock.lockedSettingViolations({ status: 'pre-draft', hasDraftOrder: true, hasOfflineDraft: true, oldRow, newSettings: h }), [], '可以延長期限')
})

// ── 解除鎖定 ──

const L = '00000000-0000-4000-8000-0000000000bb'
const U = '00000000-0000-4000-8000-000000000001'

test('解除鎖定：改呼叫 unfinalize_league_teams（帶操作者）；資料庫拒絕（已有籤表）就回它的狀態碼與代碼，不再直接刪', async () => {
  const calls = []
  db.tables = { league_statuses: [{ league_id: L, status: 'pre-draft' }], draft_picks: [{ pick_id: 'p1', league_id: L }] }
  db.calls.length = 0
  db.rpc = { unfinalize_league_teams: (b) => { calls.push(b); return { ok: false, status: 409, error: '已經產生選秀順序，不能再解除鎖定隊伍', code: 'DRAFT_EXISTS' } } }
  await assert.rejects(() => run(() => setTeamsFinalized(L, U, false)), (e) => e.status === 409 && e.extra?.code === 'DRAFT_EXISTS')
  assert.deepEqual(calls, [{ p_league_id: L, p_actor: U }])
  assert.ok(!db.calls.some((c) => c.table === 'league_finalized_status' && c.method === 'DELETE'), '沒有直接刪鎖定紀錄')

  db.rpc = { unfinalize_league_teams: () => ({ ok: true, alreadyUnfinalized: false }) }
  assert.deepEqual(await run(() => setTeamsFinalized(L, U, false)), { message: '隊伍已解除鎖定' })
  db.rpc = { unfinalize_league_teams: () => ({ ok: true, alreadyUnfinalized: true }) }
  assert.equal((await run(() => setTeamsFinalized(L, U, false))).alreadyUnfinalized, true)
})

test('解除鎖定：函式還不存在（migration 沒套用）時退回直接刪除，但先檢查籤表', async () => {
  const missing = () => ({ __error: { code: 'PGRST202', message: 'Could not find the function public.unfinalize_league_teams' }, status: 404 })
  db.rpc = { unfinalize_league_teams: missing }
  db.tables = { league_statuses: [{ league_id: L, status: 'pre-draft' }], draft_picks: [{ pick_id: 'p1', league_id: L }] }
  db.calls.length = 0
  await assert.rejects(() => run(() => setTeamsFinalized(L, U, false)), (e) => e.status === 409 && e.extra?.code === 'DRAFT_EXISTS')
  assert.ok(!db.calls.some((c) => c.table === 'league_finalized_status' && c.method === 'DELETE'))
  db.tables.draft_picks = []
  db.calls.length = 0
  assert.deepEqual(await run(() => setTeamsFinalized(L, U, false)), { message: '隊伍已解除鎖定' })
  assert.ok(db.calls.some((c) => c.table === 'league_finalized_status' && c.method === 'DELETE'))
  // 其他錯誤不退回
  db.rpc = { unfinalize_league_teams: () => ({ __error: { code: 'XX000', message: 'boom' }, status: 500 }) }
  db.calls.length = 0
  await assert.rejects(() => run(() => setTeamsFinalized(L, U, false)), (e) => e.status === 500)
  assert.ok(!db.calls.some((c) => c.table === 'league_finalized_status' && c.method === 'DELETE'))
})

// ── 手動登錄聯盟：不能產生線上選秀順序、不能用待選清單 ──

test('initDraft：手動登錄聯盟回 409 MANUAL_ENTRY_LEAGUE，不呼叫 draft_init', async () => {
  const calls = []
  db.tables = {
    league_settings: [{ league_id: L, draft_type: 'Manual Entry', roster_positions: { C: 1, BN: 1 } }],
    draft_picks: [], league_finalized_status: [{ id: 1, league_id: L }],
    league_members: [{ league_id: L, manager_id: U, nickname: 'ZZ', joined_at: '2027-01-01' }],
  }
  db.rpc = { draft_init: (b) => { calls.push(b); return { ok: true } } }
  await assert.rejects(() => run(() => initDraft(L)), (e) => e.status === 409 && e.extra?.code === 'MANUAL_ENTRY_LEAGUE')
  assert.equal(calls.length, 0)
  // 資料庫回 MANUAL_ENTRY_LEAGUE（例如網站讀完設定後才改成手動登錄）也照樣轉成錯誤
  db.tables.league_settings[0].draft_type = 'Live Draft'
  db.rpc = { draft_init: () => ({ ok: false, status: 409, error: '手動登錄聯盟請用「開始登錄」', code: 'MANUAL_ENTRY_LEAGUE' }) }
  await assert.rejects(() => run(() => initDraft(L)), (e) => e.status === 409 && e.extra?.code === 'MANUAL_ENTRY_LEAGUE')
})

test('待選清單：手動登錄聯盟不能新增或重排（409）；線上即時選秀照舊', async () => {
  db.tables = { league_settings: [{ league_id: L, draft_type: 'Manual Entry' }], draft_queues: [] }
  db.calls.length = 0
  await assert.rejects(() => run(() => addToQueue(L, U, 'p1')), (e) => e.status === 409 && e.extra?.code === 'MANUAL_ENTRY_LEAGUE')
  await assert.rejects(() => run(() => reorderQueue(L, U, [])), (e) => e.status === 409 && e.extra?.code === 'MANUAL_ENTRY_LEAGUE')
  assert.ok(!db.calls.some((c) => c.table === 'draft_queues' && c.method === 'POST'))
  db.tables.league_settings[0].draft_type = 'Live Draft'
  db.calls.length = 0
  await run(() => addToQueue(L, U, 'p1'))
  assert.ok(db.calls.some((c) => c.table === 'draft_queues' && c.method === 'POST'))
})
