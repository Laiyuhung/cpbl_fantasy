import test from 'node:test'
import assert from 'node:assert/strict'
import { checkDailyEmailQuota, MAX_DAILY_EMAILS } from '../src/lib/server/emailRateLimit.js'

// 台灣 2026-12-14 00:30 = UTC 2026-12-13 16:30：與「同一天」的判斷要看台灣日期，不管伺服器在哪個時區
test('每日寄信上限：同一個台灣日期內累計、跨過台灣午夜歸零（與伺服器時區無關）', () => {
  const RealDate = Date
  const saved = process.env.TZ
  try {
    for (const tz of ['UTC', 'Asia/Taipei', 'America/Los_Angeles']) {
      process.env.TZ = tz
      const fixed = new RealDate('2026-12-13T16:30:00Z').getTime() // 台灣 12/14 00:30
      globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [fixed])) } static now() { return fixed } }
      // 台灣 12/14 00:10 寄過（同一天）→ 累計
      const same = checkDailyEmailQuota({ last_verification_email_sent_at: '2026-12-13T16:10:00Z', verification_email_sent_count: MAX_DAILY_EMAILS })
      assert.equal(same.allowed, false, tz)
      // 台灣 12/13 23:50 寄過（前一天）→ 歸零
      const prev = checkDailyEmailQuota({ last_verification_email_sent_at: '2026-12-13T15:50:00Z', verification_email_sent_count: MAX_DAILY_EMAILS })
      assert.equal(prev.allowed, true, tz)
      assert.equal(prev.nextCount, 1, tz)
    }
  } finally {
    globalThis.Date = RealDate
    if (saved === undefined) delete process.env.TZ; else process.env.TZ = saved
  }
})
