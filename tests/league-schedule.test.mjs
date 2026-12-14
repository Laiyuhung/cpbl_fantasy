import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeSchedule } from '../src/lib/shared/leagueSchedule.js'

const week = (n, extra = {}) => ({ week_number: n, week_type: 'regular_season', week_start: '2027-03-29', week_end: '2027-04-04', week_label: `Week ${n}`, ...extra })

test('合法的賽程整理成乾淨的列', () => {
  const r = normalizeSchedule([week(1), week(2, { week_start: '2027-04-05T00:00:00Z', week_end: '2027-04-11', week_label: undefined, junk: 'x' })])
  assert.equal(r.error, undefined)
  assert.equal(r.rows.length, 2)
  assert.deepEqual(r.rows[1], { week_number: 2, week_type: 'regular_season', week_start: '2027-04-05', week_end: '2027-04-11', week_label: null })
})

test('不合法的賽程一律擋下', () => {
  for (const bad of [null, [], 'x', [null], [week(1), week(1)], [week(0)], [week(1.5)], [week('1')],
    [week(1, { week_type: 'hack' })], [week(1, { week_start: '2027-13-40' })], [week(1, { week_end: '' })],
    [week(1, { week_start: '2027-05-01', week_end: '2027-04-01' })], [week(1, { week_label: 'x'.repeat(51) })],
    Array.from({ length: 61 }, (_, i) => week(i + 1))]) {
    assert.ok(normalizeSchedule(bad).error, JSON.stringify(bad).slice(0, 60))
  }
})
