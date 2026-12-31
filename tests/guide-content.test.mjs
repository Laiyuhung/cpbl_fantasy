import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// #418 使用教學：資料檔的結構、連結、公開路徑，以及「教學寫的規則／畫面文字」和實際程式有沒有對得上。
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

const { GUIDE_CHAPTERS, GUIDE_UPCOMING, GUIDE_FACTS, getGuideChapter, guideNeighbors, guideSlugs } = await import('../src/lib/shared/guideContent.js')
const { isPublicPath } = await import('../src/lib/client/authRedirect.js')
const { ROBOTS_ALLOW } = await import('../src/lib/shared/robotsRules.js')
const { defaultSettings } = await import('../src/lib/shared/leagueSettingsSchema.js')
const { SESSION_MAX_AGE_SEC } = await import('../src/lib/shared/session.js')
const { draftPickDurationSeconds } = await import('../src/lib/shared/draftConfig.js')

const BLOCK_TYPES = new Set(['p', 'steps', 'list', 'note', 'table', 'glossary', 'scoringTypes', 'settings', 'links'])

function* blocksOf(chapter) {
  for (const s of chapter.sections) for (const b of s.blocks) yield b
}

// 一個區塊裡所有會顯示給讀者的字串
function textsOf(block) {
  switch (block.t) {
    case 'p': case 'note': return [block.text]
    case 'steps': case 'list': return block.items
    case 'table': return [...block.head, ...block.rows.flat()]
    case 'glossary': return block.items.flatMap((i) => [i.term, i.def])
    case 'links': return block.items.map((i) => i.label)
    default: return []
  }
}

test('章節結構：slug 不重複、有標題與摘要、每節有標題與內容', () => {
  const slugs = GUIDE_CHAPTERS.map((c) => c.slug)
  assert.equal(new Set(slugs).size, slugs.length, 'slug 重複')
  assert.ok(GUIDE_CHAPTERS.length >= 6)
  for (const c of GUIDE_CHAPTERS) {
    assert.match(c.slug, /^[a-z]+(-[a-z]+)*$/, `slug 格式：${c.slug}`)
    assert.ok(c.title && c.summary, `${c.slug} 缺標題或摘要`)
    assert.ok(c.sections.length > 0, `${c.slug} 沒有章節內容`)
    const ids = c.sections.map((s) => s.id)
    assert.equal(new Set(ids).size, ids.length, `${c.slug} 的 section id 重複`)
    for (const s of c.sections) {
      assert.match(s.id, /^[a-z]+(-[a-z]+)*$/, `${c.slug}/${s.id}`)
      assert.ok(s.heading, `${c.slug}/${s.id} 缺標題`)
      assert.ok(s.blocks.length > 0, `${c.slug}/${s.id} 沒有內容`)
    }
  }
})

