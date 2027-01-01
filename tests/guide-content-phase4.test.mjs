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
const { RATING_DEFAULTS, TIERS, PROVISIONAL_TIER, seasonRegression, settleMatchup } = await import('../src/lib/shared/rating.js')
const { RATING_EPOCH_DATE, isSettleable, seasonBoundaries } = await import('../src/lib/shared/ratingReplay.js')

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

test('事實數字與程式一致：起始分數、沒有定位期、上榜場數、起算年度、結束隔天結算', () => {
  assert.equal(GUIDE_FACTS_P4.startRating, RATING_DEFAULTS.startRating)
  assert.equal(GUIDE_FACTS_P4.placementGames, RATING_DEFAULTS.placementGames)
  assert.equal(GUIDE_FACTS_P4.placementGames, 0, '沒有定位期：每個人一開始就有等級')
  assert.equal(GUIDE_FACTS_P4.leaderboardMinGames, RATING_DEFAULTS.leaderboardMinGames)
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
  // 新賽季往起始分數靠攏：每個新賽季邊界（epoch 之後每年的 1 月 1 日）對所有玩家套用一次（教學不寫比例與日期）
  assert.equal(GUIDE_FACTS_P4.regressesEachSeason, true)
  assert.equal(typeof seasonRegression, 'function')
  assert.ok(seasonRegression(700) < 700 && seasonRegression(700) > RATING_DEFAULTS.startRating, '高於起始分數的往下靠攏')
  assert.ok(seasonRegression(300) > 300 && seasonRegression(300) < RATING_DEFAULTS.startRating, '低於起始分數的往上靠攏')
  assert.equal(seasonRegression(RATING_DEFAULTS.startRating), RATING_DEFAULTS.startRating, '剛好起始分數的不動')
  assert.deepEqual(seasonBoundaries({ today: '2029-06-01' }), ['2028-01-01', '2029-01-01'], '賽季邊界是 epoch 之後每年的 1 月 1 日')
})

test('章節文字寫了這些事實：500 分起、一開始就有等級、2027 起算、隔天結算、等級名稱', () => {
  const text = ratingText()
  assert.ok(text.includes(`${GUIDE_FACTS_P4.startRating} 分`), '要寫起始分數')
  assert.ok(text.includes('一開始就有積分與等級'), '要寫一開始就有積分與等級')
  assert.ok(!text.includes('定位'), '沒有定位期，教學不再提定位')
  assert.ok(text.includes(`${GUIDE_FACTS_P4.firstSeasonYear} 賽季`), '要寫從哪個賽季起算')
  assert.ok(/隔天結算/.test(text), '要寫結束的隔天結算')
  for (const t of TIERS) assert.ok(text.includes(t.name), `等級 ${t.name} 要寫在教學裡`)
  assert.ok(text.includes('玩家積分排行'), '要寫在哪裡看（聯盟總覽的玩家積分排行）')
  assert.ok(text.includes('最近變動'), '要寫「最近變動」')
  assert.ok(text.includes('戰績分'), '表格欄位叫戰績分，要說明就是積分')
  assert.ok(text.includes('往起始分數靠攏'), '要寫新賽季積分會往起始分數靠攏（#522）')
})

test('教學提到的畫面名稱真的在總覽頁的積分區塊裡（玩家積分排行、戰績分、最近變動、名次）', () => {
  const panel = read('src/components/overview/RatingPanel.js')
  for (const t of ['玩家積分排行', '戰績分', '最近變動', '名次']) assert.ok(panel.includes(t), `RatingPanel.js 要有「${t}」`)
  assert.equal(PROVISIONAL_TIER.name, '定位中')
})

