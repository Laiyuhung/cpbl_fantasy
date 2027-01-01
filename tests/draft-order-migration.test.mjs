import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { DRAFT_ORDER_TYPES } from '../src/lib/shared/draftSequence.js'
import { formToRow, rowToForm, defaultSettings, omitUnchangedDraftOrderType, SETTING_OPTIONS, LEAGUE_SETTINGS_FIELDS } from '../src/lib/shared/leagueSettingsSchema.js'
import { settingLockReason, isSettingLocked, DRAFT_ORDER_LOCKED_KEYS, POST_DRAFT_LOCKED_FIELDS } from '../src/lib/shared/leagueSettingsLock.js'
import { optionLabel, fieldLabel } from '../src/components/leagueForm/labels.js'
import { NOTIFICATION_KINDS } from '../src/lib/shared/notificationKinds.js'

// #503、#511：選秀順位方式（S型／順序／盟主決定）與選秀開始前調整順位的資料庫與設定。
//   這裡是「靜態」檢查（讀 SQL 文字與純函式）；函式本身的行為用 PGlite 在本機實跑過（PR 描述有指令與結果）。
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const MIG = read('supabase/migrations/20270172_draft_order_types.sql')
const ROLLBACK = read('supabase/rollbacks/rollback_draft_order_types.sql')
const ORIGINAL = read('supabase/migrations/20270126_draft_functions.sql')
const norm = (s) => s.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim()
const reorderBody = () => MIG.slice(MIG.indexOf('function public.draft_reorder('), MIG.indexOf('revoke all on function public.draft_init(uuid, int, uuid[], uuid[])'))

