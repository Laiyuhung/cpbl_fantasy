import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// #484 使用教學第 4 期（章節 16：積分與等級，簡介）。
// 結構、連結、公開路徑、「」引用的畫面文字由 tests/guide-content.test.mjs 對全部章節一起檢查；
// 這裡檢查：章節有登記在所有清單、寫進教學的事實數字和程式對得上、以及「不寫算法、不寫分數段、不承諾還沒推出的功能」。
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8')

const { GUIDE_CHAPTERS, GUIDE_UPCOMING, getGuideChapter, guideNeighbors } = await import('../src/lib/shared/guideContent.js')
const { GUIDE_FACTS_P4 } = await import('../src/lib/shared/guideContentPhase4.js')
const { GUIDE_SLUGS } = await import('../src/lib/shared/guideSlugs.mjs')
const { RATING_DEFAULTS, TIERS, PROVISIONAL_TIER } = await import('../src/lib/shared/rating.js')
const { RATING_EPOCH_DATE, isSettleable } = await import('../src/lib/shared/ratingReplay.js')

function* texts(chapter) {
  yield chapter.title
  yield chapter.summary
  for (const s of chapter.sections) {
    yield s.heading
    for (const b of s.blocks) {
      switch (b.t) {
        case 'p': case 'note': yield b.text; break
        case 'steps': case 'list': yield* b.items; break
        case 'table': yield* b.head; yield* b.rows.flat(); break
        case 'glossary': for (const i of b.items) { yield i.term; yield i.def } break
        case 'links': for (const i of b.items) yield i.label; break
        default: break
      }
    }
  }
}
const ratingText = () => [...texts(getGuideChapter('rating'))].join('\n')
// 名詞表裡「積分與等級」那一節
const glossaryRatingText = () => {
  const sec = getGuideChapter('glossary').sections.find((s) => s.id === 'rating-terms')
  assert.ok(sec, '名詞表要有 rating-terms 一節')
  return [...texts({ title: '', summary: '', sections: [sec] })].join('\n')
}

test('第 16 章「積分與等級」是最後一章，登記在章節清單與 GUIDE_SLUGS，目錄沒有「即將推出」', () => {
  const slugs = GUIDE_CHAPTERS.map((c) => c.slug)
  assert.equal(slugs.length, 16)
  assert.equal(slugs.at(-1), 'rating')
  assert.deepEqual(GUIDE_UPCOMING, [])
  assert.ok(GUIDE_SLUGS.includes('rating'), 'guideSlugs.mjs（next.config.mjs 的 404 規則用）要有 rating')
  assert.equal(getGuideChapter('rating').title, '積分與等級')
  // 前後章導覽
  assert.equal(guideNeighbors('rating').prev.slug, 'commissioner')
  assert.equal(guideNeighbors('rating').next, null)
  assert.equal(guideNeighbors('commissioner').next.slug, 'rating')
})

test('部署煙霧測試與 404 規則的章節清單來源是 guideSlugs.mjs（新章節自動被涵蓋）', () => {
  const smoke = read('scripts/guide-smoke.mjs')
  assert.match(smoke, /guideSlugs\.mjs/)
  assert.match(read('next.config.mjs'), /guideSlugs\.mjs/)
})

test('事實數字與程式一致：起始分數、定位期場數、起算年度、結束隔天結算', () => {
  assert.equal(GUIDE_FACTS_P4.startRating, RATING_DEFAULTS.startRating)
  assert.equal(GUIDE_FACTS_P4.provisionalGames, RATING_DEFAULTS.provisionalGames)
  assert.equal(GUIDE_FACTS_P4.firstSeasonYear, Number(RATING_EPOCH_DATE.slice(0, 4)))
  // 對戰結束日當天不結算，結束的隔天起才結算
  const m = { a: 'A', b: 'B', winner: 'A', isTie: false, endDate: '2027-04-04' }
  const ctx = { today: '2027-04-04' }
  assert.equal(isSettleable(m, ctx), false, '結束當天還不結算')
  assert.equal(isSettleable(m, { today: '2027-04-05' }), true, '結束隔天起結算')
  assert.equal(GUIDE_FACTS_P4.settleDelayDays, 1)
  assert.match(read('src/lib/shared/ratingReplay.js'), /return m\.endDate < today/)
  // 每位玩家都從 GUIDE_FACTS 的起始分數起跑，等級名稱取自 TIERS
  assert.equal(TIERS.length, 5)
})

