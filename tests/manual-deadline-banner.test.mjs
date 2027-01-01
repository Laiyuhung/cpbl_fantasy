// #511：登錄期限的頁面醒目標示（前 7 天起、逾期、已送出不顯示；管理員與成員的說法不同）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { deadlineBanner, DEADLINE_BANNER_DAYS, manualDeadlineToIso } from '../src/lib/shared/manualDraftDeadline.js'
import { taiwanDateTimeToUtc } from '../src/lib/shared/taiwanDate.js'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const deadline = manualDeadlineToIso('2027-03-10') // 3/10 23:59（台灣）
const at = (date, time = '10:00') => taiwanDateTimeToUtc(date, time).getTime()

test('前 7 天起顯示：8 天前不顯示；7～2 天黃色（warn）；前 1 天、當天、逾期紅色（danger）；文字寫出還剩幾天', () => {
  assert.equal(DEADLINE_BANNER_DAYS, 7)
  assert.equal(deadlineBanner({ deadline, state: 'draft', now: at('2027-03-02') }), null, '8 天前')
  for (const [day, left] of [['2027-03-03', 7], ['2027-03-05', 5], ['2027-03-08', 2]]) {
    const b = deadlineBanner({ deadline, state: 'draft', now: at(day) })
    assert.equal(b.tone, 'warn'); assert.equal(b.daysLeft, left); assert.equal(b.title, `登錄期限還有 ${left} 天`)
    assert.match(b.detail, /3\/10 23:59 截止/)
  }
  const tomorrow = deadlineBanner({ deadline, state: 'draft', now: at('2027-03-09') })
  assert.equal(tomorrow.tone, 'danger'); assert.equal(tomorrow.title, '登錄期限是明天')
  const today = deadlineBanner({ deadline, state: 'draft', now: at('2027-03-10', '23:30') })
  assert.equal(today.tone, 'danger'); assert.equal(today.daysLeft, 0); assert.equal(today.title, '今天 23:59 是登錄期限')
  const late = deadlineBanner({ deadline, state: 'draft', now: at('2027-03-13') })
  assert.equal(late.tone, 'danger'); assert.equal(late.daysLeft, -3); assert.equal(late.title, '已逾期 3 天')
  assert.match(late.detail, /過了期限仍可登錄/)
})

test('不顯示：已送出、沒設定期限、期限格式不對；尚未開始與登錄中的行動文字不同；管理員與成員的說法不同', () => {
  assert.equal(deadlineBanner({ deadline, state: 'submitted', now: at('2027-03-09') }), null)
  assert.equal(deadlineBanner({ deadline: null, state: 'draft', now: at('2027-03-09') }), null)
  assert.equal(deadlineBanner({ deadline: 'not a date', state: 'draft', now: at('2027-03-09') }), null)
  const now = at('2027-03-06')
  assert.match(deadlineBanner({ deadline, state: 'none', isAdmin: true, now }).detail, /請開始登錄選秀結果/)
  assert.match(deadlineBanner({ deadline, state: 'draft', isAdmin: true, now }).detail, /請完成並送出選秀結果/)
  assert.match(deadlineBanner({ deadline, state: 'draft', isAdmin: false, now }).detail, /管理員還沒送出選秀結果/)
})

test('硬停止：優先於一般期限與逾期；已送出仍不顯示；管理員「無法再送出、請聯絡網站管理員」，成員「已超過登錄期限、請聯絡聯盟管理員」；任何情況都沒有誤導文字', () => {
  const now = at('2027-03-13') // 已逾期 3 天
  const admin = deadlineBanner({ deadline, state: 'draft', isAdmin: true, pastHardStop: true, now })
  assert.equal(admin.tone, 'danger'); assert.equal(admin.hardStop, true)
  assert.match(admin.detail, /無法再送出登錄，請聯絡網站管理員/)
  const member = deadlineBanner({ deadline, state: 'draft', isAdmin: false, pastHardStop: true, now })
  assert.equal(member.title, '已超過登錄期限'); assert.match(member.detail, /請聯絡聯盟管理員/)
  assert.equal(deadlineBanner({ deadline, state: 'submitted', isAdmin: true, pastHardStop: true, now }), null, '已送出就不提醒')
  // 沒有設定期限、期限還沒到（資料不一致）也是硬停止優先；尚未開始、登錄中、管理員、成員全部組合都不能出現仍可送出的文字
  for (const d of [null, deadline]) for (const state of ['none', 'draft']) for (const isAdmin of [true, false]) for (const day of ['2027-03-05', '2027-03-13']) {
    const b = deadlineBanner({ deadline: d, state, isAdmin, pastHardStop: true, now: at(day) })
    assert.equal(b.hardStop, true)
    assert.doesNotMatch(`${b.title}${b.detail}`, /仍可登錄|請開始登錄|請完成並送出|還沒送出選秀結果|還有 \d+ 天/)
  }
  // 沒到硬停止時行為不變（仍可登錄）
  assert.match(deadlineBanner({ deadline, state: 'draft', isAdmin: true, pastHardStop: false, now }).detail, /過了期限仍可登錄/)
})

test('台灣日期：UTC 還是前一天的台灣凌晨也算台灣那一天（期限當天 00:30 台灣時間 → 今天是期限）', () => {
  const b = deadlineBanner({ deadline, state: 'draft', now: at('2027-03-10', '00:30') })
  assert.equal(b.daysLeft, 0)
})

test('接線：硬停止後三處一致——橫幅吃 pastHardStop、登錄頁沒有另一段重複的硬停止文字、開始登錄與送出按鈕停用、狀態卡不再引導開始登錄', () => {
  assert.match(read('src/components/offlineDraft/DeadlineBanner.js'), /pastHardStop: Boolean\(info\?\.pastHardStop\)/)
  const page = read('src/components/offlineDraft/OfflineDraftPage.js')
  assert.doesNotMatch(page, /已經到了開始計分日的前 1 天，不能再送出登錄/, '只由橫幅顯示，不重複')
  assert.match(page, /disabled=\{busy === 'start' \|\| info\.pastHardStop\}/, '開始登錄按鈕')
  assert.match(page, /disabled=\{dirty \|\| Boolean\(busy\) \|\| info\.pastHardStop\} onClick=\{\(\) => setShowPreview\(true\)\}>預覽並送出/, '預覽並送出按鈕')
  const panel = read('src/components/offlineDraft/OfflineDraftPanel.js')
  assert.match(panel, /const stopped = info\.pastHardStop && info\.state !== 'submitted'/)
  assert.match(panel, /stopped \? '查看登錄狀態'/)
})

test('接線：狀態卡（聯盟概覽／設定頁）與登錄頁都放 DeadlineBanner，元件是 role=alert 且帶色調', () => {
  assert.match(read('src/components/offlineDraft/OfflineDraftPanel.js'), /<DeadlineBanner info=\{info\}/)
  assert.match(read('src/components/offlineDraft/OfflineDraftPage.js'), /<DeadlineBanner info=\{info\}/)
  const c = read('src/components/offlineDraft/DeadlineBanner.js')
  assert.match(c, /role="alert"/); assert.match(c, /data-tone=\{b\.tone\}/); assert.match(c, /deadlineBanner\(/)
})
