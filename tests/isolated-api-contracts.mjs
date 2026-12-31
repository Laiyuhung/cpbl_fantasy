import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { register } from 'node:module'

register('./relative-resolver.mjs', import.meta.url)

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://isolated.test'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'isolated-fixture-key'
const playerId = '11111111-1111-4111-8111-111111111111'
let insertedPlayer = null
let queueInsertAttempts = 0

mock.module(new URL('../src/lib/server/auth.js', import.meta.url), {
  namedExports: {
    getSessionUserId: async () => null,
    isSiteAdmin: async () => true,
    isSiteAdminFresh: async () => true,
    requireLeagueMember: async () => ({ userId: 'fixture-manager' }),
    requireLeagueRole: async () => ({ userId: 'fixture-manager', role: 'Commissioner' }),
    requireSiteAdmin: async () => ({ userId: 'fixture-admin' }),
    requireSelf: async () => ({ userId: 'fixture-manager' }),
    requireSelfInLeague: async () => ({ userId: 'fixture-manager' }),
  },
})

const realFetch = globalThis.fetch
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input))
  assert.equal(url.origin, 'https://isolated.test', 'test must not contact a real service')
  const table = url.pathname.split('/').at(-1)
  const method = init.method || 'GET'
  if (table === 'player_list' && method === 'POST') {
    insertedPlayer = JSON.parse(init.body)
    return new Response(JSON.stringify({ player_id: playerId }), { status: 201, headers: { 'content-type': 'application/json' } })
  }
  if (table === 'player_list') return new Response(JSON.stringify([{ name: '測試打者', batter_or_pitcher: 'batter' }]), { status: 200, headers: { 'content-type': 'application/json' } })
  if (table === 'batting_stats') return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
  if (table === 'draft_queues' && method === 'POST') {
    queueInsertAttempts++
    return new Response(JSON.stringify({ code: '23505', message: 'duplicate key value violates unique constraint' }), { status: 409, headers: { 'content-type': 'application/json' } })
  }
  if (table === 'draft_queues') return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })
  // 加入待選清單前先確認不是手動登錄聯盟（#503 P2）：這裡是線上即時選秀聯盟
  if (table === 'league_settings' && method === 'GET') return new Response(JSON.stringify([{ draft_type: 'Live Draft' }]), { status: 200, headers: { 'content-type': 'application/json' } })
  throw new Error(`Unexpected fixture table: ${table} ${method}`)
}

try {
  const [{ POST: postPlayer }, { POST: postStats }, { POST: postQueue }] = await Promise.all([
    import('../src/app/api/playerslist/route.js'),
    import('../src/app/api/playerStats/route.js'),
    import('../src/app/api/league/[leagueId]/draft/queue/route.js'),
  ])
  const playerResponse = await postPlayer(new Request('http://localhost/api/playerslist', { method: 'POST', body: JSON.stringify({ Name: '測試打者', B_or_P: 'batter' }) }))
  const playerBody = await playerResponse.json()
  assert.equal(playerResponse.status, 200)
  assert.equal(playerBody.player_id, playerId)
  assert.equal(insertedPlayer.name, '測試打者')
  assert.equal(insertedPlayer.batter_or_pitcher, 'batter')
  assert.equal(Object.hasOwn(insertedPlayer, 'Player_no'), false)
  console.log('playerslist POST:', playerResponse.status, 'player_id verified')

  const statsResponse = await postStats(new Request('http://localhost/api/playerStats', { method: 'POST', body: JSON.stringify({ type: 'batter', from: '2026-01-01', to: '2026-01-02' }) }))
  const statsBody = await statsResponse.json()
  assert.equal(statsResponse.status, 200)
  assert.ok(Array.isArray(statsBody))
  assert.equal(statsBody[0].name, '測試打者')
  assert.equal(statsBody[0].AB, 0)
  console.log('playerStats POST:', statsResponse.status, 'array contract verified')

  const queueResponse = await postQueue(new Request('http://localhost/api/league/fixture-league/draft/queue', { method: 'POST', body: JSON.stringify({ managerId: 'fixture-manager', playerId }) }), { params: Promise.resolve({ leagueId: 'fixture-league' }) })
  const queueBody = await queueResponse.json()
  assert.equal(queueResponse.status, 409)
  assert.equal(queueBody.error, '球員已在待選清單中')
  assert.equal(queueInsertAttempts, 1)
  console.log('draft queue POST:', queueResponse.status, queueBody.error)
} finally {
  globalThis.fetch = realFetch
}
