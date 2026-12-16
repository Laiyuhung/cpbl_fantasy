import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

// #264：後台先發投手寫入走單一資料庫函式，不再自己 delete + insert。
// #321 之後規則在 adminCpbl 的 service.js（saveStartingPitchers），資料庫呼叫在 repo.js（replaceStartingPitchers）。
const service = fs.readFileSync(new URL('../src/lib/server/domains/adminCpbl/service.js', import.meta.url), 'utf8')
const repo = fs.readFileSync(new URL('../src/lib/server/domains/adminCpbl/repo.js', import.meta.url), 'utf8')
const save = service.slice(service.indexOf('export async function saveStartingPitchers'), service.indexOf('export async function deleteStartingPitcher'))
const repoFn = repo.slice(repo.indexOf('export const replaceStartingPitchers'), repo.indexOf('export const deleteStartingPitcher'))

test('POST 只呼叫 replace_starting_pitchers，沒有分開的 delete／insert', () => {
  assert.match(save, /repo\.replaceStartingPitchers\(/)
  assert.doesNotMatch(save, /repo\.(delete|insert)/)
  assert.match(save, /isIsoDate\(date\)/)
  assert.match(save, /res\?\.status \|\| 500/)
  assert.match(repoFn, /rpc\('replace_starting_pitchers'/)
})