test('章節文字寫了這些事實：500 分起、前 10 場定位期、2027 起算、隔天結算、等級名稱', () => {
  const text = ratingText()
  assert.ok(text.includes(`${GUIDE_FACTS_P4.startRating} 分`), '要寫起始分數')
  assert.ok(text.includes(`前 ${GUIDE_FACTS_P4.provisionalGames} 場`), '要寫定位期場數')
  assert.ok(text.includes(`${GUIDE_FACTS_P4.firstSeasonYear} 賽季`), '要寫從哪個賽季起算')
  assert.ok(/隔天結算/.test(text), '要寫結束的隔天結算')
  for (const t of TIERS) assert.ok(text.includes(t.name), `等級 ${t.name} 要寫在教學裡`)
  assert.ok(text.includes(PROVISIONAL_TIER.name), '要寫「定位中」')
  assert.ok(text.includes('玩家積分排行'), '要寫在哪裡看（聯盟總覽的玩家積分排行）')
  assert.ok(text.includes('最近變動'), '要寫「最近變動」')
  assert.ok(text.includes('戰績分'), '表格欄位叫戰績分，要說明就是積分')
})

test('教學提到的畫面名稱真的在總覽頁的積分區塊裡（玩家積分排行、戰績分、最近變動、名次、定位中）', () => {
  const panel = read('src/components/overview/RatingPanel.js')
  for (const t of ['玩家積分排行', '戰績分', '最近變動', '名次']) assert.ok(panel.includes(t), `RatingPanel.js 要有「${t}」`)
  assert.equal(PROVISIONAL_TIER.name, '定位中')
})

test('不寫算法與分數段：沒有公式、權重、預期勝率、實力分、聯盟強度、棄隊，也沒有各等級的分數段數字', () => {
  const forbidden = [
    /公式/, /K\s*值/, /預期勝率/, /實力分/, /LSI/i, /錨點/, /權重/, /聯盟強度/, /棄隊/, /Elo/i, /倍率/, /季末/, /拉回/,
    // 暫定分數段的邊界（450／550／650／750）與「分」搭配、或單獨成為數字
    /\b(450|550|650|750)\b/,
  ]
  for (const [label, text] of [['章節', ratingText()], ['名詞表', glossaryRatingText()]]) {
    for (const re of forbidden) assert.doesNotMatch(text, re, `${label}不該出現 ${re}`)
  }
})

test('不承諾排名、獎勵、百分比，也不提還沒推出的功能（全站排行頁、個人積分頁、通知）', () => {
  for (const [label, text] of [['章節', ratingText()], ['名詞表', glossaryRatingText()]]) {
    for (const re of [/獎勵|獎品|獎金/, /前\s*\d+\s*%/, /前幾/, /全站排行/, /個人積分頁/, /推播|通知/]) {
      assert.doesNotMatch(text, re, `${label}不該出現 ${re}`)
    }
  }
  // 只留一句不具名的預告
  assert.ok(/之後會陸續推出更多顯示積分與等級的方式/.test(ratingText()))
})

test('名詞表有「積分」「定位期」「等級」，且數字取自 GUIDE_FACTS_P4', () => {
  const glossary = getGuideChapter('glossary').sections.find((s) => s.id === 'rating-terms')
  const terms = glossary.blocks.find((b) => b.t === 'glossary').items.map((i) => i.term)
  assert.deepEqual(terms, ['積分', '定位期', '等級'])
  const text = glossaryRatingText()
  assert.ok(text.includes(`${GUIDE_FACTS_P4.startRating} 分`))
  assert.ok(text.includes(`前 ${GUIDE_FACTS_P4.provisionalGames} 場`))
  for (const t of TIERS) assert.ok(text.includes(t.name), `名詞表等級 ${t.name}`)
})

test('用字：玩家＝聯盟成員、球員＝棒球員；章節沒有把積分叫成「實力」之類的內部名稱', () => {
  const text = ratingText()
  assert.ok(text.includes('玩家'))
  assert.doesNotMatch(text, /球員.{0,6}積分|積分.{0,6}球員/, '積分是玩家的，不是球員的')
})
