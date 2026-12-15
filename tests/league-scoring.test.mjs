import test from 'node:test'
import assert from 'node:assert/strict'
import { loadLeagueScoring, loadCategoryWeights } from '../src/lib/server/leagueScoring.js'

// 假 supabase：from(table).select().eq().single()/await
function fake({ settings, weights, settingsError = null, weightsError = null }) {
  const q = (table) => {
    const chain = { select: () => chain, eq: () => chain }
    chain.single = () => Promise.resolve({ data: settings ?? null, error: settingsError })
    chain.then = (res, rej) => Promise.resolve(table === 'league_stat_category_weights' ? { data: weights ?? null, error: weightsError } : { data: null, error: null }).then(res, rej)
    return chain
  }
  return { from: q }
}

test('沒有 leagueId：空設定，不查資料庫', async () => {
  const out = await loadLeagueScoring({ from: () => { throw new Error('不該查') } }, null)
  assert.deepEqual(out, { scoringType: '', isFantasyPoints: false, batterCategories: [], pitcherCategories: [], categoryWeights: { batter: {}, pitcher: {} } })
})

test('Fantasy Points：讀權重並轉成數字（非數字當 1）；類別不是陣列當空陣列', async () => {
  const db = fake({
    settings: { scoring_type: 'Head-to-Head Fantasy Points', batter_stat_categories: ['H (Hits)'], pitcher_stat_categories: null },
    weights: [
      { category_type: 'batter', category_name: 'H (Hits)', weight: '1.5' },
      { category_type: 'pitcher', category_name: 'K (Strikeouts)', weight: 'abc' },
    ],
  })
  const out = await loadLeagueScoring(db, 'L')
  assert.equal(out.isFantasyPoints, true)
  assert.deepEqual(out.batterCategories, ['H (Hits)'])
  assert.deepEqual(out.pitcherCategories, [])
  assert.deepEqual(out.categoryWeights, { batter: { 'H (Hits)': 1.5 }, pitcher: { 'K (Strikeouts)': 1 } })
})

test('其他計分方式：不讀權重；設定或權重讀取失敗時不丟錯（當成沒有）', async () => {
  const cat = fake({ settings: { scoring_type: 'Head-to-Head Categories', batter_stat_categories: ['H (Hits)'], pitcher_stat_categories: [] }, weights: [{ category_type: 'batter', category_name: 'x', weight: 2 }] })
  const out = await loadLeagueScoring(cat, 'L')
  assert.equal(out.isFantasyPoints, false)
  assert.deepEqual(out.categoryWeights, { batter: {}, pitcher: {} })
  const broken = fake({ settings: null, settingsError: new Error('x') })
  assert.equal((await loadLeagueScoring(broken, 'L')).scoringType, '')
  assert.deepEqual(await loadCategoryWeights(fake({ weights: null, weightsError: new Error('y') }), 'L'), { batter: {}, pitcher: {} })
})
