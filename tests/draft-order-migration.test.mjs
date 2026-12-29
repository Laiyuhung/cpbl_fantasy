import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DRAFT_ORDER_TYPES } from '../src/lib/shared/draftSequence.js'
import { formToRow, rowToForm, defaultSettings, omitUnchangedDraftOrderType, SETTING_OPTIONS, LEAGUE_SETTINGS_FIELDS } from '../src/lib/shared/leagueSettingsSchema.js'
import { settingLockReason, isSettingLocked, DRAFT_ORDER_LOCKED_KEYS, POST_DRAFT_LOCKED_FIELDS } from '../src/lib/shared/leagueSettingsLock.js'
import { optionLabel, fieldLabel } from '../src/components/leagueForm/labels.js'
import { NOTIFICATION_KINDS } from '../src/lib/shared/notificationKinds.js'

// #503：選秀順位方式（蛇形／線性／每輪隨機）與選秀開始前調整順位的資料庫與設定。
//   這裡是「靜態」檢查（讀 SQL 文字與純函式）；函式本身的行為用 PGlite 在本機實跑過（PR 描述有指令與結果）。
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const MIG = read('supabase/migrations/20270172_draft_order_types.sql')
const ROLLBACK = read('supabase/rollbacks/rollback_draft_order_types.sql')
const ORIGINAL = read('supabase/migrations/20270126_draft_functions.sql')
const norm = (s) => s.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim()
const fnBody = (sql, name, endTag) => {
  const m = sql.match(new RegExp(`function public\\.${name}\\([^)]*\\)[\\s\\S]*?\\$(?:function)?\\$\\n?([\\s\\S]*?)\\$(?:function)?\\$${endTag}`, 'i'))
  return m && norm(m[1])
}

