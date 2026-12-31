import 'server-only'
import { ApiError, friendlyError } from '@/lib/shared/apiError'
import { RATING_EPOCH_DATE } from '@/lib/shared/ratingReplay'
import { RATING_DEFAULTS, tierOf } from '@/lib/shared/rating'
import { buildCurve, buildRecent, recentRefs } from '@/lib/shared/ratingPersonal'
import * as realRepo from './repo.js'

// 個人積分頁（issue #484 PR 8）：GET /api/ratings/me。只回「自己的」資料，登入即可看。
// 讀取量：manager_ratings 一列、自己的歷史（一季幾十列）、最近幾天用到的聯盟名稱與對手暱稱（各一次，不是每場各查一次）。
// 不看 system_settings.rating_enabled：開關只管「要不要結算」，沒有資料就是 hasData: false（前端顯示說明，不假裝有曲線）。
// 對手只顯示「聯盟內暱稱」（與聯盟頁看到的一樣）；不回傳任何 manager_id、email 或帳號名稱。
// 測試聯盟不結算，所以歷史裡本來就沒有它們。

const dbFail = (error) => new ApiError(500, friendlyError(error, '讀取個人積分失敗'))

export function createGetMyRating({ repo = realRepo, epoch = RATING_EPOCH_DATE } = {}) {
  return async function getMyRating(userId) {
    const { data: ratingRow, error: ratingError } = await repo.findRatingFor(userId)
    if (ratingError) throw dbFail(ratingError)
    const { data: historyRows, error: historyError } = await repo.listHistoryOf(userId, epoch)
    if (historyError) throw dbFail(historyError)
    const rows = historyRows || []

    const rating = ratingRow ? Number(ratingRow.rating) : RATING_DEFAULTS.startRating
    const games = ratingRow ? Number(ratingRow.games) || 0 : 0
    const me = { rating, games, tier: tierOf(rating, games).key }
    if (rows.length === 0) return { success: true, hasData: false, me, start: RATING_DEFAULTS.startRating, curve: [], recent: [] }

    // 最近幾個結算日用到的聯盟名稱與對手暱稱
    const { leagueIds, opponentIds } = recentRefs(rows)
    const leagueNames = new Map()
    const nicknames = new Map()
    const { data: leagues, error: leagueError } = await repo.listLeagueNames(leagueIds)
    if (leagueError) throw dbFail(leagueError)
    for (const l of leagues || []) leagueNames.set(l.league_id, l.league_name)
    const { data: members, error: memberError } = await repo.listNicknamesIn(leagueIds, opponentIds)
    if (memberError) throw dbFail(memberError)
    for (const m of members || []) nicknames.set(`${m.league_id}|${m.manager_id}`, m.nickname)

    const { start, points } = buildCurve(rows)
    return { success: true, hasData: true, me, start, curve: points, recent: buildRecent(rows, { leagueNames, nicknames }) }
  }
}

export const getMyRating = createGetMyRating()
