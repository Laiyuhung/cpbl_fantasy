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
  // 順位產生：初始化用蛇形與隨機（draft_init 收到的是洗牌後的順序）
  const svc = read('src/lib/server/domains/draft/service.js')
  assert.match(svc, /Fisher-Yates/)
  assert.match(svc, /請先鎖定隊伍|必須先鎖定隊伍/)
})

test('守位資格的數字與資料庫視圖、陣容頁說明一致', () => {
  const sql = read('supabase/migrations/20261207_position_eligibility_2026_2027.sql')
  assert.match(sql, new RegExp(`games >= ${GUIDE_FACTS.batterPositionGames}`))
  assert.match(sql, new RegExp(`${GUIDE_FACTS.spStarts}`))
  assert.match(sql, new RegExp(`${GUIDE_FACTS.rpAppearances}`))
  const page = read('src/app/league/[leagueId]/roster/page.js')
  for (const n of [GUIDE_FACTS.batterPositionGames, GUIDE_FACTS.spStarts, GUIDE_FACTS.rpAppearances]) assert.match(page, new RegExp(`${n} 場（含）以上`))
})

// ── 教學引用的畫面文字：每一個「」裡的字，都必須真的出現在網站的原始碼裡（避免教學寫了畫面上根本沒有的按鈕）──
function* sourceFiles(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* sourceFiles(p)
    else if (/\.js$/.test(name)) yield p
  }
}
// 加上選秀的資料庫函式：「還沒輪到你選秀」這類訊息是資料庫回的
const ALL_SOURCE = [...sourceFiles(join(ROOT, 'src'))]
  .filter((p) => !p.endsWith('guideContent.js'))
  .map((p) => readFileSync(p, 'utf8'))
  .concat(read('supabase/migrations/20270126_draft_functions.sql'))
  .join('\n')

// 這幾句是「說明某個畫面的概念」，不是畫面上的原文
const QUOTE_EXEMPT = new Set([
  '需要先更換密碼', // 帳號旗標 must_change_password 的白話說法
])

test('教學引用的「畫面文字」都存在於原始碼', () => {
  const missing = []
  const seen = new Set()
  for (const c of GUIDE_CHAPTERS) {
    for (const b of blocksOf(c)) {
      for (const text of textsOf(b)) {
        for (const m of text.matchAll(/「([^」]+)」/g)) {
          const q = m[1].replace(/[。，、；：！？]+$/u, '')
          if (seen.has(q) || QUOTE_EXEMPT.has(q)) continue
          seen.add(q)
          if (!ALL_SOURCE.includes(q)) missing.push(`${c.slug}：「${q}」`)
        }
      }
    }
  }
  assert.deepEqual(missing, [], '教學裡引用了程式裡找不到的畫面文字（改文案或更新教學）')
  assert.ok(seen.size > 30, `只檢查了 ${seen.size} 句`)
})
