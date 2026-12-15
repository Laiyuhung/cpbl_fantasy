import test from 'node:test'
import assert from 'node:assert/strict'
import { validateTradeShape, validateTradeParties } from '../src/lib/shared/tradeValidation.js'
const { makeTradeTransition } = await import('../src/lib/server/domains/trade/repo.js')
const { ApiError } = await import('../src/lib/server/handler.js')

const base = { initiatorId: 'A', recipientId: 'B', initiatorIds: ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'], recipientIds: ['00000000-0000-4000-8000-000000000003'] }
const owners = (o) => new Map(Object.entries(o))
const ctx = { memberIds: ['A', 'B', 'C'], owners: owners({ '00000000-0000-4000-8000-000000000001': 'A', '00000000-0000-4000-8000-000000000002': 'A', '00000000-0000-4000-8000-000000000003': 'B', '00000000-0000-4000-8000-000000000009': 'C' }) }

test('正常的交易通過', () => {
  assert.equal(validateTradeShape(base), null)
  assert.equal(validateTradeParties({ ...base, ...ctx }), null)
  assert.equal(validateTradeParties({ ...base, ...ctx, initiatorIds: [], recipientIds: ['00000000-0000-4000-8000-000000000003'] }), null) // 單邊空名單（送人）
})
test('形狀：自己和自己、重複、雙方重疊、全空、過多、格式錯誤', () => {
  assert.match(validateTradeShape({ ...base, recipientId: 'A' }).error, /自己/)
  assert.match(validateTradeShape({ ...base, initiatorIds: ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001'] }).error, /重複/)
  assert.match(validateTradeShape({ ...base, recipientIds: ['00000000-0000-4000-8000-000000000001'] }).error, /同時出現/)
  assert.match(validateTradeShape({ ...base, initiatorIds: [], recipientIds: [] }).error, /至少/)
  assert.match(validateTradeShape({ ...base, initiatorIds: Array.from({ length: 31 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`) }).error, /最多/)
  for (const bad of [[{}], [null], [''], [-1], [1.5], [['a']], ['abc'], [1]]) assert.equal(validateTradeShape({ ...base, initiatorIds: bad }).status, 400, JSON.stringify(bad))
  assert.match(validateTradeShape({ ...base, initiatorIds: ['00000000-0000-4000-8000-000000000001'], recipientIds: ['00000000-0000-4000-8000-000000000001'] }).error, /同時出現/) // 大小寫不同也視為同一位
})
test('發起人不是成員 → 403；對象不是成員 → 400', () => {
  assert.equal(validateTradeParties({ ...base, ...ctx, memberIds: ['B'] }).status, 403)
  assert.equal(validateTradeParties({ ...base, ...ctx, memberIds: ['A'] }).status, 400)
})
test('把第三個人的球員放進交易 → 擋下（兩邊都驗）', () => {
  assert.match(validateTradeParties({ ...base, ...ctx, initiatorIds: ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000009'] }).error, /不屬於你/)
  assert.match(validateTradeParties({ ...base, ...ctx, recipientIds: ['00000000-0000-4000-8000-000000000009'] }).error, /不屬於對方/)
  assert.match(validateTradeParties({ ...base, ...ctx, initiatorIds: ['00000000-0000-4000-8000-000000000003'] }).error, /不屬於你/) // 對方的球員放在我這邊
})
test('球員沒有持有人（Waiver／FA／不存在）→ 擋下', () => {
  assert.equal(validateTradeParties({ ...base, ...ctx, owners: owners({ '00000000-0000-4000-8000-000000000001': 'A', '00000000-0000-4000-8000-000000000003': 'B' }) }).status, 400)
  assert.equal(validateTradeParties({ ...base, ...ctx, owners: owners({ '00000000-0000-4000-8000-000000000001': 'A', '00000000-0000-4000-8000-000000000002': null, '00000000-0000-4000-8000-000000000003': 'B' }) }).status, 400)
})

// 假的 pending_trade：只有目前狀態一致才會更新（模擬 .eq('status','pending')）
function fakeDb(initial) {
  const row = { id: 't1', status: initial }
  return {
    row,
    from: () => {
      let patch, filters = []
      const q = {
        update(p) { patch = p; return q },
        eq(c, v) { filters.push([c, v]); return q },
        select() { return q },
        then(res, rej) {
          const hit = filters.every(([c, v]) => row[c] === v)
          if (hit) Object.assign(row, patch)
          return Promise.resolve({ data: hit ? [{ id: row.id }] : [], error: null }).then(res, rej)
        },
      }
      return q
    },
  }
}
test('pending 的交易可以改狀態', async () => {
  const db = fakeDb('pending'); await makeTradeTransition('t1', { client: db })({ status: 'accepted' }); assert.equal(db.row.status, 'accepted')
})
test('同時取消與接受：先到的生效，後到的 409，不會把已取消的變成已接受', async () => {
  const db = fakeDb('pending')
  await makeTradeTransition('t1', { client: db })({ status: 'cancelled' })
  await assert.rejects(makeTradeTransition('t1', { client: db })({ status: 'accepted' }), (e) => e instanceof ApiError && e.status === 409)
  assert.equal(db.row.status, 'cancelled')
})
test('已經不是 pending（accepted／rejected／其他）一律 409', async () => {
  for (const s of ['accepted', 'rejected', 'cancelled', 'auto canceled - deadline past']) {
    const db = fakeDb(s); await assert.rejects(makeTradeTransition('t1', { client: db })({ status: 'cancelled' }), (e) => e.status === 409, s); assert.equal(db.row.status, s)
  }
})
test('資料庫錯誤原樣丟出', async () => {
  const db = { from: () => { const q = { update: () => q, eq: () => q, select: () => q, then: (r) => Promise.resolve({ data: null, error: new Error('db down') }).then(r) }; return q } }
  await assert.rejects(makeTradeTransition('t1', { client: db })({}), /db down/)
})
test('持有人比對不分 id 大小寫', () => {
  const up = '00000000-0000-4000-8000-00000000000A'
  const o = new Map([[up.toLowerCase(), 'A'], ['00000000-0000-4000-8000-000000000003', 'B']])
  assert.equal(validateTradeParties({ initiatorId: 'A', recipientId: 'B', initiatorIds: [up], recipientIds: ['00000000-0000-4000-8000-000000000003'], memberIds: ['A', 'B'], owners: o }), null)
})
