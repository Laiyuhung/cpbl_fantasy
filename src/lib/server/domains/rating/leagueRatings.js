import 'server-only'
import { ApiError, friendlyError } from '@/lib/shared/apiError'
import { isTestLeague } from '@/lib/server/testLeagues'
import { buildLeagueBoard, lastBatchDeltas } from '@/lib/shared/ratingBoard'
import * as realRepo from './repo.js'

// 聯盟內的玩家積分排行（issue #484 PR 6）：GET /api/league/[leagueId]/ratings。
// 只讀三樣東西，每樣都是「一個聯盟」的量，一次查完（不是每位玩家各查一次）：
//   1. league_members：這個聯盟的成員與聯盟內暱稱（不回 email 與帳號名稱）。
//   2. manager_ratings：成員目前的戰績分與場數（沒有列＝新帳號 500／0 場／定位中，由 buildLeagueBoard 補預設）。
//   3. manager_rating_history：成員最近一個結算日的變動（自「成員中最早的最近結算日」起，一個聯盟一季不到幾百列）。
// 不看 system_settings.rating_enabled：開關只管「要不要結算」，讀取永遠可以；沒有資料就是空狀態（hasData: false）。
// 測試聯盟不計分，回傳空榜單（hasData: false、players: []），前端顯示「賽季開始後…」的說明，不假裝有排行。

const dbFail = (error) => new ApiError(500, friendlyError(error, '讀取玩家積分失敗'))

// 測試聯盟判斷用嚴格模式：test_league 讀取失敗時不能當成「不是測試聯盟」（會把測試聯盟的積分回傳出去），要回 500，而且完全不讀成員與積分。
const isTestStrict = (leagueId) => isTestLeague(leagueId, { strict: true })

export function createGetLeagueRatings({ repo = realRepo, isTest = isTestStrict } = {}) {
  return async function getLeagueRatings(leagueId) {
    let testLeague
    try {
      testLeague = await isTest(leagueId)
    } catch (error) {
      throw dbFail(error)
    }
    if (testLeague) return { success: true, hasData: false, isTestLeague: true, players: [] }

    const { data: members, error: memberError } = await repo.listLeagueMembersBasic(leagueId)
    if (memberError) throw dbFail(memberError)
    const memberRows = members || []
    if (memberRows.length === 0) return { success: true, hasData: false, isTestLeague: false, players: [] }
    const ids = memberRows.map((m) => m.manager_id)

    const { data: ratings, error: ratingError } = await repo.listRatingsFor(ids)
    if (ratingError) throw dbFail(ratingError)
    const ratingRows = ratings || []

    // 最近一個結算日的變動：只有「有已結算對戰」的玩家才有；沒有任何人有就不必讀歷史
    const lastDates = new Map(ratingRows.filter((r) => r.last_batch_date).map((r) => [r.manager_id, String(r.last_batch_date).slice(0, 10)]))
    let deltas = new Map()
    if (lastDates.size > 0) {
      const fromDate = [...lastDates.values()].sort()[0]
      const { data: history, error: historyError } = await repo.listHistoryDeltasFor([...lastDates.keys()], fromDate)
      if (historyError) throw dbFail(historyError)
      deltas = lastBatchDeltas(history || [], lastDates)
    }

    const board = buildLeagueBoard({ members: memberRows, ratings: ratingRows, deltas })
    return { success: true, hasData: board.hasData, isTestLeague: false, players: board.players }
  }
}

export const getLeagueRatings = createGetLeagueRatings()
