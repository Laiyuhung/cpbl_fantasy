import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

// #264：後台先發投手寫入走單一資料庫函式，route 不再自己 delete + insert
const src = fs.readFileSync(new URL('../src/app/api/admin/starting-pitcher/route.js', import.meta.url), 'utf8')
const post = src.slice(src.indexOf('export async function POST'), src.indexOf('export async function DELETE'))

test('POST 只呼叫 replace_starting_pitchers，沒有分開的 delete／insert', () => {
  assert.match(post, /rpc\('replace_starting_pitchers'/)
  assert.doesNotMatch(post, /\.delete\(\)/)
  assert.doesNotMatch(post, /\.insert\(/)
  assert.match(post, /isIsoDate\(date\)/)
  assert.match(post, /status: res\?\.status \|\| 500/)
})