test('區塊內容：種類合法、文字不是空的、沒有 undefined／NaN 混進來、表格欄數一致', () => {
  for (const c of GUIDE_CHAPTERS) {
    for (const b of blocksOf(c)) {
      assert.ok(BLOCK_TYPES.has(b.t), `${c.slug}：不認識的區塊 ${b.t}`)
      if (b.t === 'steps' || b.t === 'list') assert.ok(Array.isArray(b.items) && b.items.length > 0, `${c.slug}：${b.t} 沒有項目`)
      if (b.t === 'note') assert.ok(['tip', 'info', 'warn'].includes(b.tone), `${c.slug}：note tone`)
      if (b.t === 'table') for (const row of b.rows) assert.equal(row.length, b.head.length, `${c.slug}：表格欄數 ${row.join('|')}`)
      for (const text of textsOf(b)) {
        assert.equal(typeof text, 'string', `${c.slug}：非字串 ${JSON.stringify(text)}`)
        assert.ok(text.trim().length > 0, `${c.slug}：空字串`)
        assert.doesNotMatch(text, /undefined|NaN|\[object|\$\{/, `${c.slug}：${text.slice(0, 40)}`)
      }
    }
  }
})

test('站內連結：/guide 章節與段落存在，其他連結對得到 src/app 底下的頁面', () => {
  const hits = []
  for (const c of GUIDE_CHAPTERS) {
    for (const b of blocksOf(c)) {
      if (b.t !== 'links') continue
      for (const { href } of b.items) {
        const [path, hash] = href.split('#')
        if (path === '/guide') { hits.push(href); continue }
        const m = path.match(/^\/guide\/([^/]+)$/)
        if (m) {
          const target = getGuideChapter(m[1])
          assert.ok(target, `${c.slug} 連到不存在的章節 ${href}`)
          if (hash) assert.ok(target.sections.some((s) => s.id === hash), `${href} 的段落不存在`)
        } else {
          assert.doesNotMatch(path, /\[/, `${href} 是動態路徑，不能放在教學裡`)
          assert.ok(existsSync(join(ROOT, 'src/app', path, 'page.js')), `${c.slug} 連到沒有頁面的 ${href}`)
        }
        hits.push(href)
      }
    }
  }
  assert.ok(hits.length > 0)
})

test('上一章／下一章與「即將推出」', () => {
  const slugs = guideSlugs()
  assert.deepEqual(guideNeighbors(slugs[0]), { prev: null, next: getGuideChapter(slugs[1]) })
  assert.equal(guideNeighbors(slugs.at(-1)).next, null)
  assert.deepEqual(guideNeighbors('nope'), { prev: null, next: null })
  assert.equal(getGuideChapter('nope'), null)
  assert.equal(new Set(GUIDE_UPCOMING).size, GUIDE_UPCOMING.length)
  for (const t of GUIDE_UPCOMING) assert.ok(!GUIDE_CHAPTERS.some((c) => c.title === t), `${t} 已經有章節，不該再列為即將推出`)
})

test('免登入：/guide 與每個章節都是公開路徑，也允許搜尋引擎抓取；deeper／相似路徑不是', () => {
  assert.equal(isPublicPath('/guide'), true)
  for (const slug of guideSlugs()) assert.equal(isPublicPath(`/guide/${slug}`), true, slug)
  for (const p of ['/guide/a/b', '/guidex', '/guides', '/guide-x']) assert.equal(isPublicPath(p), false, p)
  assert.ok(ROBOTS_ALLOW.includes('/guide'))
})

test('聯盟設定欄位表：引用的區塊都存在於預設設定與表單區塊資料', () => {
  const defaults = defaultSettings()
  let n = 0
  for (const c of GUIDE_CHAPTERS) {
    for (const b of blocksOf(c)) {
      if (b.t !== 'settings') continue
      for (const key of b.sections) { n++; assert.ok(defaults[key], `沒有這個設定區塊：${key}`) }
    }
  }
  assert.equal(n, 8, '建立聯盟章節應列出全部 8 個設定區塊')
})

// ── 教學寫的數字要和伺服器程式一致（只存在伺服器裡的規則）──
const num = (src, re) => Number(src.match(re)?.[1])

test('帳號規則的數字與伺服器程式一致', () => {
  const rate = read('src/lib/server/loginRateLimit.js')
  assert.equal(GUIDE_FACTS.minPasswordLength, num(read('src/lib/server/password.js'), /MIN_PASSWORD_LENGTH = (\d+)/))
  assert.equal(GUIDE_FACTS.loginEmailMaxFails, num(rate, /EMAIL_RULE = \{ max: (\d+)/))
  assert.equal(GUIDE_FACTS.loginWindowMinutes, num(rate, /EMAIL_RULE = \{[^}]*windowMin: (\d+)/))
  assert.equal(GUIDE_FACTS.loginLockMinutes, num(rate, /EMAIL_RULE = \{[^}]*lockMin: (\d+)/))
  assert.equal(GUIDE_FACTS.loginIpMaxFails, num(rate, /IP_RULE = \{ max: (\d+)/))
  assert.equal(GUIDE_FACTS.unlockLinkMinutes, num(rate, /UNLOCK_TTL_MIN = (\d+)/))
  assert.equal(GUIDE_FACTS.mailIpPerHour, num(rate, /MAIL_RULE = \{ max: (\d+), windowMin: 60/))
  assert.equal(GUIDE_FACTS.registerIpPerHour, num(rate, /REG_RULE = \{ max: (\d+), windowMin: 60/))
  assert.equal(GUIDE_FACTS.dailyEmails, num(read('src/lib/server/emailRateLimit.js'), /MAX_DAILY_EMAILS = (\d+)/))
  assert.equal(GUIDE_FACTS.resetLinkMinutes, num(read('src/app/api/forgot-password/route.js'), /RESET_TTL_MINUTES = (\d+)/))
  assert.equal(GUIDE_FACTS.verifyLinkHours, num(read('src/app/api/register/route.js'), /setHours\(verification_token_expires\.getHours\(\) \+ (\d+)\)/))
  assert.equal(GUIDE_FACTS.sessionDays * 24 * 3600, SESSION_MAX_AGE_SEC)
})

test('選秀規則的數字與程式一致', () => {
  assert.equal(draftPickDurationSeconds('1 Minute') - 60, GUIDE_FACTS.draftBufferSeconds)
  assert.equal(draftPickDurationSeconds('30 Seconds') - 30, GUIDE_FACTS.draftBufferSeconds)
  const baseline = read('supabase/baseline/00000000_baseline.sql') + read('supabase/migrations/20261120_draft_autopick_unconditional.sql')
  assert.match(baseline, /\) \+ 10;|\) \+ 10\b/, 'draft_pick_duration_seconds 的緩衝秒數')
  assert.match(read('src/app/league/[leagueId]/draft/page.js'), new RegExp(`${GUIDE_FACTS.draftRoomOpenHint}會自動開放`))
  // 順位產生：初始化用洗牌後的順序（洗牌在 shared/draftSequence.js，service 呼叫它；draft_init 收到的是洗牌後的順序）
  const svc = read('src/lib/server/domains/draft/service.js')
  assert.match(read('src/lib/shared/draftSequence.js'), /Fisher-Yates/)
  assert.match(svc, /shuffle\(members\)/)
  assert.match(svc, /請先鎖定隊伍|必須先鎖定隊伍/)
})

test('守位資格的數字與資料庫視圖、陣容頁說明一致', () => {
  const sql = read('supabase/migrations/20261207_position_eligibility_2026_2027.sql')
  // 比對「帶著上下文」的條件式，不是單獨一個數字（數字本身幾乎任何 SQL 都有）：
  //   打者：counts.games >= 8（C／1B／…／OF／CI／MI 共用同一個門檻）；先發投手：sp.g >= 3；後援投手：rp.g >= 5
  const batterGates = sql.match(/counts\.games >= (\d+)/g) || []
  assert.ok(batterGates.length >= 4, '打者守位門檻的條件式（單一守位、OF、CI、MI 各一條）')
  for (const g of batterGates) assert.equal(Number(g.match(/\d+/)[0]), GUIDE_FACTS.batterPositionGames, g)
  assert.match(sql, new RegExp(`FROM sp WHERE sp\\.g >= ${GUIDE_FACTS.spStarts}\\b`), 'SP 的先發登板門檻')
  assert.match(sql, new RegExp(`FROM rp WHERE rp\\.g >= ${GUIDE_FACTS.rpAppearances}\\b`), 'RP 的後援登板門檻')
  const page = read('src/app/league/[leagueId]/roster/page.js')
  for (const n of [GUIDE_FACTS.batterPositionGames, GUIDE_FACTS.spStarts, GUIDE_FACTS.rpAppearances]) assert.match(page, new RegExp(`${n} 場（含）以上`))
})

test('守位資格排除春訓：視圖有排除春訓日期，而且春訓日期還是「預設值」（教學才寫「以實際公告為準」）', () => {
  const sql = read('supabase/migrations/20261207_position_eligibility_2026_2027.sql')
  assert.match(sql, /NOT \(b\.game_date BETWEEN '2027-02-15'::date AND '2027-03-25'::date\)/, '打者排除 2027 春訓')
  assert.match(sql, /NOT \(s\.game_date BETWEEN '2027-02-15'::date AND '2027-03-25'::date\)/, '投手排除 2027 春訓')
  assert.match(sql, /預設日期/, '春訓日期在 migration 註解裡標明是預設日期')
  const text = JSON.stringify(getGuideChapter('roster').sections)
  assert.match(text, /春訓不算；春訓的起訖日期以實際公告為準/)
})

// ── #447：直接寫在教學文字裡的數字與規則，逐一對照原始碼（數字改了、規則變了，測試就會失敗）──
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

test('選秀自動產生與排程：12 小時視窗、依順位方式且基準順序隨機、需已鎖定；每 30 分鐘檢查；選秀室輪詢 5 秒', () => {
  // auto_generate_draft_picks 的「最新一版」定義：migrations 依檔名排序，取最後一個重新定義它的檔案
  const dir = join(ROOT, 'supabase/migrations')
  const defining = readdirSync(dir).sort().filter((f) => /CREATE OR REPLACE FUNCTION public\.auto_generate_draft_picks\(/i.test(readFileSync(join(dir, f), 'utf8')))
  assert.ok(defining.length > 0, '找不到 auto_generate_draft_picks 的 migration 定義')
  const src = readFileSync(join(dir, defining.at(-1)), 'utf8')
  const body = src.slice(src.search(/CREATE OR REPLACE FUNCTION public\.auto_generate_draft_picks\(/i)).slice(0, 7000)
  assert.match(body, new RegExp(`live_draft_time <= \\(NOW\\(\\) \\+ INTERVAL '${GUIDE_FACTS.draftAutoGenerateHours} hours'\\)`), '選秀開始前 N 小時內才產生')
  assert.match(body, /JOIN league_finalized_status/, '只替已鎖定隊伍的聯盟產生')
  // #511（20270174）：基準順序改成隨機，不再依加入聯盟的先後；並依聯盟的順位方式產生
  assert.match(body, /ARRAY_AGG\(manager_id ORDER BY random\(\)\)/, '自動產生的第 1 輪基準順序是隨機的')
  assert.doesNotMatch(body, /ORDER BY joined_at/, '自動產生不再依加入聯盟的先後排列')
  assert.match(body, /draft_order_type/, '自動產生依聯盟的順位方式')
  assert.match(read('src/lib/shared/guideContent.js'), /第 1 輪的順序是隨機的，不再依加入先後/, '教學寫的是新的自動產生行為')

  // 排程 draft-maintenance：最後一次排它的 migration 是 20261214（之後沒有人改過），cronJobInfo 的說明也要一致
  const scheduling = readdirSync(dir).sort().filter((f) => readFileSync(join(dir, f), 'utf8').includes("'draft-maintenance'"))
  assert.equal(scheduling.at(-1), '20261214_consolidate_cron_jobs.sql', `有新的 migration 動過 draft-maintenance 排程：${scheduling.at(-1)}，請更新這個測試與教學`)
  assert.match(read(`supabase/migrations/${scheduling.at(-1)}`), new RegExp(`cron\\.schedule\\('draft-maintenance', '\\*/${GUIDE_FACTS.draftMaintenanceMinutes} \\* \\* \\* \\*'`))
  assert.match(read('src/lib/shared/cronJobInfo.js'), new RegExp(`'draft-maintenance': \\{[^}]*when: '每 ${GUIDE_FACTS.draftMaintenanceMinutes} 分鐘'`))

  // 選秀室：即時推送連著時 60 秒、沒連著（中斷）時 N 秒輪詢
  assert.match(read('src/app/league/[leagueId]/draft/page.js'), new RegExp(`realtimeLiveRef\\.current \\? 60000 : ${GUIDE_FACTS.draftPollSeconds * 1000}\\b`))
})

test('選秀時間比開季早 2 天：建立與編輯聯盟的驗證、欄位提示都一致', () => {
  const n = GUIDE_FACTS.draftDaysBeforeSeason
  assert.match(read('src/components/leagueForm/labels.js'), new RegExp(`'Live Draft Time': \\{[^}]*比開季早 ${n} 天以上`))
  for (const f of ['src/components/leagueForm/CreateLeagueForm.js', 'src/app/league/[leagueId]/edit_league_settings/page.js']) {
    assert.match(read(f), new RegExp(`latestDraftDate\\.setDate\\(latestDraftDate\\.getDate\\(\\) - ${n}\\)`), f)
  }
})

test('建立／續開截止天數（最晚開始計分日的前 N 天）：教學的數字與程式、教學提到的入口與說明文字一致（#507）', () => {
  const n = GUIDE_FACTS.createCutoffDays
  const cutoff = read('src/lib/shared/createCutoff.js')
  assert.match(cutoff, new RegExp(`export const CREATE_CUTOFF_DAYS = ${n}\\b`))
  // 教學寫的「本賽季已停止加入聯盟」就是被擋時顯示的訊息開頭
  assert.match(cutoff, /本賽季已停止加入聯盟/)
  // 伺服器端確實在建立、續開與加入各自把關
  assert.match(read('src/lib/server/createLeagueGate.js'), /loadCreateCutoff/)
  assert.match(read('src/lib/server/domains/membership/renew.js'), /season-closed/)
  assert.match(read('src/lib/server/domains/membership/join.js'), /assertJoinSeasonOpen/)
})

test('積分制權重：範圍、小數位數、預設值與表單驗證一致', () => {
  const { weightMin: lo, weightMax: hi, weightDefault: def } = GUIDE_FACTS
  for (const f of ['src/components/leagueForm/CreateLeagueForm.js', 'src/app/league/[leagueId]/edit_league_settings/page.js']) {
    const src = read(f)
    assert.match(src, new RegExp(`num < ${lo} \\|\\| num > ${hi}`), `${f} 權重範圍`)
    assert.match(src, /decimalPart && decimalPart\.length > 1/, `${f} 權重最多小數一位`)
  }
  assert.match(read('src/components/leagueForm/LeagueSettingsSections.js'), new RegExp(`\\] : ${escapeRe(def)}\\b`), '權重欄位的預設顯示值')
  assert.match(JSON.stringify(getGuideChapter('create-league').sections), new RegExp(`${lo} 到 ${hi}，最多小數一位，預設 ${escapeRe(def)}`))
})

test('登入鎖定解鎖信：同一時間最多一個有效 token、60 分鐘有效，所以教學才說「每個帳號每小時最多一封」', () => {
  assert.equal(GUIDE_FACTS.unlockLinkMinutes, 60, '「每小時最多一封」建立在連結 60 分鐘有效上；改了有效時間，教學的說法要一起改')
  assert.match(read('supabase/migrations/20261227_login_unlock.sql'), /每個信箱同一時間最多一個有效的解鎖 token/)
  assert.match(read('src/lib/server/loginRateLimit.js'), /已經有未過期的 token（上一封解鎖信還有效）就回 null，不再寄第二封/)
  assert.match(JSON.stringify(getGuideChapter('account').sections), /每個帳號每小時最多一封/)
})

test('公開聯盟頁的篩選：還在選秀前、有空位、已鎖定隊伍名單的不列出', () => {
  const svc = read('src/lib/server/domains/leagueRead/service.js')
  assert.match(svc, /if \(!preDraftLeagueIds\.has\(league\.league_id\)\) return false/)
  assert.match(svc, /if \(finalizedLeagueIds\.has\(league\.league_id\)\) return false/)
  assert.match(svc, />= league\.max_teams\) return false/)
  assert.match(JSON.stringify(getGuideChapter('join-league').sections), /已經鎖定隊伍名單的聯盟，即使還有空位也不會列出/)
})

test('Start Active 的格位偏好：先放球員目前所在的格位，其次依 ACTIVE_POSITIONS_ORDER（專屬守位 → CI／MI／OF → Util／P）', () => {
  const page = read('src/app/league/[leagueId]/roster/page.js')
  assert.match(page, /if \(left\.position === player\.position && right\.position !== player\.position\) return -1/, '目前所在的格位排最前面')
  assert.match(page, /if \(right\.position === player\.position && left\.position !== player\.position\) return 1/)
  assert.match(page, /return ACTIVE_POSITIONS_ORDER\.indexOf\(left\.position\) - ACTIVE_POSITIONS_ORDER\.indexOf\(right\.position\)/, '其次依固定順序')
  const order = [...page.match(/const ACTIVE_POSITIONS_ORDER = \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
  const at = (p) => order.indexOf(p)
  for (const p of ['C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF']) assert.ok(at(p) >= 0 && at(p) < at('OF'), `${p} 應在 OF 之前`)
  assert.ok(at('1B') < at('CI') && at('SS') < at('MI') && at('MI') < at('OF'), '專屬守位 → CI／MI → OF')
  assert.ok(at('OF') < at('Util'), 'OF → Util')
  assert.ok(at('SP') < at('P') && at('RP') < at('P'), 'SP／RP 在 P 之前')
  assert.match(JSON.stringify(getGuideChapter('roster').sections), /先考慮他目前所在的格位，其次才依專屬守位 → CI／MI／OF → Util／P/)
})

// ── 教學引用的畫面文字：每一個「」裡的字，都必須真的出現在網站的原始碼裡（避免教學寫了畫面上根本沒有的按鈕）──
//   · 4 個字以上：整份原始碼裡有出現就算（不太會剛好撞到別處）
//   · 3 個字以下（例如「＋」「Drop」）：整份原始碼 includes 太容易剛好出現在別處，所以要求它是「獨立的字串」——
//     前後緊鄰引號或標籤（'Drop'、"申請"、>加入<），不是某個詞的一部分
//   · 教學自己的檔案（guideContent*.js 含各期章節檔如 guideContentPhase2.js、components/guide、app/guide、legendTerms.js）不算原始碼，免得教學引用自己
function* sourceFiles(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* sourceFiles(p)
    else if (/\.js$/.test(name)) yield p
  }
}
const GUIDE_OWN_FILES = /[\\/](guideContent[^\\/]*|legendTerms)\.js$|[\\/]components[\\/]guide[\\/]|[\\/]app[\\/]guide[\\/]/
// 加上選秀的資料庫函式：「還沒輪到你選秀」這類訊息是資料庫回的
const ALL_SOURCE = [...sourceFiles(join(ROOT, 'src'))]
  .filter((p) => !GUIDE_OWN_FILES.test(p))
  .map((p) => readFileSync(p, 'utf8'))
  .concat(read('supabase/migrations/20270126_draft_functions.sql'))
  .join('\n')

const MIN_STRICT_QUOTE_LENGTH = 4
const quoteExists = (q) => (q.length >= MIN_STRICT_QUOTE_LENGTH
  ? ALL_SOURCE.includes(q)
  : new RegExp(`['"\`>]\\s*${escapeRe(q)}\\s*['"\`<]`).test(ALL_SOURCE))

// 這幾句用「」是在強調一個概念或片語，不是畫面上獨立的原文（每一項都要寫理由，新增前先想想能不能改教學的寫法）。
// 教學自己的章節名稱（例如「排陣容」）也算，見下面 CHAPTER_TITLES。
const QUOTE_EXEMPT = new Map([
  ['需要先更換密碼', '帳號旗標 must_change_password 的白話說法'],
  ['某一天', '概念用語：名單「每一天各有一份」，不是畫面文字'],
  ['有比賽', '概念用語：Start Active 排序看球員今天「有沒有比賽」，不是畫面文字'],
  ['有空位', '片語：公開聯盟頁副標題「這些聯盟還在選秀前，而且有空位，…」（src/app/public_league/page.js）'],
  ['輪到你', '片語：畫面訊息「還沒輪到你選秀」「下一位就輪到你」的共同部分'],
])
const CHAPTER_TITLES = new Set(GUIDE_CHAPTERS.map((c) => c.title))

test('教學引用的「畫面文字」都存在於原始碼', () => {
  const missing = []
  const seen = new Set()
  for (const c of GUIDE_CHAPTERS) {
    for (const b of blocksOf(c)) {
      for (const text of textsOf(b)) {
        for (const m of text.matchAll(/「([^」]+)」/g)) {
          const q = m[1].replace(/[。，、；：！？]+$/u, '')
          if (seen.has(q) || QUOTE_EXEMPT.has(q) || CHAPTER_TITLES.has(q)) continue
          seen.add(q)
          if (!quoteExists(q)) missing.push(`${c.slug}：「${q}」`)
        }
      }
    }
  }
  assert.deepEqual(missing, [], '教學裡引用了程式裡找不到的畫面文字（改文案或更新教學）')
  assert.ok(seen.size > 30, `只檢查了 ${seen.size} 句`)
})

test('手動登錄（#503）：教學的期限天數、硬停止與提醒時間對照原始碼', () => {
  const deadline = read('src/lib/shared/manualDraftDeadline.js')
  assert.match(deadline, new RegExp(`MANUAL_DEADLINE_MIN_DAYS_BEFORE_START = ${GUIDE_FACTS.manualDeadlineMinDays}\\b`), '登錄期限最晚是開始計分日前 N 天')
  assert.match(read('supabase/migrations/20270180_offline_draft_functions.sql'), new RegExp(`>= v_start - ${GUIDE_FACTS.manualHardStopDays} then`), '硬停止')
  const [hh, mm] = GUIDE_FACTS.offlineReminderTime.split(':').map(Number)
  const utcHour = (hh + 24 - 8) % 24
  assert.match(read('supabase/migrations/20270181_offline_draft_reminders.sql'), new RegExp(`cron\\.schedule\\('offline-draft-reminders', '${mm} ${utcHour} \\* \\* \\*'`))
  assert.match(read('src/lib/shared/cronJobInfo.js'), new RegExp(`'offline-draft-reminders': \\{[^}]*when: '每天 ${GUIDE_FACTS.offlineReminderTime}'`))
  const page = read('src/components/offlineDraft/OfflineDraftPage.js')
  for (const label of ['開始登錄', '儲存草稿', '預覽並送出', '我了解送出後無法修改', '確認送出', '放棄草稿', '其他管理員已經更新了草稿']) assert.ok(page.includes(label), `教學提到的「${label}」要和畫面一致`)
})
