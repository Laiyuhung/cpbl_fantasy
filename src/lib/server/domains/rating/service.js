import 'server-only'
import { readFlag } from '@/lib/server/systemFlags'
import { friendlyError } from '@/lib/shared/apiError'
import { getTaiwanDateString } from '@/lib/shared/taiwanDate'
import { RATING_EPOCH_DATE, isSettleable, replay, firstDifferentBatch, diffRatings } from '@/lib/shared/ratingReplay'
import * as realRepo from './repo.js'

// 玩家戰績分的每日結算（issue #484 PR 3）。公式全在 src/lib/shared/rating.js，這裡只做「讀資料 → 整批重放 → 和已存結果比對 → 只改有差的」。
//
// 流程（每天一次，結束隔天起算）：
//   1. 開關（system_settings.rating_enabled）關閉 → 什麼都不做。
//   2. 讀結束日在 [2027-01-01, 台灣今天) 的非輪空對戰，排除測試聯盟與還沒定案的；棄隊（缺統計列）照常計分。
//   3. 依結束日整批重放（同一天的對戰用該日之前的分數，與處理順序無關）。
//   4. 和資料庫裡已存的歷史列比對，找出第一個不一樣的結算日（例如某場分數在 7 天內被 update_matchup_scores 修正）：
//      從那天起的歷史列整批刪掉重寫；沒有差異就一列都不寫（冪等，重跑結果相同）。
//   5. manager_ratings（每人目前分數）每次都和重放結果比對、只改有差異的，所以上一步中途失敗也會在下一次補齊。
//
// 不處理（留給之後的 PR）：實力分、聯盟強度、錨點拉回、季末拉回、顯示。

const toMatchup = (row, scoringTypes) => ({
  id: row.id,
  leagueId: row.league_id,
  weekNumber: row.week_number,
  weekType: row.week_type,
  endDate: row.end_date,
  a: row.manager_id_a,
  b: row.manager_id_b,
  winner: row.winner_manager_id,
  isTie: Boolean(row.is_tie),
  scoreA: row.score_a,
  scoreB: row.score_b,
  tieCats: row.tie_categories_count,
  scoringType: scoringTypes.get(row.league_id) ?? null,
})

const historyFromDb = (r) => ({
  matchupId: r.matchup_id, managerId: r.manager_id, opponentId: r.opponent_id, leagueId: r.league_id, weekNumber: r.week_number,
  batchDate: r.batch_date, ratingBefore: r.rating_before, ratingAfter: r.rating_after, gamesBefore: r.games_before,
  expected: r.expected, score: r.score, k: r.k, delta: r.delta, playoff: r.playoff, scoringType: r.scoring_type, result: r.result, fingerprint: r.fingerprint,
})

const historyToDb = (r) => ({
  matchup_id: r.matchupId, manager_id: r.managerId, opponent_id: r.opponentId, league_id: r.leagueId, week_number: r.weekNumber,
  batch_date: r.batchDate, rating_before: r.ratingBefore, rating_after: r.ratingAfter, games_before: r.gamesBefore,
  expected: r.expected, score: r.score, k: r.k, delta: r.delta, playoff: r.playoff, scoring_type: r.scoringType, result: r.result, fingerprint: r.fingerprint,
})

const ratingFromDb = (r) => ({ managerId: r.manager_id, rating: r.rating, games: r.games, lastBatchDate: r.last_batch_date })
const ratingToDb = (r) => ({ manager_id: r.managerId, rating: r.rating, games: r.games, last_batch_date: r.lastBatchDate })

const unwrap = (result, what) => {
  if (result.error) throw Object.assign(new Error(`${what}失敗：${result.error.message || result.error}`), { cause: result.error })
  return result.data
}

/**
 * 建立結算函式。repo、readFlag 可以換掉（測試用記憶體假資料）；預設用真的資料庫。
 * 回傳 async ({ now }) => 結果摘要；不會丟錯（失敗回 { ok: false, error }，並盡量記進 cron_business_runs）。
 */
