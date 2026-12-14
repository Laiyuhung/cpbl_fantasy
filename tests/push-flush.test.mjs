import test from 'node:test'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import * as webpush from 'web-push'

const k = webpush.generateVAPIDKeys()
process.env.VAPID_PUBLIC_KEY = k.publicKey; process.env.VAPID_PRIVATE_KEY = k.privateKey
const { flushPendingPushes } = await import('../src/lib/server/push.js')

// 最小的假資料庫：記錄每一次寫入
function fakeDb({ notifications, subs, prefs = [], claimError = null, subsError = null, prefsError = null, writeError = null, releaseError = null }) {
  const writes = []
  const claims = []
  const read = (rows, error = null) => { const q = { select: () => q, is: () => q, gte: () => q, order: () => q, limit: () => q, in: () => q, then: (r) => Promise.resolve(error ? { data: null, error } : { data: rows, error: null }).then(r) }; return q }
  return {
    writes,
    claims,
    // 認領：資料庫函式 claim_pending_pushes（先把 pushed_at 標起來再回傳；同一批不會被第二次認領）
    rpc(name, args) {
      assert.equal(name, 'claim_pending_pushes')
      claims.push(args)
      if (claimError) return Promise.resolve({ data: null, error: claimError })
      const taken = notifications.splice(0, args.p_limit)
      return Promise.resolve({ data: taken, error: null })
    },
    from(t) {
      const q = read(t === 'notifications' ? notifications : t === 'push_subscriptions' ? subs : prefs, t === 'push_subscriptions' ? subsError : t === 'notification_prefs' ? prefsError : null)
      q.update = (patch) => ({ in: (c, ids) => { writes.push({ t, op: 'update', patch: Object.keys(patch)[0], value: Object.values(patch)[0], ids }); return Promise.resolve({ error: t === 'notifications' ? releaseError : writeError }) } })
      q.delete = () => ({ in: (c, ids) => { writes.push({ t, op: 'delete', ids }); return Promise.resolve({ error: writeError }) } })
      return q
    },
  }
}
const N = (i, mgr) => ({ id: `n${i}`, manager_id: mgr, kind: 'trade', title: 't', body: 'b', link: '/x' })

test('25 筆通知：先認領一次（limit 200）；批次寫入訂閱，通知不再逐批寫 pushed_at', async () => {
  const notifications = Array.from({ length: 25 }, (_, i) => N(i, i % 2 ? 'a' : 'b'))
  const subs = [{ id: 'sa1', manager_id: 'a' }, { id: 'sa2', manager_id: 'a' }, { id: 'sb1', manager_id: 'b' }]
  const db = fakeDb({ notifications, subs })
  const r = await flushPendingPushes(db, { send: async () => ({ ok: true }) })
  assert.equal(r.status, 'ok'); assert.equal(r.processed, 25)
  assert.equal(r.sent, 12 * 2 + 13 * 1) // a 有 2 個裝置（12 筆）、b 有 1 個（13 筆）
  assert.deepEqual(db.claims, [{ p_limit: 200 }])
  assert.equal(db.writes.filter((w) => w.t === 'notifications').length, 0) // 已在認領時標記，這裡不再寫
  assert.equal(db.writes.filter((w) => w.t === 'push_subscriptions' && w.op === 'update').length, 3) // last_ok_at 也是每批一次
})
test('第二輪（上一輪已認領走）拿不到同一批：不會重複送', async () => {
  const notifications = [N(1, 'a'), N(2, 'a')]
  const db = fakeDb({ notifications, subs: [{ id: 's', manager_id: 'a' }] })
  let sends = 0
  const send = async () => { sends++; return { ok: true } }
  const [r1, r2] = [await flushPendingPushes(db, { send }), await flushPendingPushes(db, { send })]
  assert.equal(r1.processed, 2); assert.equal(r2.status, 'idle'); assert.equal(sends, 2)
})
test('認領失敗（資料庫錯誤）：丟出錯誤，不送任何通知', async () => {
  let called = 0
  const db = fakeDb({ notifications: [N(1, 'a')], subs: [{ id: 's', manager_id: 'a' }], claimError: new Error('boom') })
  await assert.rejects(() => flushPendingPushes(db, { send: async () => { called++; return { ok: true } } }), /boom/)
  assert.equal(called, 0)
})
test('失效訂閱（404／410）：整批一次刪除；成功的不會被刪', async () => {
  const db = fakeDb({ notifications: [N(1, 'a'), N(2, 'a')], subs: [{ id: 'dead', manager_id: 'a' }, { id: 'live', manager_id: 'a' }] })
  const r = await flushPendingPushes(db, { send: async (s) => (s.id === 'dead' ? { ok: false, gone: true } : { ok: true }) })
  assert.equal(r.sent, 2)
  const del = db.writes.filter((w) => w.op === 'delete'); assert.equal(del.length, 1)
  assert.deepEqual([...new Set(del[0].ids)], ['dead'])
  assert.ok(db.writes.some((w) => w.patch === 'last_ok_at' && w.ids.every((i) => i === 'live')))
})
test('送出失敗但不是失效（暫時性錯誤）：不刪訂閱，仍標記已處理', async () => {
  const db = fakeDb({ notifications: [N(1, 'a')], subs: [{ id: 's', manager_id: 'a' }] })
  const r = await flushPendingPushes(db, { send: async () => ({ ok: false, gone: false, status: 500 }) })
  assert.equal(r.sent, 0); assert.equal(db.writes.filter((w) => w.op === 'delete').length, 0)
  assert.equal(db.writes.length, 0) // 通知已在認領時標記；沒有成功／失效的訂閱就沒有任何寫入
})
test('同一批的通知同時送出（最多 10 個同時，不會 200 個一起）', async () => {
  const notifications = Array.from({ length: 30 }, (_, i) => N(i, 'a'))
  let running = 0, peak = 0
  const send = async () => { running++; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 5)); running--; return { ok: true } }
  await flushPendingPushes(fakeDb({ notifications, subs: [{ id: 's', manager_id: 'a' }] }), { send })
  assert.equal(peak, 10)
})
test('推播總開關關閉或沒有訂閱：不送（通知已在認領時標記）', async () => {
  let called = 0
  const db = fakeDb({ notifications: [N(1, 'a'), N(2, 'z')], subs: [{ id: 's', manager_id: 'a' }], prefs: [{ manager_id: 'a', push_enabled: false }] })
  const r = await flushPendingPushes(db, { send: async () => { called++; return { ok: true } } })
  assert.equal(called, 0); assert.equal(r.sent, 0); assert.equal(r.processed, 2)
  assert.equal(db.writes.length, 0)
})

