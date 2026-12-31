import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DRAFT_AUTO_GENERATE_NOTES, DRAFT_ORDER_TYPES } from '../src/lib/shared/draftSequence.js'
import { GUIDE_FACTS } from '../src/lib/shared/guideContent.js'

// #511（自動產生籤表依順位方式、基準順序改隨機）與 #519 第 2 項（重置選秀時清 draft_order_decided_at）。
//   這裡是「靜態」檢查（讀 SQL 與原始碼文字）；函式的行為（S型偶數輪反序、已選過的聯盟不重置等）由 tests/auto-generate-behavior.test.mjs 用 PGlite 實跑（#526）。
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const read = (f) => readFileSync(join(ROOT, f), 'utf8').replace(/\r\n/g, '\n')
const MIG = read('supabase/migrations/20270174_auto_generate_order_type.sql')
const ROLLBACK = read('supabase/rollbacks/rollback_auto_generate_order_type.sql')
const stripComments = (s) => s.replace(/--[^\n]*/g, '')
const fnBody = (src, name) => {
  const start = src.search(new RegExp(`CREATE OR REPLACE FUNCTION public\\.${name}\\(`, 'i'))
  assert.ok(start >= 0, `找不到 ${name}`)
  const rest = src.slice(start)
  const open = rest.indexOf('$function$')
  const close = rest.indexOf('$function$', open + 10)
  return { header: rest.slice(0, open), body: rest.slice(open + 10, close) }
}
const AUTO = fnBody(MIG, 'auto_generate_draft_picks')
const RESET = fnBody(MIG, 'fn_reset_failed_drafts')
const AUTO_OLD = fnBody(ROLLBACK, 'auto_generate_draft_picks')
const RESET_OLD = fnBody(ROLLBACK, 'fn_reset_failed_drafts')