test('不寫算法與分數段：沒有公式、權重、預期勝率、實力分、聯盟強度、棄隊，也沒有各等級的分數段數字', () => {
  const forbidden = [
    // 「季末」「拉回」這類中性說法可以寫（教學要說明新賽季會往起始分數靠攏）；只擋算法用語與具體比例
    /公式/, /K\s*值/, /預期勝率/, /實力分/, /LSI/i, /錨點/, /權重/, /聯盟強度/, /棄隊/, /Elo/i, /倍率/,
    /\d+(\.\d+)?\s*%/, /0\.75/, /保留\s*\d/,
    // 暫定分數段的邊界（450／550／650／750）與「分」搭配、或單獨成為數字
    /\b(450|550|650|750)\b/,
  ]
  for (const [label, text] of [['章節', ratingText()], ['名詞表', glossaryRatingText()]]) {
    for (const re of forbidden) assert.doesNotMatch(text, re, `${label}不該出現 ${re}`)
  }
})

test('不承諾排名、獎勵、百分比；排行頁、我的積分紀錄、通知的說法綁到實際畫面（#545/#547）', () => {
  for (const [label, text] of [['章節', ratingText()], ['名詞表', glossaryRatingText()]]) {
    for (const re of [/獎勵|獎品|獎金/, /前\s*\d+\s*%/, /前幾/]) {
      assert.doesNotMatch(text, re, `${label}不該出現 ${re}`)
    }
  }
  const text = ratingText()
  for (const t of ['積分排行', '我的積分紀錄', '不在排行榜顯示我', '積分結算']) assert.ok(text.includes(t), `教學要提到「${t}」`)
  assert.ok(!/之後會陸續推出/.test(text), '功能都推出了，不再寫預告')
  assert.ok(read('src/components/Navbar.js').includes('title="積分排行"'), '選單的名稱要叫積分排行')
  assert.ok(read('src/components/rating/MyRatingPanel.js').includes('我的積分紀錄'))
  // 元件存在不等於有顯示（#545 漏掛、#554 審查發現）：/rating 頁必須真的掛上，而且在排行榜上方（教學寫「最上面是我的積分紀錄」）
  const page = read('src/app/rating/page.js')
  assert.match(page, /import MyRatingPanel from '@\/components\/rating\/MyRatingPanel'/)
  const iMine = page.indexOf('<MyRatingPanel />'), iBoard = page.indexOf('<Leaderboard />')
  assert.ok(iMine > 0 && iBoard > iMine, '<MyRatingPanel /> 要在 <Leaderboard /> 上方')
  assert.ok(read('src/components/rating/Leaderboard.js').includes('不在排行榜顯示我'))
  assert.match(read('src/lib/shared/ratingNotify.js'), /積分結算/, '通知標題')
  assert.match(read('src/lib/shared/ratingNotify.js'), /link: '\/rating'/, '通知連到積分排行頁')
})

test('名詞表有「積分」「等級」（沒有定位期），且數字取自 GUIDE_FACTS_P4', () => {
  const glossary = getGuideChapter('glossary').sections.find((s) => s.id === 'rating-terms')
  const terms = glossary.blocks.find((b) => b.t === 'glossary').items.map((i) => i.term)
  assert.deepEqual(terms, ['積分', '等級'])
  const text = glossaryRatingText()
  assert.ok(text.includes(`${GUIDE_FACTS_P4.startRating} 分`))
  for (const t of TIERS) assert.ok(text.includes(t.name), `名詞表等級 ${t.name}`)
})

test('用字：玩家＝聯盟成員、球員＝棒球員；章節沒有把積分叫成「實力」之類的內部名稱', () => {
  const text = ratingText()
  assert.ok(text.includes('玩家'))
  assert.doesNotMatch(text, /球員.{0,6}積分|積分.{0,6}球員/, '積分是玩家的，不是球員的')
})

