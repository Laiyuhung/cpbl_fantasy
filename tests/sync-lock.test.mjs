import test from 'node:test'
import assert from 'node:assert/strict'
import { fakeDb } from '../scripts/fake-db.mjs'
import * as live from '../src/lib/server/domains/adminCpbl/cpblLiveSync.js'
import * as trans from '../src/lib/server/domains/adminCpbl/cpblTransSync.js'

for (const [name, m, key] of [['即時同步', live, 'live_lock'], ['交易同步', trans, 'trans_lock']]) {
  const row = (db) => db.t?.cpbl_scrape_state?.find((r) => r.key === key)

  test(`${name}：鎖 120 秒內別人拿不到，過了就能接手`, async () => {
    const db = fakeDb()
    const t0 = new Date('2027-05-01T10:00:00.000Z')
    assert.equal(await m.claimLock(db, t0), true)
    assert.equal(await m.claimLock(db, new Date(t0.getTime() + 60_000)), false, '60 秒（舊的 55 秒已過）仍要被鎖住')
    assert.equal(await m.claimLock(db, new Date(t0.getTime() + 119_000)), false)
    assert.equal(await m.claimLock(db, new Date(t0.getTime() + 121_000)), true)
  })

  test(`${name}：只有持有者能釋放，不會把下一輪的鎖解掉`, async () => {
    const db = fakeDb()
    const t0 = new Date('2027-05-01T10:00:00.000Z')
    const t1 = new Date(t0.getTime() + 130_000) // 第一輪跑太久，鎖過期後被第二輪拿走
    assert.equal(await m.claimLock(db, t0), true)
    assert.equal(await m.claimLock(db, t1), true)
    await m.releaseLock(db, t0) // 第一輪結束才來釋放：不是持有者，不能動
    assert.equal(await m.claimLock(db, new Date(t1.getTime() + 10_000)), false, '第二輪的鎖還在')
    await m.releaseLock(db, t1) // 持有者釋放
    assert.equal(await m.claimLock(db, new Date(t1.getTime() + 20_000)), true)
  })
}

// 共用的租約鎖：直接測 createLease（key 與 ttl 可自訂）
import { createLease } from '../src/lib/server/domains/adminCpbl/scrapeLease.js'

test('createLease：不同 key 互不影響，ttl 可自訂', async () => {
  const db = fakeDb()
  const a = createLease('lock_a', 30_000)
  const b = createLease('lock_b', 30_000)
  const t0 = new Date('2027-05-01T10:00:00.000Z')
  assert.equal(await a.claim(db, t0), true)
  assert.equal(await b.claim(db, t0), true, '另一把鎖不受影響')
  assert.equal(await a.claim(db, new Date(t0.getTime() + 29_000)), false)
  assert.equal(await a.claim(db, new Date(t0.getTime() + 31_000)), true)
})
