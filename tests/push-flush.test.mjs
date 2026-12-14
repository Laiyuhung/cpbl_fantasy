import test from 'node:test'
import assert from 'node:assert/strict'
import * as webpush from 'web-push'

const k = webpush.generateVAPIDKeys()
process.env.VAPID_PUBLIC_KEY = k.publicKey; process.env.VAPID_PRIVATE_KEY = k.privateKey
const { flushPendingPushes } = await import('../src/lib/server/push.js')

// 最小的假資料庫：記錄每一次寫入
function fakeDb({ notifications, subs, prefs = [], claimError = null }) {
  const writes = []
  const claims = []
  const read = (rows) => { const q = { select: () => q, is: () => q, gte: () => q, order: () => q, limit: () => q, in: () => q, then: (r) => Promise.resolve({ data: rows, error: null }).then(r) }; return q }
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
      const q = read(t === 'notifications' ? notifications : t === 'push_subscriptions' ? subs : prefs)
      q.update = (patch) => ({ in: (c, ids) => { writes.push({ t, op: 'update', patch: Object.keys(patch)[0], ids }); return Promise.resolve({}) } })
      q.delete = () => ({ in: (c, ids) => { writes.push({ t, op: 'delete', ids }); return Promise.resolve({}) } })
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