test('不寫「贏一定加分、輸一定扣分」的絕對說法：寫「通常」「多數情況」，而且反例真的存在（#522）', () => {
  const text = ratingText()
  assert.doesNotMatch(text, /贏球會加分，輸球會扣分/, '不能寫成永遠成立')
  assert.doesNotMatch(text, /輸了會被扣分嗎？會，/, '不能寫成輸了一定扣分')
  assert.ok(text.includes('通常贏球會加分'), '要寫「通常」')
  assert.ok(text.includes('多數情況會'), '要寫「多數情況」')
  assert.ok(text.includes('也可能反過來'), '要說明可能反過來，免得玩家以為是系統出錯')
  // 教學說的反例真的存在（類別制聯盟、雙方都已有足夠場數）：強的一方險勝反而扣分、弱的一方小輸反而加分
  const base = { gamesA: 20, gamesB: 20, scoringType: 'Head-to-Head' }
  assert.ok(settleMatchup({ ...base, ratingA: 600, ratingB: 400, result: 'win', catShare: 0.55 }).deltaA < 0, '600 對 400，強方以 55% 險勝仍扣分')
  assert.ok(settleMatchup({ ...base, ratingA: 400, ratingB: 600, result: 'loss', catShare: 0.45 }).deltaA > 0, '400 對 600，弱方以 45% 小輸反而加分')
})

test('新賽季積分會往起始分數靠攏：教學有說，而且不寫比例、日期與機制（#522）', () => {
  const text = ratingText()
  assert.ok(text.includes('每個新賽季開始時'), '要說新賽季開始時')
  assert.ok(text.includes('往起始分數靠攏'), '要說往起始分數靠攏')
  assert.doesNotMatch(text, /1\s*月\s*1\s*日|01-01/, '不寫日期')
  assert.doesNotMatch(text, /\d+(\.\d+)?\s*%|0\.75/, '不寫比例')
})

test('「測試用的聯盟不計入積分」綁到程式：結算服務與排行 API 都排除測試聯盟（#522）', () => {
  assert.ok(ratingText().includes('測試用的聯盟不計入積分'))
  const service = read('src/lib/server/domains/rating/service.js')
  assert.match(service, /repo\.listTestLeagueIds\(\)/, '結算服務要讀測試聯盟名單')
  assert.match(service, /!testLeagueIds\.has\(r\.league_id\)/, '結算服務要把測試聯盟的對戰濾掉')
  assert.match(read('src/lib/server/domains/rating/leagueRatings.js'), /isTestLeague\(/, '排行 API 仍用嚴格模式判斷測試聯盟（只用來標 isTestLeague，不影響結算排除）')
})

test('教學與總覽頁積分排行一致：等級說明不寫聯盟強度、欄位標題只在寬版面、教學指向「等級說明」（#522）', () => {
  const panel = read('src/components/overview/RatingPanel.js')
  assert.doesNotMatch(panel, /聯盟強度|實力分/, '總覽頁的說明也不寫內部機制（教學不寫算法的原則）')
  assert.ok(panel.includes('積分變動依對戰結果與對手而定'), '等級說明的文字')
  assert.ok(panel.includes('等級說明') && panel.includes('rating-legend'), '總覽頁有「等級說明」')
  assert.match(panel, /hidden @xl:grid[^]*?戰績分/, '欄位標題列只在 @xl 以上顯示')
  const text = ratingText()
  assert.ok(text.includes('寬版面的欄位標題叫「戰績分」'), '教學要說明欄位標題只在寬版面')
  assert.ok(text.includes('總覽頁積分排行下方的「等級說明」'), '教學要指向「等級說明」')
})

test('總覽的積分排行：有成員就列出（全員 0 場也是），教學不能再說「只會顯示說明文字」是因為還沒結算（#550）', async () => {
  const { buildLeagueBoard } = await import('../src/lib/shared/ratingBoard.js')
  const out = buildLeagueBoard({ members: [{ manager_id: 'A', nickname: 'a' }, { manager_id: 'B', nickname: 'b' }], ratings: [], deltas: new Map() })
  assert.equal(out.hasData, true)
  assert.ok(out.players.every((p) => p.rating === RATING_DEFAULTS.startRating && p.games === 0))
  const text = ratingText()
  assert.ok(!text.includes('還沒有任何一週結算完成時'), '舊說法：還沒結算時只顯示說明文字')
  assert.ok(text.includes('只有聯盟還沒有成員，或是測試用的聯盟'), '空狀態只剩沒有成員與測試聯盟')
  assert.ok(text.includes('尚未上榜'), '我的名次未上榜時顯示「尚未上榜」')
  assert.ok(read('src/components/rating/Leaderboard.js').includes('尚未上榜'))
})
