import test from 'node:test'
import assert from 'node:assert/strict'
import { draftPickDurationSeconds } from '../src/lib/shared/draftConfig.js'

// 這張表也用同一組輸入對照過資料庫函式 draft_pick_duration_seconds 的實際結果
export const CASES = [
  ['1 Minute', 70], ['2 Minutes', 130], ['3 Minutes', 190], ['30 Seconds', 40], ['45 seconds', 55],
  ['', 70], [null, 70], ['Minute', 70], ['Seconds', 70], ['abc', 70], ['10', 70], ['1 Hour', 70],
]

test('draftPickDurationSeconds：各種輸入（與 SQL draft_pick_duration_seconds 一致）', () => {
  for (const [input, expected] of CASES) assert.equal(draftPickDurationSeconds(input), expected, String(input))
})
