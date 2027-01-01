import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { RATING_DEFAULTS, TIERS } from '../src/lib/shared/rating.js'
import {
  LEADERBOARD_MIN_GAMES, LEADERBOARD_PAGE_SIZE_DEFAULT, LEADERBOARD_PAGE_SIZE_MAX, LEADERBOARD_TIER_KEYS,
  percentileOf, rankEligible, parseLeaderboardQuery, selectPage, buildMe, correctedPage,
} from '../src/lib/shared/ratingLeaderboard.js'
import { classContrast } from '../src/lib/shared/ratingTiers.js'

// 全站積分排行的純函式與接線（#484 PR 7）。只用 ZZ 假資料，不碰資料庫。
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const row = (n, rating, games = 12, extra = {}) => ({ manager_id: id(n), rating, games, last_batch_date: '2027-04-11', ...extra })

test('門檻不寫死：上榜場數取自 rating.js 的 leaderboardMinGames（1）；0 場不上榜、1 場上榜；與 K 用的 provisionalGames 無關', () => {
  assert.equal(LEADERBOARD_MIN_GAMES, RATING_DEFAULTS.leaderboardMinGames)
  assert.equal(LEADERBOARD_MIN_GAMES, 1)
  assert.notEqual(LEADERBOARD_MIN_GAMES, RATING_DEFAULTS.provisionalGames)
  const { total, ranked } = rankEligible([row(1, 500, LEADERBOARD_MIN_GAMES - 1), row(2, 500, LEADERBOARD_MIN_GAMES)])
  assert.equal(total, 1)
  assert.equal(ranked[0].manager_id, id(2))
})

test('可篩選的等級就是 TIERS（沒有定位中）；每頁預設 50、最多 100', () => {
  assert.deepEqual(LEADERBOARD_TIER_KEYS, TIERS.map((t) => t.key))
  assert.equal(LEADERBOARD_TIER_KEYS.includes('provisional'), false)
  assert.equal(LEADERBOARD_PAGE_SIZE_DEFAULT, 50)
  assert.equal(LEADERBOARD_PAGE_SIZE_MAX, 100)
})

test('前 N%：名次 ÷ 人數、無條件進位、最少 1；用整數運算（浮點的 7÷100×100 會變 7.000000000000001 而多進 1）', () => {
  assert.equal(percentileOf(1, 1), 100) // 只有一個人：第 1 名也是最後 1 名，前 100%
  assert.equal(percentileOf(1, 3), 34)
  assert.equal(percentileOf(2, 3), 67)
  assert.equal(percentileOf(3, 3), 100)
  assert.equal(percentileOf(7, 100), 7)
  assert.equal(percentileOf(29, 100), 29)
  assert.equal(percentileOf(1, 1000), 1)
  assert.equal(percentileOf(50, 100), 50)
  for (const r of [0, -1, NaN, null, undefined, 'x']) assert.equal(percentileOf(r, 10), null)
  for (const n of [0, -1, NaN, null, undefined]) assert.equal(percentileOf(1, n), null)
})

test('排名：分數由高到低、同分並列（1、2、2、4）、同分依場數多、再依 id；以小數 2 位判斷同分', () => {
  const { ranked } = rankEligible([
    row(1, 600, 12), row(2, 550.004, 12), row(3, 550.001, 15), row(4, 540, 12), row(5, 550.0049, 11),
  ])
  // 550.004、550.001、550.0049 四捨五入後都是 550.00 → 並列；其中場數多的排前面
  assert.deepEqual(ranked.map((p) => [p.manager_id, p.rank]), [
    [id(1), 1], [id(3), 2], [id(2), 2], [id(5), 2], [id(4), 5],
  ])
  assert.deepEqual(ranked.map((p) => p.rating), [600, 550, 550, 550, 540])
})

