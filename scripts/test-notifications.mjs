// 通知推播流程的邏輯測試（不打網路、不碰資料庫）：用最小的假資料庫驗證 flushPendingPushes 的決策。
//   node --no-warnings --conditions=react-server scripts/test-notifications.mjs
import './ensure-react-server.mjs' // 必須是第一個 import
import { flushPendingPushes, pushConfigured } from '../src/lib/server/push.js'

let pass = 0, fail = 0
const ok = (c, n, x) => { if (c) pass++; else { fail++; console.log('✗', n, x ?? '') } }

function fakeDb({ notifications, subs, prefs }) {
  const updates = []
  const mk = (rows) => {
    const q = { _rows: rows, _filters: [], select() { return q }, is() { return q }, gte() { return q }, order() { return q }, limit() { return q }, in() { return q },
      then(res) { return Promise.resolve({ data: q._rows, error: null }).then(res) } }
    return q
  }
  return {
    updates,
    // claim_pending_pushes：認領＝把這批標成已推播並回傳（記成一次 pushed_at 更新，保持下面的檢查不變）
    rpc(name) {
      const rows = notifications
      if (rows.length) updates.push({ t: 'notifications', patch: { pushed_at: 'claimed' }, ids: rows.map((r) => r.id), id: rows[0].id })
      return Promise.resolve({ data: rows, error: null })
    },
    from(t) {
      if (t === 'notifications') {
        const q = mk(notifications)
        q.update = (patch) => ({ eq: (c, v) => { updates.push({ t, patch, ids: [v], id: v }); return Promise.resolve({ error: null }) }, in: (c, v) => { updates.push({ t, patch, ids: v, id: v[0] }); return Promise.resolve({ error: null }) } })
        return q
      }
      if (t === 'push_subscriptions') { const q = mk(subs); q.update = (patch) => ({ eq: () => Promise.resolve({}), in: (c, v) => { updates.push({ t, patch, ids: v }); return Promise.resolve({}) } }); q.delete = () => ({ eq: () => Promise.resolve({}), in: (c, v) => { updates.push({ t, del: true, ids: v }); return Promise.resolve({}) } }); return q }
      return mk(prefs)
    },
  }
}

// 沒設定 VAPID：整個略過
delete process.env.VAPID_PRIVATE_KEY; delete process.env.VAPID_PUBLIC_KEY; delete process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
ok(pushConfigured() === false, 'A1 沒有金鑰 → 未設定')
const r0 = await flushPendingPushes(fakeDb({ notifications: [], subs: [], prefs: [] }))
ok(r0.status === 'not_configured' && r0.sent === 0, 'A2 未設定時不處理也不報錯', JSON.stringify(r0))

// 設定金鑰（測試用隨機金鑰；因為模組快取了 configured，需要新的 import）
const webpush = await import('web-push')
const k = webpush.generateVAPIDKeys()
process.env.VAPID_PUBLIC_KEY = k.publicKey; process.env.VAPID_PRIVATE_KEY = k.privateKey
const m = await import('../src/lib/server/push.js?fresh=1')
ok(m.pushConfigured() === true, 'B1 有金鑰 → 已設定')

const N = (id, mgr) => ({ id, manager_id: mgr, kind: 'trade', title: 't', body: 'b', link: '/x' })
// 沒有任何通知
let db = fakeDb({ notifications: [], subs: [], prefs: [] })
let r = await m.flushPendingPushes(db)
ok(r.status === 'idle' && r.processed === 0, 'B2 沒有未推播通知 → idle', JSON.stringify(r))
// 收件人沒有訂閱：標記已處理（不會一直重試）
db = fakeDb({ notifications: [N('n1', 'a')], subs: [], prefs: [] })
r = await m.flushPendingPushes(db)
ok(r.processed === 1 && r.sent === 0 && db.updates.length === 1 && db.updates[0].id === 'n1' && db.updates[0].patch.pushed_at, 'B3 沒有訂閱 → 標記 pushed_at、不送', JSON.stringify([r, db.updates]))
// 推播總開關關閉：即使有訂閱也不送
db = fakeDb({ notifications: [N('n2', 'a')], subs: [{ id: 's1', manager_id: 'a', endpoint: 'https://127.0.0.1:9/x', p256dh: 'p', auth: 'a' }], prefs: [{ manager_id: 'a', push_enabled: false }] })
r = await m.flushPendingPushes(db)
ok(r.sent === 0 && db.updates.length === 1, 'B4 推播總開關關閉 → 不送、仍標記已處理', JSON.stringify(r))
// 有訂閱但送不出去（假端點）：不會丟例外、仍標記已處理
db = fakeDb({ notifications: [N('n3', 'a')], subs: [{ id: 's1', manager_id: 'a', endpoint: 'https://127.0.0.1:9/x', p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' }], prefs: [] })
r = await m.flushPendingPushes(db)
ok(r.status === 'ok' && r.sent === 0 && db.updates.length === 1, 'B5 送出失敗不丟例外、仍標記已處理', JSON.stringify(r))

console.log(`通過 ${pass} 項，失敗 ${fail} 項`)
process.exit(fail ? 1 : 0)
