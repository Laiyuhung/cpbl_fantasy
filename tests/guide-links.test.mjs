import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// 各頁的「？」教學連結（#418）：目標集中在 src/lib/shared/guideLinks.js，
// 每個目標的章節與段落錨點都必須真的存在於教學資料；改章節或段落 id 時這裡會失敗。
const { GUIDE_LINKS, guideLinkHref, hashTargetId } = await import('../src/lib/shared/guideLinks.js')
const { GUIDE_CHAPTERS, getGuideChapter } = await import('../src/lib/shared/guideContent.js')

const SRC = fileURLToPath(new URL('../src', import.meta.url))
function* files(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* files(p)
    else if (/\.js$/.test(name)) yield p
  }
}
const read = (rel) => readFileSync(join(SRC, rel), 'utf8')

test('每個「？」連結的章節與段落錨點都存在於教學資料', () => {
  assert.ok(Object.keys(GUIDE_LINKS).length >= 10)
  for (const [topic, t] of Object.entries(GUIDE_LINKS)) {
    const chapter = getGuideChapter(t.slug)
    assert.ok(chapter, `${topic}：沒有章節 ${t.slug}`)
    assert.ok(chapter.sections.some((s) => s.id === t.anchor), `${topic}：章節 ${t.slug} 沒有段落 #${t.anchor}`)
    assert.ok(t.label && t.label.length >= 4, `${topic}：要有說明文字（給螢幕閱讀器與提示用）`)
    assert.equal(guideLinkHref(topic), `/guide/${t.slug}#${t.anchor}`)
  }
  assert.equal(guideLinkHref('不存在'), null)
})

test('每個主題都真的有放在某個頁面上（沒有孤兒設定）；頁面上用到的主題都有定義', () => {
  const used = new Set()
  for (const f of files(SRC)) {
    if (/guideLinks\.js$|GuideHelpLink\.js$/.test(f)) continue
    for (const m of readFileSync(f, 'utf8').matchAll(/<GuideHelpLink[^>]*\btopic="([A-Za-z]+)"/g)) used.add(m[1])
  }
  for (const topic of Object.keys(GUIDE_LINKS)) assert.ok(used.has(topic), `${topic} 沒有任何頁面使用`)
  for (const topic of used) assert.ok(GUIDE_LINKS[topic], `頁面用了未定義的主題 ${topic}`)
})

test('預計要有「？」的頁面都放了對應的連結', () => {
  const places = {
    'components/leagueForm/CreateLeagueForm.js': 'createLeague',
    'app/league/[leagueId]/edit_league_settings/page.js': 'editLeagueSettings',
    'app/league/[leagueId]/league_settings/page.js': 'leagueSettings',
    'app/league/[leagueId]/draft/page.js': 'draftRoom',
    'app/league/[leagueId]/roster/page.js': 'roster',
    'app/league/[leagueId]/players/page.js': 'players',
    'components/WaiverModal.js': 'waiverClaims',
    'app/league/[leagueId]/matchups/page.js': 'matchups',
    'components/overview/PlayoffBracket.js': 'playoffBracket',
    'app/notifications/page.js': 'notifications',
  }
  for (const [file, topic] of Object.entries(places)) {
    const src = read(file)
    assert.match(src, /import GuideHelpLink from '@\/components\/GuideHelpLink'/, `${file} 沒有 import`)
    assert.match(src, new RegExp(`<GuideHelpLink topic="${topic}"`), `${file} 沒有 ${topic}`)
  }
})

test('GuideHelpLink 元件：新分頁開啟、有 aria-label、找不到主題不輸出；FormHero 有 help 插槽', () => {
  const src = read('components/GuideHelpLink.js')
  assert.match(src, /target="_blank"/)
  assert.match(src, /rel="noopener noreferrer"/)
  assert.match(src, /aria-label=\{text\}/)
  assert.match(src, /if \(!info \|\| !href\) return null/)
  const hero = read('components/leagueForm/ui.js')
  assert.match(hero, /export function FormHero\(\{[^}]*help = null/)
  assert.match(hero, /\{help\}/)
})

test('教學內部連結（links 區塊的 /guide/<slug>#<錨點>）都連得到', () => {
  const slugs = new Set(GUIDE_CHAPTERS.map((c) => c.slug))
  let n = 0
  for (const c of GUIDE_CHAPTERS) {
    const walk = (blocks) => {
      for (const b of blocks || []) {
        if (b.t === 'links') {
          for (const it of b.items) {
            const m = /^\/guide\/([a-z-]+)(?:#([a-z-]+))?$/.exec(it.href)
            if (!m) continue
            n++
            assert.ok(slugs.has(m[1]), `${c.slug}：連到不存在的章節 ${it.href}`)
            if (m[2]) assert.ok(getGuideChapter(m[1]).sections.some((s) => s.id === m[2]), `${c.slug}：連到不存在的段落 ${it.href}`)
          }
        }
      }
    }
    for (const s of c.sections || []) walk(s.blocks)
  }
  assert.ok(n > 0)
  // 排名章的季後賽平手規則一句改成連結（原本寫「會放在之後的章節」）
  const standings = getGuideChapter('standings')
  const text = JSON.stringify(standings)
  assert.ok(text.includes('/guide/playoffs#tiebreak'), '排名章要連到季後賽平手規則')
  assert.ok(!text.includes('之後的'), '不能再說「之後的章節」')
})

test('hashTargetId：從網址 # 取出要捲動的段落 id；格式不合回 null', () => {
  assert.equal(hashTargetId('#room'), 'room')
  assert.equal(hashTargetId('#edit-settings'), 'edit-settings')
  assert.equal(hashTargetId('#%E9%9A%8A'), null, '中文等非 id 字元不處理')
  for (const bad of ['', '#', 'room', '#a b', '#%E0%A4%A', null, undefined, 42]) assert.equal(hashTargetId(bad), null, String(bad))
})

test('教學外框有 ScrollToHash（guard 讓內容晚出現，原生錨點捲動會失效）', () => {
  const shell = read('components/guide/GuideShell.js')
  assert.match(shell, /import ScrollToHash from '@\/components\/guide\/ScrollToHash'/)
  assert.match(shell, /<ScrollToHash \/>/)
  const comp = read('components/guide/ScrollToHash.js')
  assert.match(comp, /^'use client'/)
  assert.match(comp, /hashTargetId\(window\.location\.hash\)/)
  assert.match(comp, /scrollIntoView/)
})