test('migration：欄位 draft_order_type 預設 snake、check 只允許三個值（與 JS 的 DRAFT_ORDER_TYPES 一致）、可重複執行', () => {
  assert.match(MIG, /add column if not exists draft_order_type text not null default 'snake'/)
  assert.match(MIG, /drop constraint if exists league_settings_draft_order_type_check/)
  const allowed = MIG.match(/check \(draft_order_type in \(([^)]*)\)\)/)[1].split(',').map((s) => s.trim().replace(/'/g, ''))
  assert.deepEqual(allowed, DRAFT_ORDER_TYPES)
  assert.match(MIG, /on conflict do nothing/)
})

test('migration：舊簽章先 drop（不留兩個同名函式）、新簽章第 4 個參數 default null、重新授權只給 service_role', () => {
  assert.match(MIG, /drop function if exists public\.draft_init\(uuid, integer, uuid\[\]\);/)
  assert.match(MIG, /function public\.draft_init\(p_league_id uuid, p_total_rounds int, p_manager_order uuid\[\], p_pick_sequence uuid\[\] default null\)/)
  assert.match(MIG, /function public\.draft_reorder\(p_league_id uuid, p_manager_order uuid\[\], p_pick_sequence uuid\[\] default null\)/)
  assert.match(MIG, /revoke all on function public\.draft_init\(uuid, int, uuid\[\], uuid\[\]\) from public, anon, authenticated;/)
  assert.match(MIG, /grant execute on function public\.draft_init\(uuid, int, uuid\[\], uuid\[\]\) to service_role;/)
  assert.match(MIG, /revoke all on function public\.draft_reorder\(uuid, uuid\[\], uuid\[\]\) from public, anon, authenticated;/)
  assert.match(MIG, /grant execute on function public\.draft_reorder\(uuid, uuid\[\], uuid\[\]\) to service_role;/)
  assert.doesNotMatch(MIG, /grant[^;]*\bto\b[^;]*\b(anon|authenticated|public)\b/i, '不能授權給 anon／authenticated／public')
  for (const fn of ['draft_init', 'draft_reorder']) assert.match(MIG, new RegExp(`function public\\.${fn}\\([^)]*\\)\\nreturns jsonb\\nlanguage plpgsql\\nsecurity definer\\nset search_path = public\\n`), `${fn} 要是 security definer 且固定 search_path`)
})

test('migration：draft_init、draft_reorder 與選秀引擎用同一把鎖（draft_tick:聯盟），而且鎖在任何讀寫之前', () => {
  const key = "pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0))"
  assert.ok(ORIGINAL.includes(key), '原本的 draft_init／draft_make_pick 用的鎖鍵')
  for (const fn of ['draft_init', 'draft_reorder']) {
    const body = MIG.slice(MIG.indexOf(`function public.${fn}(`))
    assert.ok(body.includes(key), `${fn} 要用同一把鎖`)
    // 鎖之前不能有資料表的讀寫
    const beforeLock = body.slice(0, body.indexOf(key))
    assert.doesNotMatch(beforeLock, /\b(insert into|update|delete from|from draft_picks|from league_)\b/i, `${fn} 在拿鎖之前不能讀寫資料表`)
  }
})

test('migration：draft_init 不給序列時的蛇形公式與原本逐字相同（舊行為不變）；給序列時檢查長度、成員、每輪每人一次', () => {
  const snake = "p_manager_order[case when r % 2 = 0 then v_teams - i else i + 1 end]"
  assert.ok(ORIGINAL.includes(snake) && MIG.includes(snake))
  assert.match(MIG, /if p_pick_sequence is null then/)
  assert.match(MIG, /選秀順序長度不正確/)
  assert.match(MIG, /選秀順序的成員與聯盟成員不一致/)
  assert.match(MIG, /不是每位玩家剛好一次/)
  // 第 1 順位時限的邏輯與原本相同
  const deadline = "update draft_picks set deadline = v_start + make_interval(secs => public.draft_pick_duration_seconds(v_picktime))\n    where league_id = p_league_id and pick_number = 1;"
  assert.ok(ORIGINAL.includes(deadline) && MIG.includes(deadline))
})

test('migration：draft_reorder 的條件（pre-draft、已產生、沒有人被選走、成員相同）與 deadline 不動', () => {
  const body = MIG.slice(MIG.indexOf('function public.draft_reorder('), MIG.indexOf('revoke all on function public.draft_init(uuid, int, uuid[], uuid[])'))
  assert.match(body, /v_status is distinct from 'pre-draft'/)
  assert.match(body, /'code', 'NOT_PRE_DRAFT'/)
  assert.match(body, /'code', 'NO_ORDER'/)
  assert.match(body, /player_id is not null/)
  assert.match(body, /'code', 'DRAFT_STARTED'/)
  assert.match(body, /select array_agg\(manager_id order by manager_id\) into v_members from league_members/)
  assert.doesNotMatch(body, /deadline/, 'draft_reorder 不動 deadline（第 1 順位時限與誰排第 1 無關）')
  // random：第 2 輪起保持原樣
  assert.match(body, /when v_type = 'random' then\s+case when dp\.round_number = 1 then p_manager_order\[[^\]]+\] else dp\.manager_id end/)
})

test('rollback：先拿掉新函式、還原三個參數的 draft_init（本體與原本相同）、授權只給 service_role、再刪欄位與登記，可重複執行', () => {
  assert.ok(ROLLBACK.indexOf('drop function if exists public.draft_reorder') < ROLLBACK.indexOf('alter table public.league_settings drop column'))
  assert.match(ROLLBACK, /drop function if exists public\.draft_init\(uuid, integer, uuid\[\], uuid\[\]\);/)
  assert.match(ROLLBACK, /drop function if exists public\.draft_init\(uuid, integer, uuid\[\]\);/)
  assert.match(ROLLBACK, /drop constraint if exists league_settings_draft_order_type_check/)
  assert.match(ROLLBACK, /drop column if exists draft_order_type/)
  assert.match(ROLLBACK, /revoke all on function public\.draft_init\(uuid, int, uuid\[\]\) from public, anon, authenticated;/)
  assert.match(ROLLBACK, /grant execute on function public\.draft_init\(uuid, int, uuid\[\]\) to service_role;/)
  assert.match(ROLLBACK, /delete from public\.schema_migrations where version = '20270172_draft_order_types'/)
  const original = ORIGINAL.match(/create or replace function public\.draft_init[\s\S]*?as \$\$([\s\S]*?)\n\$\$;/i)[1]
  const restored = ROLLBACK.match(/AS \$function\$([\s\S]*?)\$function\$;/)[1]
  assert.equal(norm(restored), norm(original), 'rollback 還原的函式本體要與原本相同')
})

