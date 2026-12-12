import test from 'node:test'
import assert from 'node:assert/strict'
import * as webpush from 'web-push'

const k = webpush.generateVAPIDKeys()
process.env.VAPID_PUBLIC_KEY = k.publicKey; process.env.VAPID_PRIVATE_KEY = k.privateKey
const { flushPendingPushes } = await import('../src/lib/server/push.js')

// 最小的假資料庫：記錄每一次寫入
function fakeDb({ notifications, subs, prefs = [] }) {
  const writes = []
  const read = (rows) => { const q = { select: () => q, is: () => q, gte: () => q, order: () => q, limit: () => q, in: () => q, then: (r) => Promise.resolve({ data: rows, error: null }).then(r) }; return q }
  return {
    writes,
    from(t) {
      const q = read(t === 'notifications' ? notifications : t === 'push_subscriptions' ? subs : prefs)
      q.update = (patch) => ({ in: (c, ids) => { writes.push({ t, op: 'update', patch: Object.keys(patch)[0], ids }); return Promise.resolve({}) } })
      q.delete = () => ({ in: (c, ids) => { writes.push({ t, op: 'delete', ids }); return Promise.resolve({}) } })
      return q
    },
  }
}
const N = (i, mgr) => ({ id: `n${i}`, manager_id: mgr, kind: 'trade', title: 't', body: 'b', link: '/x' })

test('250 筆通知：批次寫入，不是每筆一次；全部都標記已處理；順序與數量正確', async () => {
  const notifications = Array.from({ length: 25 }, (_, i) => N(i, i % 2 ? 'a' : 'b'))
  const subs = [{ id: 'sa1', manager_id: 'a' }, { id: 'sa2', manager_id: 'a' }, { id: 'sb1', manager_id: 'b' }]
  const db = fakeDb({ notifications, subs })
  const r = await flushPendingPushes(db, { send: async () => ({ ok: true }) })
  assert.equal(r.status, 'ok'); assert.equal(r.processed, 25)
  assert.equal(r.sent, 12 * 2 + 13 * 1) // a 有 2 個裝置（12 筆）、b 有 1 個（13 筆）
  const pushed = db.writes.filter((w) => w.t === 'notifications')
  assert.equal(pushed.length, 3) // 25 筆 / 每批 10 = 3 次寫入（原本 25 次）
  assert.deepEqual(pushed.flatMap((w) => w.ids), notifications.map((n) => n.id))
  assert.ok(pushed.every((w) => w.patch === 'pushed_at'))
  assert.equal(db.writes.filter((w) => w.t === 'push_subscriptions' && w.op === 'update').length, 3) // last_ok_at 也是每批一次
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
  assert.deepEqual(db.writes.map((w) => w.patch), ['pushed_at'])
})
test('同一批的通知同時送出（最多 10 個同時，不會 200 個一起）', async () => {
  const notifications = Array.from({ length: 30 }, (_, i) => N(i, 'a'))
  let running = 0, peak = 0
  const send = async () => { running++; peak = Math.max(peak, running); await new Promise((r) => setTimeout(r, 5)); running--; return { ok: true } }
  await flushPendingPushes(fakeDb({ notifications, subs: [{ id: 's', manager_id: 'a' }] }), { send })
  assert.equal(peak, 10)
})
test('推播總開關關閉或沒有訂閱：不送、仍標記已處理', async () => {
  let called = 0
  const db = fakeDb({ notifications: [N(1, 'a'), N(2, 'z')], subs: [{ id: 's', manager_id: 'a' }], prefs: [{ manager_id: 'a', push_enabled: false }] })
  const r = await flushPendingPushes(db, { send: async () => { called++; return { ok: true } } })
  assert.equal(called, 0); assert.equal(r.sent, 0); assert.equal(r.processed, 2)
  assert.deepEqual(db.writes.find((w) => w.t === 'notifications').ids, ['n1', 'n2'])
})