test('migration 前置：沒套用 20270172（欄位不存在）就明確報錯，不會留下壞掉的函式', () => {
  const guard = MIG.slice(0, MIG.indexOf('CREATE OR REPLACE FUNCTION public.auto_generate_draft_picks('))
  assert.match(guard, /column_name = 'draft_order_decided_at'/)
  assert.match(guard, /column_name = 'draft_order_type'/)
  assert.match(guard, /raise exception '請先套用 20270172_draft_order_types\.sql/)
})

test('auto_generate_draft_picks：依順位方式（linear 每輪同一順序；snake 與 commissioner 都是 S型）、基準順序隨機、不再依 joined_at', () => {
  const code = stripComments(AUTO.body)
  assert.match(code, /COALESCE\(ls\.draft_order_type, 'snake'\) AS draft_order_type/, '讀聯盟的順位方式（沒有值當 snake）')
  assert.match(code, /target_league\.draft_order_type = 'linear' OR r % 2 <> 0/, 'linear 每輪正序；其他方式奇數輪正序、偶數輪反序')
  assert.doesNotMatch(code, /'commissioner'/, '自動路徑沒有 commissioner 的特別處理：盟主還沒排＝預設 S型')
  assert.match(code, /ARRAY_AGG\(manager_id ORDER BY random\(\)\)/, '第 1 輪基準順序用 random() 洗牌（洗牌只限這條自動路徑）')
  assert.doesNotMatch(code, /joined_at/, '不再依加入聯盟的先後排列')
  // 沒有 commissioner／linear 以外的值能進來：check 約束在 20270172
  assert.deepEqual(DRAFT_ORDER_TYPES, ['snake', 'linear', 'commissioner'])
})

test('auto_generate_draft_picks：產生時把 draft_order_decided_at 清成 null；Waiver 初始順位依本次第 1 輪順序倒反；既有條件保留', () => {
  const code = stripComments(AUTO.body)
  assert.match(code, /UPDATE league_settings\s+SET draft_order_decided_at = NULL\s+WHERE league_id = target_league\.league_id;/)
  assert.match(code, /manager_ids\[t\],\s*\(team_count - t \+ 1\)/, 'Waiver：第 t 順位 → rank N-t+1，manager_ids 就是第 1 輪順序')
  assert.match(code, /live_draft_time <= \(NOW\(\) \+ INTERVAL '12 hours'\)/)
  assert.match(code, /live_draft_time > NOW\(\)/)
  assert.match(code, /JOIN league_finalized_status/)
  assert.match(code, /NOT EXISTS \(\s*SELECT 1 FROM draft_picks dp WHERE dp\.league_id = ls\.league_id\s*\)/, '已有籤表的聯盟不重複產生')
  assert.match(code, /UPDATE league_statuses\s+SET status = 'pre-draft'/)
  assert.match(code, /SET deadline = deadline_calc/)
})

test('auto_generate_draft_picks：security definer 與 search_path 保留（create or replace 會重設 config）、授權不動', () => {
  assert.match(AUTO.header, /SECURITY DEFINER/)
  assert.match(AUTO.header, /SET search_path TO 'public', 'pg_temp'/)
  assert.equal(AUTO.header.replace(/\s+/g, ' ').trim(), AUTO_OLD.header.replace(/\s+/g, ' ').trim(), '函式標頭（含 config）與正式庫原本的完全相同')
  const code = stripComments(MIG)
  assert.doesNotMatch(code, /\bgrant\b|\brevoke\b/i, '這支 migration 不改授權（create or replace 保留既有授權）')
})

test('fn_reset_failed_drafts：重置時同一個 UPDATE 清掉 draft_order_decided_at；其他行為（security invoker、沒有 config）不變', () => {
  const code = stripComments(RESET.body)
  assert.match(code, /UPDATE public\.league_settings\s+SET live_draft_time = NULL,\s*draft_order_decided_at = NULL\s+WHERE league_id = _target\.league_id;/)
  assert.match(code, /DELETE FROM public\.draft_picks WHERE league_id = _target\.league_id;/)
  assert.doesNotMatch(RESET.header, /SECURITY DEFINER|SET search_path/i, '與正式庫相同：security invoker、沒有 config')
  assert.equal(RESET.header.replace(/\s+/g, ' ').trim(), RESET_OLD.header.replace(/\s+/g, ' ').trim())
})

test('#519 第 2 項守門：全專案會刪除 draft_picks 的 SQL 路徑只有 fn_reset_failed_drafts，而且它清掉 draft_order_decided_at；網站程式沒有任何刪除路徑', () => {
  // 最新一版 fn_reset_failed_drafts（migrations 依檔名排序，最後一個重新定義它的檔案）必須清 decided_at
  const dir = join(ROOT, 'supabase/migrations')
  const defining = readdirSync(dir).sort().filter((f) => /CREATE OR REPLACE FUNCTION public\.fn_reset_failed_drafts\(/i.test(readFileSync(join(dir, f), 'utf8')))
  assert.equal(defining.at(-1), '20270174_auto_generate_order_type.sql')
  // migrations 裡刪除 draft_picks 的位置：只能出現在重置函式（新增別的刪除路徑時，這個測試會要求同時處理 decided_at）
  const deleters = []
  for (const f of readdirSync(dir).sort()) {
    const text = stripComments(readFileSync(join(dir, f), 'utf8'))
    if (/delete\s+from\s+(public\.)?draft_picks\b/i.test(text)) deleters.push(f)
  }
  // 20270180（#503 P3 手動登錄）：送出時刪空籤表再一次寫入完整籤表（順序不變、選秀同時完成）；放棄草稿時刪空籤表，並清掉 decided_at
  assert.deepEqual(deleters, ['20270174_auto_generate_order_type.sql', '20270180_offline_draft_functions.sql'], `新的 migration 刪除了 draft_picks：${deleters.join(', ')}；請一併清掉 league_settings.draft_order_decided_at，並更新這個測試`)
  {
    const off = stripComments(readFileSync(join(dir, '20270180_offline_draft_functions.sql'), 'utf8').replace(/\r\n/g, '\n'))
    const discard = off.slice(off.indexOf('function public.offline_draft_discard('), off.indexOf('$$;', off.indexOf('function public.offline_draft_discard(')))
    assert.match(discard, /delete from draft_picks where league_id = p_league_id;[\s\S]*update league_settings set draft_order_decided_at = null where league_id = p_league_id;/)
    const submit = off.slice(off.indexOf('function public.offline_draft_submit('), off.indexOf('$$;', off.indexOf('function public.offline_draft_submit(')))
    assert.match(submit, /delete from draft_picks where league_id = p_league_id;\n  insert into draft_picks/)
  }
  // 網站程式（src）沒有刪除 draft_picks 的路徑
  const hits = []
  const walk = (d) => {
    for (const ent of readdirSync(join(ROOT, d), { withFileTypes: true })) {
      const rel = `${d}/${ent.name}`
      if (ent.isDirectory()) walk(rel)
      else if (/\.(js|mjs|jsx|ts|tsx)$/.test(ent.name)) {
        const t = stripComments(read(rel))
        if (/from\(\s*['"]draft_picks['"]\s*\)\s*\.\s*delete\s*\(/.test(t)) hits.push(rel)
      }
    }
  }
  walk('src')
  assert.deepEqual(hits, [], `src 裡有刪除 draft_picks 的程式：${hits.join(', ')}`)
})

test('rollback：兩個函式還原成正式庫原本的定義（依 joined_at、不讀順位方式、不清 decided_at），刪除登記，可重複執行', () => {
  const autoCode = stripComments(AUTO_OLD.body)
  assert.match(autoCode, /ARRAY_AGG\(manager_id ORDER BY joined_at ASC\)/)
  assert.doesNotMatch(autoCode, /draft_order_type|draft_order_decided_at|random\(\)/)
  assert.doesNotMatch(stripComments(RESET_OLD.body), /draft_order_decided_at/)
  assert.match(ROLLBACK, /delete from public\.schema_migrations where version = '20270174_auto_generate_order_type'/)
  assert.match(ROLLBACK, /notify pgrst, 'reload schema'/)
  assert.doesNotMatch(stripComments(ROLLBACK), /drop (column|function|constraint)/i, 'rollback 不動 20270172 的欄位與函式')
  assert.match(MIG, /notify pgrst, 'reload schema'/)
  assert.match(MIG, /insert into public\.schema_migrations \(version\) values \('20270174_auto_generate_order_type'\) on conflict do nothing/)
})

test('文字：設定頁的自動產生說明依新行為（所有順位方式、不再說「依加入先後」「一律S型」）；教學與 FUNCTIONS.md 同步；用字只有 S型／順序／盟主決定', () => {
  assert.deepEqual(Object.keys(DRAFT_AUTO_GENERATE_NOTES).sort(), [...DRAFT_ORDER_TYPES].sort(), '每一種順位方式都有說明')
  for (const [type, text] of Object.entries(DRAFT_AUTO_GENERATE_NOTES)) {
    assert.match(text, /選秀開始前 12 小時若還沒產生順序/, type)
    assert.match(text, /第 1 輪的順序是隨機的/, type)
    assert.doesNotMatch(text, /依加入先後|加入順序|一律|蛇形|蛇行|S 型/, `${type}：不能是舊說法或舊用字`)
  }
  assert.match(DRAFT_AUTO_GENERATE_NOTES.commissioner, /盟主還沒排序時預設用S型/)
  assert.match(DRAFT_AUTO_GENERATE_NOTES.commissioner, /盟主仍可以在選秀開始前調整第 1 輪的順序/)
  assert.match(DRAFT_AUTO_GENERATE_NOTES.linear, /之後每一輪都照同一個順序/)
  assert.match(DRAFT_AUTO_GENERATE_NOTES.snake, /依S型/)
  assert.equal(GUIDE_FACTS.draftAutoGenerateHours, 12, '說明裡的 12 小時對照教學事實與資料庫函式的視窗')

  const page = read('src/app/league/[leagueId]/league_settings/page.js')
  assert.match(page, /DRAFT_AUTO_GENERATE_NOTES\[orderType\]/)
  assert.match(page, /data-testid="draft-order-auto-note"/)
  assert.doesNotMatch(page, /draft-order-auto-warning|依加入先後|目前依加入|一律是S型/)
  assert.doesNotMatch(page, /每一輪都照同一個順序（順序）/, '括號重複的舊文字（#519 第 5 項）')

  const guide = read('src/lib/shared/guideContent.js')
  assert.match(guide, /自動產生會照聯盟設定的選秀順位方式（S型、順序、盟主決定），第 1 輪的順序是隨機的，不再依加入先後/)
  assert.match(guide, /順位方式是盟主決定、而盟主還沒排序時，預設用S型/)
  assert.doesNotMatch(guide, /依加入聯盟的先後排列/)

  const fns = read('supabase/FUNCTIONS.md')
  assert.doesNotMatch(fns, /一律 snake、依加入先後|不會照 league_settings\.draft_order_type/)
  assert.match(fns, /auto_generate_draft_picks.*依 league_settings\.draft_order_type.*order by random\(\)/)
  assert.match(fns, /fn_reset_failed_drafts.*draft_order_decided_at 清成 null/)
})
