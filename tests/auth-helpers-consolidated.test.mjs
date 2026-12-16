import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'

test('權限函式集中在 auth.js：各 route 不再自己定義 requireAdmin／requireReviewer／checkAdmin／isAdminRequest', () => {
  const out = spawnSync('git', ['grep', '-nE', 'function (requireAdmin|requireReviewer|checkAdmin|requireLeagueAdminOrSite)\\b', '--', 'src/app/api', 'src/lib'], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean)
  // create-league 的 requireAdmin 由 #245 另外處理；「聯盟管理員或網站管理員」改由 withApi 的 access: 'leagueAdminOrSiteAdmin' 檢查，不要再各自定義
  const others = out.filter((l) => !l.startsWith('src/lib/server/auth.js:') && !l.startsWith('src/app/api/system-settings/create-league/'))
  assert.deepEqual(others, [])
})

test('聯盟管理員判斷：這幾支 route 改用 checkLeagueRole（不再手寫 role !== Commissioner && !== Co-Commissioner）', () => {
  const files = ['src/app/api/admin/leagues/[leagueId]/final-standings/route.js', 'src/app/api/league/[leagueId]/finalized/route.js', 'src/app/api/league/[leagueId]/member/role/route.js']
  for (const f of files) {
    const out = spawnSync('git', ['grep', '-nE', "role !== 'Commissioner' && .*role !== 'Co-Commissioner'", '--', f], { encoding: 'utf8' }).stdout.trim()
    assert.equal(out, '', f)
  }
})