test('隱藏的玩家：仍計入名次與人數，只是標記 hidden（列表由 selectPage 排除）', () => {
  const { total, ranked } = rankEligible([row(1, 600), row(2, 580), row(3, 560)], { hiddenIds: new Set([id(2)]) })
  assert.equal(total, 3)
  assert.deepEqual(ranked.map((p) => [p.manager_id, p.rank, p.hidden]), [[id(1), 1, false], [id(2), 2, true], [id(3), 3, false]])
  // 陣列也可以
  assert.equal(rankEligible([row(1, 600)], { hiddenIds: [id(1)] }).ranked[0].hidden, true)
})

test('等級用原始積分判定（549.998 是白銀，不能先四捨五入成 550.00 變黃金）；顯示的 rating 才是 2 位小數', () => {
  const { ranked } = rankEligible([row(1, 549.998), row(2, 550), row(3, 649.998), row(4, 749.998), row(5, 450), row(6, 449.999)])
  const byId = Object.fromEntries(ranked.map((p) => [p.manager_id, p]))
  assert.equal(byId[id(1)].tier, 'silver')
  assert.equal(byId[id(1)].rating, 550)
  assert.equal(byId[id(2)].tier, 'gold')
  assert.equal(byId[id(3)].tier, 'gold')
  assert.equal(byId[id(4)].tier, 'platinum')
  assert.equal(byId[id(5)].tier, 'silver')
  assert.equal(byId[id(6)].tier, 'bronze')
})

test('異常積分（NaN、字串、物件、null）視為 500 分，不丟例外、不把人從榜單藏起來；數字字串照算', () => {
  const rows = [row(1, 'abc'), row(2, null), row(3, {}), row(4, '612.5'), row(5, NaN), row(6, Infinity)]
  const { ranked, total } = rankEligible(rows)
  assert.equal(total, 6)
  const byId = Object.fromEntries(ranked.map((p) => [p.manager_id, p.rating]))
  assert.equal(byId[id(4)], 612.5)
  for (const n of [1, 2, 3, 5, 6]) assert.equal(byId[id(n)], 500)
})

test('壞輸入不丟例外：null、沒有 manager_id、games 不是數字', () => {
  assert.deepEqual(rankEligible(null), { total: 0, ranked: [] })
  assert.deepEqual(rankEligible([null, {}, { manager_id: null, rating: 600, games: 20 }, { manager_id: id(1), rating: 600, games: 'x' }]), { total: 0, ranked: [] })
})

test('查詢參數：預設、邊界、不合法丟 RangeError；tier 只接受五個等級（不接受 provisional）', () => {
  assert.deepEqual(parseLeaderboardQuery({}), { page: 1, pageSize: 50, tier: null })
  assert.deepEqual(parseLeaderboardQuery({ tier: 'all' }), { page: 1, pageSize: 50, tier: null })
  assert.deepEqual(parseLeaderboardQuery({ tier: 'gold', page: '3', pageSize: '100' }), { page: 3, pageSize: 100, tier: 'gold' })
  assert.deepEqual(parseLeaderboardQuery({ page: '', pageSize: '', tier: '' }), { page: 1, pageSize: 50, tier: null })
  for (const bad of [{ page: '0' }, { page: '-1' }, { page: '1.5' }, { page: 'x' }, { pageSize: '0' }, { pageSize: '101' }, { pageSize: '1e3' }, { tier: 'provisional' }, { tier: 'GOLD' }, { tier: 'zzz' }]) {
    assert.throws(() => parseLeaderboardQuery(bad), RangeError, JSON.stringify(bad))
  }
})

