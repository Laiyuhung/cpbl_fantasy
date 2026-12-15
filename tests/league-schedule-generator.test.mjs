import test from 'node:test'
import assert from 'node:assert/strict'
import { generateLeagueSchedule } from '../src/lib/shared/leagueSchedule.js'

test('沒有開始日：回空賽程', () => {
  assert.deepEqual(generateLeagueSchedule(null, null, null).schedule, [])
  assert.deepEqual(generateLeagueSchedule('abc', null, null).schedule, [])
})

test('例行賽每 7 天一週，最後一週在季後賽前一天結束，接著補賽週與季後賽', () => {
  const { schedule } = generateLeagueSchedule('2027.3.29', '2027.5.3', '4 teams - 2 weeks')
  const reg = schedule.filter((w) => w.week_type === 'regular_season')
  assert.equal(reg.length, 5)
  assert.equal(reg[0].week_start, '2027-03-29')
  assert.equal(reg[0].week_end, '2027-04-04')
  assert.equal(reg[4].week_end, '2027-05-02', '最後一週到季後賽前一天')
  const makeup = schedule.find((w) => w.week_type === 'makeup')
  assert.equal(makeup.week_start, '2027-05-03')
  const po = schedule.filter((w) => w.week_type === 'playoffs')
  assert.deepEqual(po.map((w) => w.week_label), ['Semifinal', 'Final'])
  assert.equal(po[0].week_start, '2027-05-10')
  assert.deepEqual(schedule.map((w) => w.week_number), [1, 2, 3, 4, 5, 6, 7, 8])
})

test('沒有季後賽（No playoffs）：不產生補賽週與季後賽', () => {
  const { schedule } = generateLeagueSchedule('2027.3.29', '2027.5.3', 'No playoffs')
  assert.ok(schedule.every((w) => w.week_type === 'regular_season'))
})

test('結果與執行環境時區無關（日期用 UTC 運算）', () => {
  const saved = process.env.TZ
  try {
    const out = {}
    for (const tz of ['UTC', 'Asia/Taipei', 'America/Los_Angeles']) {
      process.env.TZ = tz
      out[tz] = JSON.stringify(generateLeagueSchedule('2027.3.29', '2027.5.3', '4 teams - 2 weeks'))
    }
    assert.equal(out['Asia/Taipei'], out.UTC)
    assert.equal(out['America/Los_Angeles'], out.UTC)
  } finally {
    if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved
  }
})
