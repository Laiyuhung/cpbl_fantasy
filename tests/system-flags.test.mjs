import test from 'node:test'
import assert from 'node:assert/strict'
import { FLAGS, readFlag, getFlag, setFlag } from '../src/lib/server/systemFlags.js'

function fake({ row = null, error = null } = {}) {
  const written = []
  return {
    written,
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: row, error }) }) }),
      upsert: (v, o) => { written.push({ v, o }); return Promise.resolve({ error }) },
    }),
  }
}

test('沒有這一列：通知預設開、其他開關預設關', async () => {
  for (const [name, expected] of [['notifications', true], ['renew', false], ['maintenance', false], ['disableCreateLeague', false], ['forceDefaultPlayerPhoto', false], ['rating', false]]) {
    assert.equal((await readFlag(name, fake())).value, expected, name)
  }
})

test('預設開的開關只有明確 false 才算關；預設關的只有明確 true 才算開', async () => {
  assert.equal((await readFlag('notifications', fake({ row: { value_bool: false } }))).value, false)
  assert.equal((await readFlag('notifications', fake({ row: { value_bool: null } }))).value, true)
  assert.equal((await readFlag('renew', fake({ row: { value_bool: true } }))).value, true)
  assert.equal((await readFlag('renew', fake({ row: { value_bool: null } }))).value, false)
})

test('讀取失敗：readFlag 回預設值並帶 error；getFlag 只回預設值（不丟錯）', async () => {
  const bad = fake({ error: new Error('db down') })
  const r = await readFlag('notifications', bad)
  assert.equal(r.value, true)
  assert.ok(r.error)
  const orig = console.error; console.error = () => {}
  try { assert.equal(await getFlag('renew', bad), false) } finally { console.error = orig }
})

test('setFlag：upsert 到正確的 key、轉成布林、帶 updated_at；未知開關丟錯', async () => {
  const db = fake()
  const { error } = await setFlag('maintenance', 1, db)
  assert.equal(error, null)
  assert.equal(db.written[0].v.key, 'under_maintenance')
  assert.equal(db.written[0].v.value_bool, true)
  assert.ok(db.written[0].v.updated_at)
  assert.deepEqual(db.written[0].o, { onConflict: 'key' })
  await assert.rejects(setFlag('nope', true, db), /未知的系統開關/)
})

test('key 與既有資料一致（不可改名）', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(FLAGS).map(([k, v]) => [k, v.key])), {
    notifications: 'notifications_enabled', renew: 'renew_enabled', maintenance: 'under_maintenance',
    disableCreateLeague: 'disable_create_league', forceDefaultPlayerPhoto: 'force_default_player_photo', rating: 'rating_enabled',
  })
})
