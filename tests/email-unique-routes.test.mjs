import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

// #211：信箱唯一性由資料庫的 managers_email_lower_uniq 把關。
// 這兩條路徑沒有現成的 route 測試環境（要 cookie、寄信），用原始碼檢查守住關鍵順序與錯誤碼處理。
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')

test('註冊：insert 遇到 23505 回 201（與「已註冊」「註冊成功」相同），不是 500', () => {
  const src = read('src/app/api/register/route.js')
  const at = src.indexOf("error.code === '23505'")
  assert.ok(at > 0, '要處理 23505')
  const block = src.slice(at, at + 200)
  assert.match(block, /status: 201/)
  assert.ok(at < src.indexOf('建立帳號失敗'), '23505 的判斷要在一般失敗（500）之前')
})

test('換信箱：兩封信都在 update 成功之後才寄；update 遇到 23505 回 409', () => {
  const src = read('src/app/api/user/profile/route.js')
  const update = src.indexOf(".update(updateData)")
  assert.ok(update > 0)
  for (const fn of ['await sendVerificationEmail(', 'await sendEmailChangedNoticeEmail(']) {
    const at = src.indexOf(fn)
    assert.ok(at > update, `${fn} 要在 update 之後`)
  }
  const at23505 = src.indexOf("error.code === '23505'")
  assert.ok(at23505 > update)
  assert.match(src.slice(at23505, at23505 + 250), /status: 409/)
})

// #178：「帳號存在」與「不存在」的回應時間要一致——寫入 token 與寄信必須在背景（after）做，不能在回應前 await。
test('忘記密碼／重寄驗證信：寫 token 與寄信都在 after() 裡，不在回應前等待', () => {
  for (const p of ['src/app/api/forgot-password/route.js', 'src/app/api/resend-verification/route.js']) {
    const src = read(p)
    const afterAt = src.indexOf('after(async')
    assert.ok(afterAt > 0, `${p} 要用 after()`)
    for (const needle of ['.update(', 'send']) {
      const first = src.indexOf(needle, src.indexOf('export async function POST'))
      assert.ok(first > afterAt, `${p}：${needle} 要在 after() 之內（之後）`)
    }
  }
})