test('一頁：隱藏者不在列表、名次不重新編號（會跳號）；等級篩選保留全站名次；分頁邊界', () => {
  const rows = []
  for (let i = 1; i <= 7; i++) rows.push(row(i, 700 - i * 10)) // 690、680… 都是 gold 以上
  rows.push(row(8, 400)) // bronze
  const { ranked } = rankEligible(rows, { hiddenIds: [id(2)] })
  const all = selectPage(ranked, { page: 1, pageSize: 50 })
  assert.equal(all.listTotal, 7) // 8 位上榜，1 位隱藏
  assert.deepEqual(all.rows.map((p) => p.rank), [1, 3, 4, 5, 6, 7, 8]) // 2 號被隱藏：名次跳號
  const bronze = selectPage(ranked, { tier: 'bronze', page: 1, pageSize: 50 })
  assert.deepEqual(bronze.rows.map((p) => [p.manager_id, p.rank]), [[id(8), 8]]) // 篩選後仍是全站名次 8，不是 1
  const p1 = selectPage(ranked, { page: 1, pageSize: 3 })
  const p3 = selectPage(ranked, { page: 3, pageSize: 3 })
  const p4 = selectPage(ranked, { page: 4, pageSize: 3 })
  assert.deepEqual([p1.rows.length, p1.pages, p1.hasMore], [3, 3, true])
  assert.deepEqual([p3.rows.length, p3.hasMore], [1, false])
  assert.deepEqual([p4.rows.length, p4.hasMore], [0, false])
  assert.equal(selectPage([], {}).pages, 1)
  assert.equal(selectPage(null, {}).listTotal, 0)
})

test('換頁修正：要求的頁超過總頁數就回最後一頁；有效的頁不換；不合法的頁回第 1 頁', () => {
  assert.equal(correctedPage(2, { pages: 1 }), 1)
  assert.equal(correctedPage(5, { pages: 3 }), 3)
  assert.equal(correctedPage(3, { pages: 3 }), null)
  assert.equal(correctedPage(1, { pages: 1 }), null)
  assert.equal(correctedPage(2, { pages: 0 }), 1) // 伺服器保證 pages ≥ 1；萬一不是也不會停在不存在的頁
  assert.equal(correctedPage(2, {}), 1)
  for (const bad of [0, -1, NaN, 'x']) assert.equal(correctedPage(bad, { pages: 2 }), 1)
  // 51 人、每頁 50：第 51 名隱藏後第 2 頁變空
  const rows = Array.from({ length: 51 }, (_, i) => row(100 + i, 900 - i))
  const before = selectPage(rankEligible(rows).ranked, { page: 2, pageSize: 50 })
  assert.equal(correctedPage(2, before), null)
  const after = selectPage(rankEligible(rows, { hiddenIds: [id(150)] }).ranked, { page: 2, pageSize: 50 })
  assert.deepEqual([after.rows.length, after.pages], [0, 1])
  assert.equal(correctedPage(2, after), 1)
})

test('我的名次：已上榜有名次與前 N%；隱藏的我也有名次與前 N%（隱藏不影響自己看到的名次）', () => {
  const { ranked, total } = rankEligible([row(1, 600), row(2, 580), row(3, 560)], { hiddenIds: [id(2)] })
  const me = buildMe({ meId: id(2), ranked, total, ratingRow: null, hidden: true })
  assert.equal(me.provisional, false)
  assert.equal(me.rank, 2)
  assert.equal(me.percentile, 67)
  assert.equal(me.hidden, true)
  assert.equal(me.tier, 'gold')
  const first = buildMe({ meId: id(1), ranked, total, ratingRow: null, hidden: false })
  assert.deepEqual([first.rank, first.percentile, first.hidden], [1, 34, false])
})

test('我的名次：尚未上榜（0 場或沒有 manager_ratings 列）顯示目前積分、場數與真實等級（沒有定位中）；provisional 旗標＝尚未上榜、不給名次', () => {
  const { ranked, total } = rankEligible([row(1, 600)])
  const zero = buildMe({ meId: id(9), ranked, total, ratingRow: { manager_id: id(9), rating: 512.345, games: 0, last_batch_date: null }, hidden: false })
  assert.deepEqual([zero.provisional, zero.rating, zero.games, zero.tier, 'rank' in zero, 'percentile' in zero], [true, 512.35, 0, 'silver', false, false])
  const fresh = buildMe({ meId: id(8), ranked, total, ratingRow: null, hidden: false })
  assert.deepEqual([fresh.provisional, fresh.rating, fresh.games, fresh.tier], [true, 500, 0, 'silver'])
  const bad = buildMe({ meId: id(7), ranked, total, ratingRow: { rating: 'x', games: 'y' }, hidden: true })
  assert.deepEqual([bad.rating, bad.games, bad.hidden], [500, 0, true])
})