// #210：認領之後讀訂閱或偏好失敗 → 把認領放回去、丟錯，不送任何推播
for (const [name, opt] of [['讀訂閱失敗', { subsError: new Error('subs timeout') }], ['讀偏好失敗', { prefsError: new Error('prefs timeout') }]]) {
  test(`${name}：放回整批認領（pushed_at 設回 null）、丟出錯誤、沒有送出任何推播`, async () => {
    let called = 0
    const db = fakeDb({ notifications: [N(1, 'a'), N(2, 'b')], subs: [{ id: 's', manager_id: 'a' }], ...opt })
    await assert.rejects(() => flushPendingPushes(db, { send: async () => { called++; return { ok: true } } }), /timeout/)
    assert.equal(called, 0)
    const release = db.writes.filter((w) => w.t === 'notifications')
    assert.equal(release.length, 1)
    assert.deepEqual([release[0].patch, release[0].value, release[0].ids], ['pushed_at', null, ['n1', 'n2']])
  })
}
test('讀取失敗後放回認領也失敗：仍丟出原本的讀取錯誤（並記錄）', async () => {
  const orig = console.error; let logged = 0; console.error = () => { logged++ }
  try {
    const db = fakeDb({ notifications: [N(1, 'a')], subs: [], subsError: new Error('subs timeout'), releaseError: new Error('release failed') })
    await assert.rejects(() => flushPendingPushes(db, { send: async () => ({ ok: true }) }), /subs timeout/)
    assert.equal(logged, 1)
  } finally { console.error = orig }
})
test('批次結尾的訂閱寫入失敗：記錄並計入回傳的 writeErrors，其餘照常', async () => {
  const orig = console.error; console.error = () => {}
  try {
    const db = fakeDb({ notifications: [N(1, 'a')], subs: [{ id: 's', manager_id: 'a' }], writeError: new Error('write failed') })
    const r = await flushPendingPushes(db, { send: async () => ({ ok: true }) })
    assert.deepEqual([r.status, r.sent, r.writeErrors], ['ok', 1, 1])
  } finally { console.error = orig }
})

test('#233 時間預算用完：還沒送的通知放回去（pushed_at=null），不默默丟掉；已送的那組照常記錄', async () => {
  const notifications = Array.from({ length: 25 }, (_, i) => N(i, 'a'))
  const db = fakeDb({ notifications, subs: [{ id: 's', manager_id: 'a' }] })
  let t = 0
  const realNow = Date.now
  Date.now = () => (t += 15000) // 每次取時間前進 15 秒：第一組前還沒超過 20 秒預算（15），第二組前超過（30）
  try {
    const r = await flushPendingPushes(db, { send: async () => ({ ok: true }), budgetMs: 20000 })
    assert.equal(r.status, 'ok'); assert.equal(r.sent, 10); assert.equal(r.processed, 10); assert.equal(r.deferred, 15)
    const release = db.writes.find((w) => w.t === 'notifications')
    assert.ok(release && release.patch === 'pushed_at' && release.value === null)
    assert.equal(release.ids.length, 15)
  } finally { Date.now = realNow }
})
test('#233 預算沒用完時不放回任何通知；每個推播端點有逾時設定', async () => {
  const db = fakeDb({ notifications: [N(1, 'a')], subs: [{ id: 's', manager_id: 'a' }] })
  const r = await flushPendingPushes(db, { send: async () => ({ ok: true }) })
  assert.equal(r.deferred, undefined)
  assert.equal(db.writes.filter((w) => w.t === 'notifications').length, 0)
  const { SEND_TIMEOUT_MS, FLUSH_BUDGET_MS } = await import('../src/lib/server/push.js')
  assert.ok(SEND_TIMEOUT_MS > 0 && SEND_TIMEOUT_MS < FLUSH_BUDGET_MS && FLUSH_BUDGET_MS < 30000)
  assert.match(fs.readFileSync(new URL('../src/lib/server/push.js', import.meta.url), 'utf8'), /timeout: SEND_TIMEOUT_MS/)
})
