import test from 'node:test'
import assert from 'node:assert/strict'
import { ESLint } from 'eslint'

// 規範第 5 條：已遷移到 client/api/<領域>.js 的領域，頁面再直接 fetch 就是 error；其他網址維持警告。
const eslint = new ESLint()
const page = 'src/app/league/[leagueId]/somepage/page.js'

async function severities(code, filePath = page) {
  const [result] = await eslint.lintText(code, { filePath })
  assert.equal(result.fatalErrorCount, 0, code)
  return {
    domain: result.messages.filter((m) => m.ruleId === 'client-api/domain-fetch').map((m) => m.severity),
    generic: result.messages.filter((m) => m.ruleId === 'no-restricted-syntax').map((m) => m.severity),
  }
}

test('trade／roster 的網址直接 fetch 是 error', async () => {
  for (const code of [
    "fetch('/api/trade/list?league_id=1')",
    'fetch(`/api/league/${id}/roster?manager_id=${m}`)',
    'fetch(`/api/league/${id}/ownership`, { method: "POST" })',
    'fetch(`/api/league/${id}/acquisitions/bulk`)',
    'fetch(`/api/league/${id}/weekly-ip?x=1`)',
    "fetch('/api/watched')",
    'fetch(`/api/waiver_claims/manage?league_id=${id}`)',
  ]) {
    assert.deepEqual((await severities(code)).domain, [2], code)
  }
})

test('draft 的網址直接 fetch 是 error', async () => {
  for (const code of [
    'fetch(`/api/league/${id}/draft/state`)',
    'fetch(`/api/league/${id}/draft-picks`)',
    'fetch(`/api/league/${id}/draft-reset`, { method: "POST" })',
    'fetch(`/api/draft-timeline?${params}`)',
  ]) {
    assert.deepEqual((await severities(code)).domain, [2], code)
  }
})

test('matchup／standings（含歷史賽季）的網址直接 fetch 是 error', async () => {
  for (const code of [
    'fetch(`/api/league/${id}/matchups?week=${w}`)',
    'fetch(`/api/league/${id}/matchups/today-box`, { cache: "no-store" })',
    'fetch(`/api/league/${id}/standings/live`)',
    'fetch(`/api/league/${id}/rankings?time_window=${t}`)',
    'fetch(`/api/league/${id}/team-rankings`)',
    'fetch(`/api/league/${id}/playoff-plan`)',
    'fetch(`/api/league/${id}/finalized`, { method: "PATCH" })',
    'fetch(`/api/history/${id}/matchups`)',
    'fetch(`/api/history/${id}`)',
    'fetch(`/api/history${q}`)',
    "fetch('/api/history')",
  ]) {
    assert.deepEqual((await severities(code)).domain, [2], code)
  }
})

test('membership 的網址直接 fetch 是 error', async () => {
  for (const code of [
    'fetch(`/api/league/${id}/member`, { method: "DELETE" })',
    'fetch(`/api/league/${id}/member/role`)',
    'fetch(`/api/league/${id}/join?manager_id=${m}`)',
    'fetch(`/api/league/${id}/join-requests`)',
    'fetch(`/api/league/${id}/invites`)',
    'fetch(`/api/league/${id}/renew-info?full=1`)',
    'fetch(`/api/invites/${inviteId}`)',
    'fetch(`/api/managers/${id}/leagues`)',
    "fetch('/api/managers/leagues', { method: 'POST' })",
    'fetch(`/api/create_league_quota?user_id=${u}`)',
    'fetch(`/api/transfer-requests/${requestId}`, { method: "POST" })',
  ]) {
    assert.deepEqual((await severities(code)).domain, [2], code)
  }
  // 聯盟本身（leagueRead）還沒遷移
  assert.deepEqual((await severities('fetch(`/api/league/${id}`)')).domain, [])
})

test('後台頁面另外遷移：暫時不升 error', async () => {
  for (const file of ['src/app/admin/league-monitor/[leagueId]/matchups/page.js', 'src/components/admin/LeagueMonitorPanel.js']) {
    assert.deepEqual((await severities('fetch(`/api/league/${id}/matchups/stats`)', file)).domain, [], file)
  }
})

test('還沒遷移的網址只警告；名稱相近的不誤判', async () => {
  for (const code of [
    'fetch(`/api/league/${id}/roster-bootstrap`)',
    "fetch('/api/playerslist')",
    'fetch(`/api/historyx`)',
  ]) {
    const s = await severities(code)
    assert.deepEqual(s.domain, [], code)
    assert.deepEqual(s.generic, [1], code)
  }
})

test('route 本身（src/app/api）不受限制', async () => {
  const s = await severities("fetch('/api/watched')", 'src/app/api/foo/route.js')
  assert.deepEqual(s.domain, [])
})
