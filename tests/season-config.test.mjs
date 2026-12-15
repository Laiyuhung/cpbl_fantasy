import test from 'node:test'
import assert from 'node:assert/strict'
import { CURRENT_SEASON, DEFAULT_TIME_WINDOW, STAT_TIME_WINDOWS, RANK_TIME_WINDOWS, DRAFT_STAT_WINDOW } from '../src/lib/shared/season.js'
import { DRAFT_STAT_WINDOW as fromDraftConfig } from '../src/lib/shared/draftConfig.js'

test('季別設定：目前的值與各 API 原本寫死的字串完全相同（換季時改 CURRENT_SEASON 即可）', () => {
  assert.equal(CURRENT_SEASON, 2027)
  assert.equal(DEFAULT_TIME_WINDOW, '2027 Season')
  assert.deepEqual(STAT_TIME_WINDOWS, ['Today', 'Yesterday', 'Last 7 Days', 'Last 14 Days', 'Last 30 Days', '2027 Season', '2027 Spring Training', '2026 Season'])
  assert.deepEqual(RANK_TIME_WINDOWS, [...STAT_TIME_WINDOWS, '2025 Season'])
  assert.equal(DRAFT_STAT_WINDOW, '2026 Season')
  assert.equal(fromDraftConfig, DRAFT_STAT_WINDOW, 'draftConfig 仍可 import（相容）')
})

test('預設區間必須在可用區間內', () => {
  assert.ok(STAT_TIME_WINDOWS.includes(DEFAULT_TIME_WINDOW))
  assert.ok(RANK_TIME_WINDOWS.includes(DEFAULT_TIME_WINDOW))
  assert.ok(RANK_TIME_WINDOWS.includes(DRAFT_STAT_WINDOW))
})
