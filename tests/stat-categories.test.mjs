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
