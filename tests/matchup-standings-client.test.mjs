import test from 'node:test'
import assert from 'node:assert/strict'
import { getMatchups, getMyMatchup, getMatchupStats, getMatchupPlayerStats, getTodayBox } from '../src/lib/client/api/matchup.js'
import {
  getStandings, getLiveStandings, getFinalStandings, getPlayoffMatchups, getPlayoffPlan, getRecordBook,
  getPlayerRankings, getTeamRankings, setLeagueFinalized,
} from '../src/lib/client/api/standings.js'

function mock(status = 200, body = { success: true }) {
  const calls = []
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return { ok: status < 400, status, json: async () => body } }
  return calls
}

test('對戰：路徑、週次參數、今日數據不走快取', async () => {
  const calls = mock()
  await getMatchups('L', 3)
  await getMyMatchup('L', '2027-04-01')
  await getMatchupStats('L')
  await getMatchupStats('L', '4')
  await getMatchupPlayerStats('L', '4')
  await getTodayBox('L')
  assert.deepEqual(calls.map((c) => c.url), [
    '/api/league/L/matchups?week=3',
    '/api/league/L/matchups/mine?date=2027-04-01',
    '/api/league/L/matchups/stats',
    '/api/league/L/matchups/stats?week=4',
    '/api/league/L/matchups/player-stats?week=4',
    '/api/league/L/matchups/today-box',
  ])
  assert.equal(calls[1].init.cache, 'no-store')
  assert.equal(calls[5].init.cache, 'no-store')
})

test('排名與季後賽：路徑與參數', async () => {
  const calls = mock()
  await getStandings('L')
  await getLiveStandings('L')
  await getFinalStandings('L')
  await getPlayoffMatchups('L', ['a', 'b'])
  await getPlayoffPlan('L')
  await getRecordBook('L')
  await getPlayerRankings('L', '2026 Season', { cache: 'no-store' })
  await getTeamRankings('L', 'Last 7 Days')
  assert.deepEqual(calls.map((c) => c.url), [
    '/api/league/L/standings',
    '/api/league/L/standings/live',
    '/api/league/L/final-standings',
    '/api/league/L/playoff-matchups?ids=a%2Cb',
    '/api/league/L/playoff-plan',
    '/api/league/L/record-book',
    '/api/league/L/rankings?time_window=2026+Season',
    '/api/league/L/team-rankings?time_window=Last+7+Days',
  ])
  assert.equal(calls[6].init.cache, 'no-store')
})

test('鎖定隊伍：PATCH 與欄位；失敗沒給訊息時用原本畫面上的文字', async () => {
  const calls = mock()
  await setLeagueFinalized('L', true)
  assert.deepEqual([calls[0].init.method, calls[0].url, JSON.parse(calls[0].init.body)], ['PATCH', '/api/league/L/finalized', { is_finalized: true }])
  mock(403, { success: false })
  await assert.rejects(setLeagueFinalized('L', false), (e) => e.status === 403 && e.message === '發生錯誤，請再試一次。')
  mock(500, { success: false })
  await assert.rejects(getRecordBook('L'), (e) => e.message === '載入紀錄失敗')
})
