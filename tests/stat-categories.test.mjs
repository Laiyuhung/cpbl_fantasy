import test from 'node:test'
import assert from 'node:assert/strict'
import { BATTER_STATS, PITCHER_STATS, BATTER_STAT_CATEGORIES, PITCHER_STAT_CATEGORIES, lowerIsBetterAbbrs, isLowerIsBetter } from '../src/lib/shared/statCategories.js'

test('名稱陣列由 metadata 衍生，每一項的縮寫都取得到', () => {
  assert.equal(BATTER_STAT_CATEGORIES.length, 25)
  assert.equal(PITCHER_STAT_CATEGORIES.length, 35)
  for (const c of [...BATTER_STATS, ...PITCHER_STATS]) {
    assert.ok(c.abbr && c.label.endsWith(`(${c.abbr})`), c.label)
  }
  assert.ok(PITCHER_STATS.some((c) => c.abbr === 'WHIP' && c.label === '(Walks + Hits)/ Innings Pitched (WHIP)'))
})

test('越低越好的集合與改造前各頁面的清單完全相同', () => {
  assert.deepEqual([...lowerIsBetterAbbrs('batter')].sort(), ['cs', 'gidp', 'k'])
  assert.deepEqual([...lowerIsBetterAbbrs('pitcher')].sort(), ['bb', 'bb/9', 'er', 'era', 'h', 'h/9', 'hbp', 'hr', 'ibb', 'l', 'obpa', 'ra', 'rl', 'whip'])
  assert.deepEqual([...lowerIsBetterAbbrs('pitcher', { upper: true })].sort(), ['BB', 'BB/9', 'ER', 'ERA', 'H', 'H/9', 'HBP', 'HR', 'IBB', 'L', 'OBPA', 'RA', 'RL', 'WHIP'])
})

test('isLowerIsBetter 不分大小寫；K 在打者是越低越好、在投手不是', () => {
  assert.equal(isLowerIsBetter('pitcher', 'ERA'), true)
  assert.equal(isLowerIsBetter('pitcher', 'era'), true)
  assert.equal(isLowerIsBetter('pitcher', 'K'), false)
  assert.equal(isLowerIsBetter('batter', 'K'), true)
  assert.equal(isLowerIsBetter('batter', 'AVG'), false)
})

import { ALL_STATS, findStat, statDecimals, abbrsWithDecimals, columnsWithDecimals, LOWER_IS_BETTER_COLUMNS, isLowerIsBetterColumn, statColumn } from '../src/lib/shared/statCategories.js'
import { STAT_FORMAT_GUIDE, formatStatDisplayValue } from '../src/lib/shared/statDisplayFormat.js'
import { batterColumn, pitcherColumn, computeScores } from '../src/lib/shared/matchupBoxDelta.js'

// 改造前 matchupBoxDelta.js 從名稱算欄位的寫法（用來確認 column 與舊結果一致）
const oldAbbrOf = (cat) => (/\(([^)]+)\)\s*$/.exec(String(cat)) || [])[1] || String(cat)
const oldBatterColumn = (cat) => `b_${oldAbbrOf(cat).toLowerCase().replace(/[+ ]/g, '')}`
const oldPitcherColumn = (cat) => {
  const a = oldAbbrOf(cat).toLowerCase().replace(/[+/ ]/g, '')
  return { ip: 'p_ip', out: 'p_outs', kbb: 'p_k/bb', k9: 'p_k/9', bb9: 'p_bb/9', h9: 'p_h/9' }[a] || `p_${a}`
}

test('每一項都有完整的 metadata：label／abbr／side／lowerIsBetter／decimals／column', () => {
  for (const c of ALL_STATS) {
    assert.deepEqual(Object.keys(c).sort(), ['abbr', 'column', 'decimals', 'label', 'lowerIsBetter', 'side'], c.label)
    assert.ok([0, 1, 2, 3].includes(c.decimals), c.label)
    assert.equal(typeof c.lowerIsBetter, 'boolean')
    assert.ok(c.column.startsWith(c.side === 'batter' ? 'b_' : 'p_'), c.label)
  }
  for (const side of ['batter', 'pitcher']) {
    const cols = ALL_STATS.filter((c) => c.side === side).map((c) => c.column)
    assert.equal(new Set(cols).size, cols.length, `${side} 的 column 不重複`)
  }
})