test('migration 編號：20270172，沒有與別的 migration 撞號', () => {
  const same = readdirSync(new URL('../supabase/migrations/', import.meta.url)).filter((f) => f.startsWith('20270172'))
  assert.deepEqual(same, ['20270172_draft_order_types.sql'])
})

// ── 設定欄位 ──
test('設定：Draft Order Type 的欄位、預設值、選項、顯示名稱', () => {
  assert.equal(defaultSettings().general['Draft Order Type'], 'snake')
  assert.deepEqual(SETTING_OPTIONS['Draft Order Type'], DRAFT_ORDER_TYPES)
  const field = LEAGUE_SETTINGS_FIELDS.find((f) => f.label === 'Draft Order Type')
  assert.equal(field.column, 'draft_order_type')
  assert.equal(fieldLabel('Draft Order Type'), '選秀順位方式')
  assert.deepEqual(DRAFT_ORDER_TYPES.map((t) => optionLabel('Draft Order Type', t)), ['蛇形', '線性', '每輪隨機'])
})

test('formToRow／rowToForm：只有線上即時選秀才存順位方式，其他選秀方式一律 snake；舊資料（沒有欄位或 null）讀成 snake', () => {
  const f = defaultSettings({ startScoring: '2027.3.27', playoffsStart: '2027.8.28', leagueName: 'L' })
  for (const t of DRAFT_ORDER_TYPES) { f.general['Draft Order Type'] = t; assert.equal(formToRow(f).draft_order_type, t) }
  f.general['Draft Order Type'] = 'random'; f.general['Draft Type'] = 'Snake Draft'
  assert.equal(formToRow(f).draft_order_type, 'snake')
  f.general['Draft Order Type'] = 'zigzag'; f.general['Draft Type'] = 'Live Draft'
  assert.equal(formToRow(f).draft_order_type, 'snake', '亂值當蛇形，不會寫進資料庫讓 check 擋下整筆設定')
  for (const row of [{}, { draft_order_type: null }, { draft_order_type: undefined }]) assert.equal(rowToForm(row, defaultSettings(), { keepDates: true }).general['Draft Order Type'], 'snake')
  assert.equal(rowToForm({ draft_order_type: 'linear' }, defaultSettings(), { keepDates: true }).general['Draft Order Type'], 'linear')
})

test('omitUnchangedDraftOrderType：沒有改變就不送（欄位還沒建也能建立／編輯蛇形聯盟）；改變才送', () => {
  const row = { league_name: 'L', draft_order_type: 'snake' }
  assert.deepEqual(omitUnchangedDraftOrderType(row), { league_name: 'L' }, '建立：預設蛇形不送')
  assert.deepEqual(omitUnchangedDraftOrderType({ ...row, draft_order_type: 'linear' }), { league_name: 'L', draft_order_type: 'linear' }, '建立：非蛇形要送')
  assert.deepEqual(omitUnchangedDraftOrderType(row, { draft_order_type: 'snake' }), { league_name: 'L' }, '編輯：沒變不送')
  assert.deepEqual(omitUnchangedDraftOrderType(row, {}), { league_name: 'L' }, '編輯：舊資料沒有欄位＝蛇形，沒變不送')
  assert.deepEqual(omitUnchangedDraftOrderType(row, { draft_order_type: 'random' }), row, '編輯：從每輪隨機改回蛇形要送')
  assert.deepEqual(omitUnchangedDraftOrderType({ draft_order_type: 'random' }, { draft_order_type: 'random' }), {}, '編輯：沒變不送')
  assert.equal(row.draft_order_type, 'snake', '不改原物件')
  assert.deepEqual(omitUnchangedDraftOrderType({ a: 1 }), { a: 1 })
})