export function createSettleRatings({ repo = realRepo, readFlagFn = readFlag } = {}) {
  const record = async (entry) => {
    try {
      await repo.logCronRun(entry)
    } catch (e) {
      console.error('[rating-settle] 寫入 cron_business_runs 失敗', e)
    }
  }

  return async function settleRatings({ now = new Date() } = {}) {
    try {
      const flag = await readFlagFn('rating')
      if (flag.error) throw new Error(`讀取積分開關失敗：${flag.error.message || flag.error}`)
      if (!flag.value) {
        const result = { ok: true, skipped: 'disabled' }
        await record({ ok: true, detail: '積分結算開關關閉，沒有結算' })
        return result
      }

      const today = getTaiwanDateString(now)
      const matchupRows = unwrap(await repo.listMatchups(RATING_EPOCH_DATE, today), '讀取對戰')
      const testLeagueIds = new Set(unwrap(await repo.listTestLeagueIds(), '讀取測試聯盟').map((r) => r.league_id))
      const candidateRows = matchupRows.filter((r) => !testLeagueIds.has(r.league_id))
      const leagueIds = [...new Set(candidateRows.map((r) => r.league_id))]
      const scoringTypes = new Map(unwrap(await repo.listScoringTypes(leagueIds), '讀取聯盟計分方式').map((r) => [r.league_id, r.scoring_type]))

      const settleable = []
      let unknownScoring = 0
      for (const r of candidateRows) {
        const m = toMatchup(r, scoringTypes)
        if (!isSettleable(m, { today })) continue
        if (!m.scoringType) {
          unknownScoring++
          continue
        }
        settleable.push(m)
      }

      const computed = replay(settleable)
      const stored = unwrap(await repo.listHistory(RATING_EPOCH_DATE), '讀取已存的結算').map(historyFromDb)
      const fromBatch = firstDifferentBatch(stored, computed.rows)

      let deleted = 0
      let inserted = 0
      if (fromBatch) {
        deleted = stored.filter((r) => r.batchDate >= fromBatch).length
        const del = await repo.deleteHistoryFrom(fromBatch)
        if (del.error) throw new Error(`刪除舊的結算失敗：${del.error.message || del.error}`)
        const fresh = computed.rows.filter((r) => r.batchDate >= fromBatch)
        const up = await repo.upsertHistory(fresh.map(historyToDb))
        if (up.error) throw new Error(`寫入結算失敗：${up.error.message || up.error}`)
        inserted = fresh.length
      }

      const storedRatings = unwrap(await repo.listRatings(), '讀取目前戰績分').map(ratingFromDb)
      const { upsert, remove } = diffRatings(storedRatings, computed.ratings)
      if (upsert.length) {
        const res = await repo.upsertRatings(upsert.map(ratingToDb))
        if (res.error) throw new Error(`更新戰績分失敗：${res.error.message || res.error}`)
      }
      if (remove.length) {
        const res = await repo.deleteRatings(remove)
        if (res.error) throw new Error(`移除戰績分失敗：${res.error.message || res.error}`)
      }

      const result = {
        ok: true,
        today,
        matchups: settleable.length,
        players: Object.keys(computed.ratings).length,
        fromBatch,
        historyDeleted: deleted,
        historyWritten: inserted,
        ratingsUpdated: upsert.length,
        ratingsRemoved: remove.length,
        skipped: computed.skipped.length,
        unknownScoring,
      }
      await record({
        ok: true,
        detail: fromBatch
          ? `結算 ${settleable.length} 場、${result.players} 位玩家；從 ${fromBatch} 起改寫 ${inserted} 列（刪 ${deleted}）`
          : `結算 ${settleable.length} 場、${result.players} 位玩家；沒有變動`,
      })
      return result
    } catch (e) {
      const error = friendlyError(e, '積分結算失敗', true)
      await record({ ok: false, error: String(e?.message || error).slice(0, 300) })
      return { ok: false, error }
    }
  }
}

export const settleRatings = createSettleRatings()
