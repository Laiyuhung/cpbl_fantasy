import test from 'node:test'
import assert from 'node:assert/strict'
import { NOTIFICATION_KINDS, NOTIFICATION_KIND_IDS, PREF_KIND_IDS, isNotificationKind, kindIcon } from '../src/lib/shared/notificationKinds.js'
import { notify } from '../src/lib/server/notify.js'

test('種類清單：id 不重複，有開關的都有設定頁與教學頁說明', () => {
  assert.equal(new Set(NOTIFICATION_KIND_IDS).size, NOTIFICATION_KIND_IDS.length)
  for (const k of NOTIFICATION_KINDS.filter((x) => x.pref)) {
    assert.ok(k.prefLabel && k.prefDesc && k.guideDesc && k.icon && k.label, k.id)
  }
  assert.deepEqual(PREF_KIND_IDS, ['trade', 'waiver', 'move', 'league', 'draft', 'highlight'])
  assert.ok(NOTIFICATION_KIND_IDS.includes('system'))
})

test('isNotificationKind／kindIcon', () => {
  assert.equal(isNotificationKind('trade'), true)
  assert.equal(isNotificationKind('nope'), false)
  assert.equal(kindIcon('move'), '👥')
  assert.equal(kindIcon('nope'), '🔔')
})

test('notify：呼叫 notify_one 並帶對應參數；未知種類不送出', async () => {
  const calls = []
  const db = { rpc: (fn, args) => { calls.push({ fn, args }); return Promise.resolve({ error: null }) } }
  const r = await notify({ managerId: 'm', leagueId: 'l', kind: 'league', title: 't', body: 'b', link: '/x', dedupe: 'd' }, db)
  assert.equal(r.error, null)
  assert.deepEqual(calls[0], { fn: 'notify_one', args: { p_manager: 'm', p_league: 'l', p_kind: 'league', p_title: 't', p_body: 'b', p_link: '/x', p_dedupe: 'd' } })
  const bad = await notify({ managerId: 'm', kind: 'bogus', title: 't' }, db)
  assert.ok(bad.error)
  assert.equal(calls.length, 1)
  const failing = await notify({ managerId: 'm', kind: 'trade', title: 't' }, { rpc: () => Promise.resolve({ error: new Error('x') }) })
  assert.ok(failing.error)
})