test('column 與改造前 batterColumn／pitcherColumn 的算法完全相同', () => {
  for (const c of BATTER_STATS) { assert.equal(c.column, oldBatterColumn(c.label)); assert.equal(batterColumn(c.label), c.column) }
  for (const c of PITCHER_STATS) { assert.equal(c.column, oldPitcherColumn(c.label)); assert.equal(pitcherColumn(c.label), c.column) }
  assert.equal(batterColumn('Errors (E)'), 'b_e') // 不在清單內的名稱仍用舊算法
  assert.equal(statColumn('pitcher', 'Saves + Holds (SV+HLD)'), 'p_svhld')
  assert.equal(statColumn('pitcher', 'nope'), null)
})

test('小數位數與改造前各處寫死的清單相同', () => {
  assert.deepEqual(abbrsWithDecimals(3).sort(), ['AVG', 'OBP', 'OBPA', 'OPS', 'SLG', 'WIN%'])
  assert.deepEqual(abbrsWithDecimals(2).sort(), ['BB/9', 'ERA', 'H/9', 'K/9', 'K/BB', 'WHIP'])
  assert.deepEqual(abbrsWithDecimals(1), ['IP'])
  assert.deepEqual(columnsWithDecimals(3).sort(), ['b_avg', 'b_obp', 'b_ops', 'b_slg', 'p_obpa', 'p_win%'])
  assert.deepEqual(columnsWithDecimals(2).sort(), ['p_bb/9', 'p_era', 'p_h/9', 'p_k/9', 'p_k/bb', 'p_whip'])
  assert.deepEqual(columnsWithDecimals(1), ['p_ip'])
  assert.deepEqual([...STAT_FORMAT_GUIDE.threeDecimalsNoLeadingZero].sort(), ['AVG', 'OBP', 'OBPA', 'OPS', 'SLG', 'WIN%'])
  assert.deepEqual([...STAT_FORMAT_GUIDE.twoDecimals].sort(), ['BB/9', 'ERA', 'FP', 'H/9', 'K/9', 'K/BB', 'WHIP'])
  assert.deepEqual(STAT_FORMAT_GUIDE.inningsNotation, ['IP'])
  // statDecimals：名稱、縮寫（大小寫）、欄位都查得到；FP 2 位；不認識的 0
  assert.equal(statDecimals('Batting Average (AVG)'), 3)
  assert.equal(statDecimals('era'), 2); assert.equal(statDecimals('K/BB'), 2); assert.equal(statDecimals('p_whip'), 2)
  assert.equal(statDecimals('IP'), 1); assert.equal(statDecimals('HR'), 0); assert.equal(statDecimals('FP'), 2); assert.equal(statDecimals('???'), 0)
  // 顯示格式不變
  assert.equal(formatStatDisplayValue(0.3333, 'AVG'), '.333')
  assert.equal(formatStatDisplayValue(3.456, 'Earned Run Average (ERA)'), '3.46')
  assert.equal(formatStatDisplayValue(12, 'HR'), 12)
})

test('越低越好的對戰統計欄位與改造前 matchupBoxDelta／對戰頁的清單相同', () => {
  const old = ['p_l', 'p_rl', 'p_bb', 'p_ibb', 'p_hbp', 'p_h', 'p_hr', 'p_ra', 'p_er', 'p_era', 'p_whip', 'p_bb/9', 'p_h/9', 'p_obpa', 'b_k', 'b_cs', 'b_gidp', 'b_e', 'b_so']
  assert.deepEqual([...LOWER_IS_BETTER_COLUMNS].sort(), old.sort())
  assert.equal(isLowerIsBetterColumn('P_ERA'), true)
  assert.equal(isLowerIsBetterColumn('p_k'), false)
  assert.equal(isLowerIsBetterColumn('b_avg'), false)
})

test('findStat：名稱、縮寫、欄位都查得到；縮寫兩邊都有時 side 決定', () => {
  assert.equal(findStat('Strikeouts (K)', 'pitcher').lowerIsBetter, false)
  assert.equal(findStat('k', 'batter').lowerIsBetter, true)
  assert.equal(findStat('p_k/9').abbr, 'K/9')
  assert.equal(findStat(''), null); assert.equal(findStat(null), null)
})

test('computeScores：越低越好的項目由 metadata 決定（ERA 低的贏、K 高的贏）', () => {
  const settings = { scoring_type: 'Head-to-Head', batter_categories: ['Strikeouts (K)'], pitcher_categories: ['Earned Run Average (ERA)', 'Strikeouts (K)'] }
  const A = { b_k: 3, p_outs: 27, p_era: '2.00', p_k: 10, p_er: 6, p_bb: 1, p_h: 5 }
  const B = { b_k: 5, p_outs: 27, p_era: '3.00', p_k: 8, p_er: 9, p_bb: 1, p_h: 5 }
  assert.deepEqual(computeScores(A, B, settings), { score_a: 3, score_b: 0, ties: 0 })
})