test('migration：欄位 draft_order_type 預設 snake、check 只允許三個值（與 JS 的 DRAFT_ORDER_TYPES 一致，沒有 random）、可重複執行', () => {
  assert.match(MIG, /add column if not exists draft_order_type text not null default 'snake'/)
  assert.match(MIG, /drop constraint if exists league_settings_draft_order_type_check/)
  const allowed = MIG.match(/check \(draft_order_type in \(([^)]*)\)\)/)[1].split(',').map((s) => s.trim().replace(/'/g, ''))
  assert.deepEqual(allowed, DRAFT_ORDER_TYPES)
  assert.deepEqual(allowed, ['snake', 'linear', 'commissioner'])
  assert.doesNotMatch(norm(MIG), /random/i, 'migration 不能再有 random（每輪隨機）')
  assert.match(MIG, /on conflict do nothing/)
})

test('migration：欄位 draft_order_decided_at timestamptz（可為 null、沒有預設值＝盟主還沒排）', () => {
  assert.match(MIG, /add column if not exists draft_order_decided_at timestamptz;/)
  assert.doesNotMatch(norm(MIG), /draft_order_decided_at timestamptz[^;]*(default|not null)/i)
})

test('migration：舊簽章先 drop（不留兩個同名函式）、新簽章第 4 個參數 default null、draft_reorder 只剩兩個參數、重新授權只給 service_role', () => {
  assert.match(MIG, /drop function if exists public\.draft_init\(uuid, integer, uuid\[\]\);/)
  assert.match(MIG, /drop function if exists public\.draft_reorder\(uuid, uuid\[\], uuid\[\]\);/, '第一版的三個參數 draft_reorder 若套用過要拿掉')
  assert.match(MIG, /function public\.draft_init\(p_league_id uuid, p_total_rounds int, p_manager_order uuid\[\], p_pick_sequence uuid\[\] default null\)/)
  assert.match(MIG, /function public\.draft_reorder\(p_league_id uuid, p_manager_order uuid\[\]\)\n/)
  assert.doesNotMatch(MIG, /function public\.draft_reorder\([^)]*p_pick_sequence/)
  assert.match(MIG, /revoke all on function public\.draft_init\(uuid, int, uuid\[\], uuid\[\]\) from public, anon, authenticated;/)
  assert.match(MIG, /grant execute on function public\.draft_init\(uuid, int, uuid\[\], uuid\[\]\) to service_role;/)
  assert.match(MIG, /revoke all on function public\.draft_reorder\(uuid, uuid\[\]\) from public, anon, authenticated;/)
  assert.match(MIG, /grant execute on function public\.draft_reorder\(uuid, uuid\[\]\) to service_role;/)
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

test('migration：draft_init 不給序列時的 S型公式與原本逐字相同（舊行為不變）；給序列時檢查長度、成員、每輪每人一次', () => {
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

test('migration：draft_init 產生順序時把 draft_order_decided_at 清成 null（重新產生視為盟主還沒排），在寫入籤表之後', () => {
  // 註解不算：用拿掉註解、空白壓平的文字比對（把整行改成註解的變異要被抓到）
  const body = norm(MIG.slice(MIG.indexOf('function public.draft_init('), MIG.indexOf('function public.draft_reorder(')))
  const clear = 'update league_settings set draft_order_decided_at = null where league_id = p_league_id;'
  assert.ok(body.includes(clear))
  assert.ok(body.indexOf(clear) > body.lastIndexOf('insert into draft_picks'), '清除要在籤表寫入成功之後（失敗整段回滾）')
  assert.ok(body.indexOf(clear) < body.indexOf("return jsonb_build_object('ok', true"))
})

test('migration：draft_reorder 的條件（pre-draft、已產生、沒有人被選走、成員相同）與 deadline 不動', () => {
  const body = reorderBody()
  assert.match(body, /v_status is distinct from 'pre-draft'/)
  assert.match(body, /'code', 'NOT_PRE_DRAFT'/)
  assert.match(body, /'code', 'NO_ORDER'/)
  assert.match(body, /player_id is not null/)
  assert.match(body, /'code', 'DRAFT_STARTED'/)
  assert.match(body, /select array_agg\(manager_id order by manager_id\) into v_members from league_members/)
  assert.doesNotMatch(body, /deadline/, 'draft_reorder 不動 deadline（第 1 順位時限與誰排第 1 無關）')
  assert.doesNotMatch(norm(body), /random|p_pick_sequence/i, '沒有每輪隨機與整份取代（重新亂排）')
})

test('migration：draft_reorder 其他輪的規則——順序每輪同一順序；S型與盟主決定依S型連動', () => {
  const body = reorderBody()
  assert.match(body, /when v_type = 'linear' then\s+p_manager_order\[\(\(dp\.pick_number - 1\) % v_teams\) \+ 1\]/)
  assert.match(body, /else\s+p_manager_order\[case when dp\.round_number % 2 = 0 then v_teams - \(\(dp\.pick_number - 1\) % v_teams\) else \(\(dp\.pick_number - 1\) % v_teams\) \+ 1 end\]/)
})

test('migration：draft_reorder 成功才把 draft_order_decided_at 設成現在（在更新籤表之後、同一個函式＝同一個交易；失敗路徑都在它之前 return）', () => {
  const body = norm(reorderBody())
  const setNow = 'update league_settings set draft_order_decided_at = now() where league_id = p_league_id;'
  assert.ok(body.includes(setNow), '要有這一行真正的 SQL（不是註解）')
  assert.ok(body.indexOf(setNow) > body.indexOf('update draft_picks dp'), '籤表更新之後才設')
  assert.ok(body.indexOf(setNow) < body.indexOf("return jsonb_build_object('ok', true"))
  // 每個 'ok', false 的 return 都在設定之前（驗證失敗不會設到）
  const lastFailure = body.lastIndexOf("jsonb_build_object('ok', false")
  assert.ok(lastFailure < body.indexOf(setNow), '驗證失敗不會設到 decided_at')
  assert.equal((norm(MIG).match(/draft_order_decided_at = now\(\)/g) || []).length, 1, '只有 draft_reorder 會設成現在')
})

test('rollback：先拿掉新函式、還原三個參數的 draft_init（本體與原本相同）、授權只給 service_role、再刪兩個欄位與 check 與登記，可重複執行', () => {
  assert.ok(ROLLBACK.indexOf('drop function if exists public.draft_reorder') < ROLLBACK.indexOf('alter table public.league_settings drop column'))
  assert.match(ROLLBACK, /drop function if exists public\.draft_reorder\(uuid, uuid\[\]\);/)
  assert.match(ROLLBACK, /drop function if exists public\.draft_reorder\(uuid, uuid\[\], uuid\[\]\);/)
  assert.match(ROLLBACK, /drop function if exists public\.draft_init\(uuid, integer, uuid\[\], uuid\[\]\);/)
  assert.match(ROLLBACK, /drop function if exists public\.draft_init\(uuid, integer, uuid\[\]\);/)
  assert.match(ROLLBACK, /drop constraint if exists league_settings_draft_order_type_check/)
  assert.match(ROLLBACK, /drop column if exists draft_order_type;/)
  assert.match(ROLLBACK, /drop column if exists draft_order_decided_at;/)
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
test('設定：Draft Order Type 的欄位、預設值、選項、顯示名稱（S型／順序／盟主決定）', () => {
  assert.equal(defaultSettings().general['Draft Order Type'], 'snake')
  assert.deepEqual(SETTING_OPTIONS['Draft Order Type'], DRAFT_ORDER_TYPES)
  const field = LEAGUE_SETTINGS_FIELDS.find((f) => f.label === 'Draft Order Type')
  assert.equal(field.column, 'draft_order_type')
  assert.equal(fieldLabel('Draft Order Type'), '選秀順位方式')
  assert.deepEqual(DRAFT_ORDER_TYPES.map((t) => optionLabel('Draft Order Type', t)), ['S型', '順序', '盟主決定'])
})

test('設定：draft_order_decided_at 由伺服器維護，不是使用者填的設定欄位（表單、建立、編輯都寫不進去）', () => {
  assert.ok(!LEAGUE_SETTINGS_FIELDS.some((f) => f.column === 'draft_order_decided_at'), '設定欄位清單沒有它')
  const f = defaultSettings({ startScoring: '2027.3.27', playoffsStart: '2027.8.28', leagueName: 'L' })
  // 即使有人在表單設定物件裡塞了這個欄位或對應的標籤，formToRow 也不會輸出它
  f.general['Draft Order Decided At'] = '2027-01-01T00:00:00Z'
  f.general.draft_order_decided_at = '2027-01-01T00:00:00Z'
  f.draft_order_decided_at = '2027-01-01T00:00:00Z'
  const row = formToRow(f)
  assert.ok(!('draft_order_decided_at' in row))
  assert.ok(!('draft_order_decided_at' in omitUnchangedDraftOrderType(row, { draft_order_type: 'snake', draft_order_decided_at: '2027-02-02T00:00:00Z' })))
  // 讀回表單時也不會帶進表單設定（不會被編輯頁原樣送回去）
  const form = rowToForm({ draft_order_type: 'commissioner', draft_order_decided_at: '2027-02-02T00:00:00Z' }, defaultSettings(), { keepDates: true })
  assert.ok(!JSON.stringify(form).includes('2027-02-02'))
  // 設定鎖定的清單也沒有它（不是使用者可改的欄位）
  assert.ok(!POST_DRAFT_LOCKED_FIELDS.some((x) => /decided/i.test(x.key)))
  // 網站的 API 路由完全沒有寫到這個欄位：只有資料庫函式 draft_init／draft_reorder 會寫
  for (const route of ['src/app/api/league-settings/route.js', 'src/app/api/league/[leagueId]/draft/order/route.js', 'src/app/api/league/[leagueId]/draft/init/route.js']) {
    assert.ok(!read(route).includes('draft_order_decided_at'), route)
  }
  const writers = readdirSync(new URL('../supabase/migrations/', import.meta.url)).filter((f) => f >= '20270172' && read(`supabase/migrations/${f}`).includes('draft_order_decided_at'))
  // 20270172 建立欄位並由 draft_init／draft_reorder 寫入；20270173（#521）把 draft_reorder 改成回傳 changed／saved_at，儲存時間改用 clock_timestamp()；
  // 20270174（#511、#519）：自動產生籤表與重置選秀也把它清成 null（都是資料庫函式，網站程式不寫）
  // 20270176（#532）：auto_generate_draft_picks 的新定義沿用 20270174 的本體（同樣把它清成 null），只多了先刪殘留 Waiver
  // 20270178（#503 P2）：draft_init、draft_reorder、auto_generate_draft_picks 的新定義（取鎖順序與手動登錄防線），寫入方式不變
  // 20270180（#503 P3）：開始登錄與放棄草稿把它清成 null（與 draft_init 相同；都是資料庫函式）
  // 20270183（#511）：draft_reorder_rounds（盟主決定自訂每一輪）成功後設定它，與 draft_reorder 相同
  assert.deepEqual(writers, ['20270172_draft_order_types.sql', '20270173_draft_reorder_changed.sql', '20270174_auto_generate_order_type.sql', '20270176_auto_generate_clear_stale_waiver.sql', '20270178_manual_draft_settings.sql', '20270180_offline_draft_functions.sql', '20270183_draft_reorder_rounds.sql'])
})

test('formToRow／rowToForm：線上即時選秀與手動登錄才存順位方式（#503 P2），其他選秀方式一律 snake；舊資料（沒有欄位、null、已移除的 random）讀成 snake', () => {
  const f = defaultSettings({ startScoring: '2027.3.27', playoffsStart: '2027.8.28', leagueName: 'L' })
  for (const t of DRAFT_ORDER_TYPES) { f.general['Draft Order Type'] = t; assert.equal(formToRow(f).draft_order_type, t) }
  f.general['Draft Order Type'] = 'linear'; f.general['Draft Type'] = 'Manual Entry'
  assert.equal(formToRow(f).draft_order_type, 'linear', '手動登錄也用順位方式決定第 1 輪順序（設計文件 2.2）')
  f.general['Draft Order Type'] = 'commissioner'; f.general['Draft Type'] = 'Snake Draft'
  assert.equal(formToRow(f).draft_order_type, 'snake')
  f.general['Draft Order Type'] = 'zigzag'; f.general['Draft Type'] = 'Live Draft'
  assert.equal(formToRow(f).draft_order_type, 'snake', '亂值當S型，不會寫進資料庫讓 check 擋下整筆設定')
  f.general['Draft Order Type'] = 'random'
  assert.equal(formToRow(f).draft_order_type, 'snake', '已經移除的每輪隨機也當S型')
  for (const row of [{}, { draft_order_type: null }, { draft_order_type: undefined }, { draft_order_type: 'random' }]) assert.equal(rowToForm(row, defaultSettings(), { keepDates: true }).general['Draft Order Type'], 'snake')
  assert.equal(rowToForm({ draft_order_type: 'linear' }, defaultSettings(), { keepDates: true }).general['Draft Order Type'], 'linear')
  assert.equal(rowToForm({ draft_order_type: 'commissioner' }, defaultSettings(), { keepDates: true }).general['Draft Order Type'], 'commissioner')
})

test('omitUnchangedDraftOrderType：沒有改變就不送（欄位還沒建也能建立／編輯S型聯盟）；改變才送', () => {
  const row = { league_name: 'L', draft_order_type: 'snake' }
  assert.deepEqual(omitUnchangedDraftOrderType(row), { league_name: 'L' }, '建立：預設S型不送')
  assert.deepEqual(omitUnchangedDraftOrderType({ ...row, draft_order_type: 'linear' }), { league_name: 'L', draft_order_type: 'linear' }, '建立：非S型要送')
  assert.deepEqual(omitUnchangedDraftOrderType({ ...row, draft_order_type: 'commissioner' }), { league_name: 'L', draft_order_type: 'commissioner' }, '建立：盟主決定要送')
  assert.deepEqual(omitUnchangedDraftOrderType(row, { draft_order_type: 'snake' }), { league_name: 'L' }, '編輯：沒變不送')
  assert.deepEqual(omitUnchangedDraftOrderType(row, {}), { league_name: 'L' }, '編輯：舊資料沒有欄位＝S型，沒變不送')
  assert.deepEqual(omitUnchangedDraftOrderType(row, { draft_order_type: 'commissioner' }), row, '編輯：從盟主決定改回S型要送')
  assert.deepEqual(omitUnchangedDraftOrderType({ draft_order_type: 'commissioner' }, { draft_order_type: 'commissioner' }), {}, '編輯：沒變不送')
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
  // #503 P2：外面再包一層 omitUnchangedManualDraftDeadline（同樣是 migration 還沒套用時的相容處理）
  assert.match(src, /\.\.\.omitUnchangedManualDraftDeadline\(omitUnchangedDraftOrderType\(formToRow\(settings\)\)\)/)
  assert.match(src, /omitUnchangedManualDraftDeadline\(omitUnchangedDraftOrderType\(formToRow\(settings\), currentSettings\), currentSettings\)/)
})

test('通知：選秀順位調整用既有的「draft」種類（已登記、有個別開關），說明文字有提到，沒有重新亂排', () => {
  const k = NOTIFICATION_KINDS.find((x) => x.id === 'draft')
  assert.ok(k && k.pref)
  assert.match(k.prefDesc, /調整選秀順位/)
  assert.match(k.guideDesc, /調整選秀順位/)
  assert.doesNotMatch(`${k.prefDesc}${k.guideDesc}`, /重新亂排/)
})

test('介面接線：設定頁在順序預覽放 DraftOrderEditor（只有主委／共同管理員且 pre-draft）、三種方式的說明與盟主決定的狀態、自動產生警告；選秀開始後不顯示編輯；沒有重新亂排', () => {
  const page = read('src/app/league/[leagueId]/league_settings/page.js')
  assert.match(page, /canEdit=\{isAdminRole && leagueStatus === 'pre-draft'\}/)
  assert.match(page, /decided=\{orderDecided\}/)
  assert.match(page, /draftOrderBadge\(orderType\)/)
  assert.match(page, /orderType === 'linear'/)
  assert.match(page, /orderType === 'commissioner'/)
  assert.doesNotMatch(page, /orderType === 'random'/)
  assert.match(page, /isOrderDecided\(leagueSettings\.draft_order_decided_at\)/)
  assert.match(page, /COMMISSIONER_DECIDED_TEXT/)
  assert.match(page, /COMMISSIONER_UNDECIDED_TEXT/)
  assert.match(page, /data-testid="draft-order-decided"/)
  assert.match(page, /data-testid="draft-order-auto-note"/)
  // 儲存順位成功＝盟主已排、重新產生順序＝還沒排（與資料庫函式一致，不用重新整理就更新狀態）
  assert.match(page, /draft_order_decided_at: new Date\(\)\.toISOString\(\)/)
  assert.match(page, /await initDraft\(leagueId, managerId\);\n\s*setLeagueSettings\(\(cur\) => \(cur \? \{ \.\.\.cur, draft_order_decided_at: null \} : cur\)\)/)
  // 編輯器只出現在「還沒有人選過」的預覽區塊裡
  const previewAt = page.indexOf('data-testid="draft-order-preview"')
  const editorAt = page.indexOf('<DraftOrderEditor')
  const startedAt = page.indexOf('draftOrder.some(p => p.player_id) && (<>')
  assert.ok(previewAt > 0 && editorAt > previewAt && editorAt < startedAt)
  const editor = read('src/components/league/DraftOrderEditor.js')
  for (const id of ['draft-order-edit', 'draft-order-save', 'draft-order-cancel']) assert.ok(editor.includes(`data-testid="${id}"`), id)
  assert.match(editor, /beforeunload/)
  assert.doesNotMatch(editor, /window\.(alert|confirm|prompt)/)
  assert.doesNotMatch(editor, /reshuffle|重新亂排|random/, '重新亂排已移除')
})

test('用字：這個功能新增的畫面文字只用「S型／順序／盟主決定」，不出現蛇形、蛇行、S 型（有空格）、線性、每輪隨機', () => {
  for (const f of ['src/lib/shared/draftSequence.js', 'src/components/league/DraftOrderEditor.js']) {
    const text = read(f).split('\n').filter((l) => !l.trim().startsWith('//') && !l.trim().startsWith('*') && !l.trim().startsWith('/*')).join('\n')
    assert.doesNotMatch(text, /蛇形|蛇行|S 型|線性|每輪隨機|重新亂排/, f)
  }
  const page = read('src/app/league/[leagueId]/league_settings/page.js')
  const orderBlock = page.slice(page.indexOf("orderType === 'linear' ?"), page.indexOf('<DraftOrderEditor'))
  assert.doesNotMatch(orderBlock, /蛇形|蛇行|S 型|線性|每輪隨機/)
  assert.match(read('src/components/leagueForm/labels.js'), /'Draft Order Type': \{ label: '選秀順位方式', hint: 'S型：/)
})

test('其他顯示處不再寫死順位方式：規則頁、歷史設定、歷史選秀結果都用順位方式', () => {
  assert.match(read('src/components/league/LeagueRulesSections.js'), /draftOrderLabel\(s\.draft_order_type\)/)
  assert.match(read('src/components/history/SettingsTab.js'), /col === 'draft_order_type'/)
  assert.match(read('src/components/history/DraftTab.js'), /draftOrderBadge\(state\.draft\.draft_order_type\)/)
  assert.match(read('src/lib/server/domains/standings/history.js'), /draft_order_type: settings\.draft_order_type \?\? null/)
})