// ── 對比：新頁面用到的淺色與深色文字色票都要對網站實際底色 ≥ 4.5:1 ──────────────────────────
function scanTextTokens(src) {
  const light = new Set()
  const dark = new Set()
  for (const line of src.split(/\r?\n/)) {
    if (/aria-hidden/.test(line)) continue // 裝飾用的符號不需要對比
    for (const m of line.matchAll(/(?<![\w:-])text-(slate-\d+)\b/g)) light.add(m[1])
    for (const m of line.matchAll(/dark:text-(slate-\d+)\b/g)) dark.add(m[1])
  }
  return { light, dark }
}

for (const file of ['../src/components/rating/Leaderboard.js', '../src/app/rating/page.js']) {
  test(`${file.split('/').pop()} 的文字色票：淺色（含網站米色底）與深色都 ≥ 4.5:1`, () => {
    const { light, dark } = scanTextTokens(read(file))
    if (file.endsWith('Leaderboard.js')) assert.ok(light.size >= 3 && dark.size >= 3, '應該掃到數個文字色票')
    for (const t of light) {
      const ratio = classContrast(`text-${t}`, 'light').ratio
      assert.ok(ratio >= 4.5, `淺色 text-${t} 只有 ${ratio.toFixed(2)}:1`)
    }
    for (const t of dark) {
      const ratio = classContrast(`dark:text-${t}`, 'dark').ratio
      assert.ok(ratio >= 4.5, `深色 dark:text-${t} 只有 ${ratio.toFixed(2)}:1`)
    }
  })
}

test('對比掃描本身有效：text-slate-500 在淺色底上會被抓到（不及格）', () => {
  const { light } = scanTextTokens('<p className="text-slate-500">x</p>')
  assert.ok([...light].some((t) => classContrast(`text-${t}`, 'light').ratio < 4.5))
})