test('設定鎖定：選秀順序一旦產生，順位方式鎖定；選秀後（含進行中）鎖定；選秀前沒有順序可改', () => {
  assert.ok(DRAFT_ORDER_LOCKED_KEYS.includes('Draft Order Type'))
  assert.ok(POST_DRAFT_LOCKED_FIELDS.some((f) => f.key === 'Draft Order Type' && f.label === '選秀順位方式'))
  const key = 'Draft Order Type'
  assert.equal(settingLockReason({ status: 'pre-draft', hasDraftOrder: false, key }), null)
  assert.equal(settingLockReason({ status: 'pre-draft', hasDraftOrder: true, key }), 'draft-order')
  assert.equal(settingLockReason({ status: 'drafting now', key }), 'post-draft')
  assert.equal(settingLockReason({ status: 'post-draft & pre-season', key }), 'post-draft')
  assert.equal(isSettingLocked({ status: 'in season', key }), true)
})

test('伺服器 PUT /api/league-settings：用 omitUnchangedDraftOrderType 包 formToRow（建立與編輯都是）', () => {
  const src = read('src/app/api/league-settings/route.js')
  assert.match(src, /\.\.\.omitUnchangedDraftOrderType\(formToRow\(settings\)\)/)
  assert.match(src, /omitUnchangedDraftOrderType\(formToRow\(settings\), currentSettings\)/)
})

test('通知：選秀順位調整用既有的「draft」種類（已登記、有個別開關），說明文字有提到', () => {
  const k = NOTIFICATION_KINDS.find((x) => x.id === 'draft')
  assert.ok(k && k.pref)
  assert.match(k.prefDesc, /調整選秀順位/)
  assert.match(k.guideDesc, /調整或重新亂排選秀順位/)
})

test('介面接線：設定頁在順序預覽放 DraftOrderEditor（只有主委／共同管理員且 pre-draft）、三種方式的說明、非蛇形的自動產生警告；選秀開始後不顯示編輯', () => {
  const page = read('src/app/league/[leagueId]/league_settings/page.js')
  assert.match(page, /canEdit=\{isAdminRole && leagueStatus === 'pre-draft'\}/)
  assert.match(page, /draftOrderBadge\(orderType\)/)
  assert.match(page, /orderType === 'linear'/)
  assert.match(page, /orderType === 'random'/)
  assert.match(page, /data-testid="draft-order-auto-warning"/)
  // 編輯器只出現在「還沒有人選過」的預覽區塊裡
  const previewAt = page.indexOf('data-testid="draft-order-preview"')
  const editorAt = page.indexOf('<DraftOrderEditor')
  const startedAt = page.indexOf('draftOrder.some(p => p.player_id) && (<>')
  assert.ok(previewAt > 0 && editorAt > previewAt && editorAt < startedAt)
  const editor = read('src/components/league/DraftOrderEditor.js')
  for (const id of ['draft-order-edit', 'draft-order-save', 'draft-order-cancel', 'draft-order-reshuffle', 'draft-order-reshuffle-confirm']) assert.ok(editor.includes(`data-testid="${id}"`), id)
  assert.match(editor, /beforeunload/)
  assert.doesNotMatch(editor, /window\.(alert|confirm|prompt)/)
  assert.match(editor, /type === 'random' && \(/, '只有每輪隨機才有「重新亂排」')
})

test('其他顯示處不再寫死「蛇形」：規則頁、歷史設定、歷史選秀結果都用順位方式', () => {
  assert.match(read('src/components/league/LeagueRulesSections.js'), /draftOrderLabel\(s\.draft_order_type\)/)
  assert.match(read('src/components/history/SettingsTab.js'), /col === 'draft_order_type'/)
  assert.match(read('src/components/history/DraftTab.js'), /draftOrderBadge\(state\.draft\.draft_order_type\)/)
  assert.match(read('src/lib/server/domains/standings/history.js'), /draft_order_type: settings\.draft_order_type \?\? null/)
})