// ── 接線 ─────────────────────────────────────────────────────────────────────────────────
test('導覽列：「積分排行」入口放在桌機側邊欄與手機抽屜共用的 renderSidebarBody 內、只有登入後顯示、不受建立／加入截止影響', () => {
  const src = read('../src/components/Navbar.js')
  const start = src.indexOf('const renderSidebarBody')
  const end = src.slice(start).search(/return \(\r?\n\s*<>/) + start
  assert.ok(start > 0 && end > start)
  const body = src.slice(start, end)
  const at = body.indexOf('data-testid="nav-rating"')
  assert.ok(at > 0, '入口應在 renderSidebarBody 裡')
  // 入口外面那一層條件（從最近的「{」到 <Link）：只能是「登入後才顯示」，不能有 desktop／rail／截止的條件（手機抽屜也要看得到）
  const linkAt = body.lastIndexOf('<Link', at)
  const cond = body.slice(body.lastIndexOf('{', linkAt), linkAt).replace(/\s+/g, ' ').trim()
  assert.equal(cond, '{userName && (')
  assert.match(body.slice(at, at + 400), /積分排行/)
  assert.match(body.slice(at, at + 200), /href="\/rating"|startsWith\('\/rating'\)/)
  // 不在 hideCreate／hideJoin 的條件裡
  const around = body.slice(Math.max(0, at - 400), at)
  assert.doesNotMatch(around, /hideCreate|hideJoin/)
  // 桌機側邊欄與手機抽屜都呼叫同一個 renderSidebarBody
  const calls = src.slice(end).match(/renderSidebarBody\(/g) || []
  assert.ok(calls.length >= 2, '桌機與手機抽屜都要用 renderSidebarBody')
})

test('排行頁：頁面存在、用 Leaderboard 元件；robots 不給搜尋引擎抓（登入後才有內容）', () => {
  const page = read('../src/app/rating/page.js')
  assert.match(page, /import Leaderboard from '@\/components\/rating\/Leaderboard'/)
  assert.match(page, /<Leaderboard \/>/)
  const robots = read('../src/lib/shared/robotsRules.js')
  assert.match(robots, /'\/rating'/)
})

test('Leaderboard 元件：用同一個 API 模組、空狀態文字與 #484 一致、等級說明沿用 TierLegend、沒有定位期（上榜門檻取自 RATING_DEFAULTS.leaderboardMinGames）', () => {
  const src = read('../src/components/rating/Leaderboard.js')
  assert.match(src, /from '@\/lib\/client\/api\/rating'/)
  assert.match(src, /賽季開始後，每週對戰結算完成，這裡會顯示積分與等級。/)
  assert.match(src, /<TierLegend \/>/)
  const code = src.split(/\r?\n/).filter((l) => !l.trim().startsWith('//')).join('\n')
  assert.doesNotMatch(code, /\b10\b 場/) // 場數取自 RATING_DEFAULTS，不寫死（註解除外）
  assert.doesNotMatch(src, /聯盟強度|實力分|錨點|LSI/) // 與 #523 的原則一致：畫面文字不提算法
  assert.match(src, /role="switch"/)
  assert.match(src, /aria-checked=\{me\.hidden\}/)
})

test('Leaderboard 元件（PR #527 審查）：讀取不再分 fresh；頁碼超過總頁數先換頁再顯示；改完隱藏設定回第 1 頁重讀', () => {
  const src = read('../src/components/rating/Leaderboard.js')
  const code = src.split(/\r?\n/).filter((l) => !l.trim().startsWith('//')).join('\n')
  assert.doesNotMatch(code, /fresh/)
  // 讀到之後：先用 correctedPage 判斷，要換頁就 setPage 並 return，不把空的那一頁設成畫面資料
  const then = code.slice(code.indexOf('.then((json)'), code.indexOf('.catch('))
  assert.match(then, /correctedPage\(page, json\)/)
  assert.ok(then.indexOf('setPage(fix)') > -1 && then.indexOf('setPage(fix)') < then.indexOf('setData(json)'), '換頁要在 setData 之前')
  assert.match(then, /setPage\(fix\); return/)
  // 改完隱藏設定：回第 1 頁並重讀
  const toggle = code.slice(code.indexOf('const toggleHidden'), code.indexOf('}, [data, saving])'))
  const afterSave = toggle.slice(toggle.indexOf('await setRatingPrivacy(next)'))
  assert.match(afterSave, /setPage\(1\)/)
  assert.match(afterSave, /setAttempt\(/)
  assert.ok(afterSave.indexOf('setPage(1)') < afterSave.indexOf('catch'), '只在儲存成功後回第 1 頁')
})

// ── migration（靜態）──────────────────────────────────────────────────────────────────────
const stripSqlComments = (sql) => sql.split(/\r?\n/).map((l) => l.replace(/--.*$/, '')).join('\n')

test('migration 20270175：managers 加 hide_from_leaderboard（not null、預設 false）、可重複執行、reload schema、登記；不改授權', () => {
  const sql = stripSqlComments(read('../supabase/migrations/20270175_rating_hide_from_leaderboard.sql'))
  assert.match(sql, /alter table public\.managers add column if not exists hide_from_leaderboard boolean not null default false/i)
  assert.doesNotMatch(sql, /default true/i)
  assert.match(sql, /notify pgrst, 'reload schema'/i)
  assert.match(sql, /insert into public\.schema_migrations \(version\) values \('20270175_rating_hide_from_leaderboard'\) on conflict do nothing/i)
  assert.doesNotMatch(sql, /\b(grant|revoke|create policy|drop policy|alter policy|disable row level)\b/i, '不改授權與 RLS')
  assert.doesNotMatch(sql, /\b(update|delete)\b.*managers/i, '不動既有資料')
})

test('rollback：先拿掉欄位（drop column if exists）、刪登記、reload schema，可重複執行', () => {
  const sql = stripSqlComments(read('../supabase/rollbacks/rollback_rating_hide_from_leaderboard.sql'))
  assert.match(sql, /alter table public\.managers drop column if exists hide_from_leaderboard/i)
  assert.match(sql, /delete from public\.schema_migrations where version = '20270175_rating_hide_from_leaderboard'/i)
  assert.match(sql, /notify pgrst, 'reload schema'/i)
})
