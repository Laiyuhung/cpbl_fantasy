import 'server-only'
import { readFlag } from '@/lib/server/systemFlags'
import { friendlyError } from '@/lib/shared/apiError'
import { getTaiwanDateString } from '@/lib/shared/taiwanDate'
import { RATING_EPOCH_DATE, isSettleable, replay, firstDifferentBatch, diffRatings } from '@/lib/shared/ratingReplay'
import { RATING_SEASON_START, buildSkillInputs, skillRunStats } from '@/lib/shared/ratingInputs'
import { buildRatingNotifications } from '@/lib/shared/ratingNotify'
import * as realRepo from './repo.js'

// 玩家戰績分的每日結算（issue #484 PR 3，#491 起寫入改為單一交易）。公式全在 src/lib/shared/rating.js，這裡只做「讀資料 → 整批重放 → 和已存結果比對 → 只改有差的」。
//
// 流程（每天一次，結束隔天起算）：
//   1. 開關（system_settings.rating_enabled）關閉 → 什麼都不做。
//   2. 讀結束日在 [2027-01-01, 台灣今天) 的非輪空對戰，排除測試聯盟與還沒定案的；棄隊（缺統計列）照常計分。
//   3. 依結束日整批重放（同一天的對戰用該日之前的分數，與處理順序無關）。有可結算的對戰時才讀實力分需要的資料
//      （每週球隊成績、先發名額、聯盟成員；#484 PR 4b-2），算出每位玩家的實力分、聯盟強度 K 倍率與錨點拉回量一起重放；
//      沒有可結算的對戰就什麼都不讀。
//   4. 和資料庫裡已存的歷史列比對，找出第一個不一樣的結算日（例如某場分數在 7 天內被 update_matchup_scores 修正），
//      同時比對 manager_ratings（每人目前分數）。沒有任何差異就一列都不寫（冪等，重跑結果相同）。
//   5. 有差異 → 呼叫 repo.applyReplay：一個資料庫交易內「刪除自那天起的歷史、寫回、更新 manager_ratings、移除不存在的玩家」，
//      失敗整個還原（不會留下缺列）。資料庫用 advisory lock 讓同時只有一個結算在寫（拿不到鎖回傳 busy），
//      並在鎖內用「讀取歷史時記下的列數與最大 id」確認這段時間沒有別的結算改過資料（不同回傳 stale）：
//      stale 會立刻重新讀取、重放一次（最多 MAX_ATTEMPTS 次），仍然 stale 就略過本次，下一次執行會重新比對。
//
// 季末拉回（#484，PR 5）：每年 1 月 1 日當賽季邊界，重放時把所有已有積分的玩家往 500 拉回 25%（ratingReplay.js 的 seasonRegression）；
// 2027 賽季內沒有邊界，所以對 2027 年的結算沒有影響。邊界當天起，manager_ratings 會在下一次結算時被更新（只更新目前戰績分，歷史列不變）。
//
// 不處理（留給之後的 PR）：顯示。

// 單次重寫的大小保護（#501）。每場對戰 2 列、每季約 3200 場 ≈ 6400 列；每列 JSON 約 0.74 KB（含 lsi_multiplier、anchor_pull 兩欄，
// UUID 與結果指紋佔大半），整季全部重寫實測約 4.75 MB；平常只重寫「第一個有差異的結算日」之後的列（通常是最近一兩週，< 0.5 MB）。
// 只有「很多季之前的資料被改動、得從很早的結算日重寫」才可能碰到。rating_apply_replay 是單一交易，沒辦法分段送，
// 所以超過時明確失敗（寫進 cron_business_runs），不要送出可能被閘道擋下的超大請求。
//   · MAX_REWRITE_BYTES：以位元組估算的主要上限（8 MB；整季約 4.75 MB，留一倍左右的空間給名單變多或欄位變寬）。
//     閘道實際的請求大小上限沒有在正式環境驗證過（#498 季前檢查要求開季前實際送一次接近整季大小的請求）。
//   · MAX_REWRITE_ROWS：列數上限，保留作第二道保護（估算失準或欄位變得很窄時）。
export const MAX_REWRITE_BYTES = 8 * 1024 * 1024
export const MAX_REWRITE_ROWS = 20000
export const MAX_ATTEMPTS = 2

/**
 * 估算要送出的歷史列序列化後的位元組數。便宜：不把整批序列化（寫入時 supabase 還會再序列化一次），
 * 只序列化均勻抽樣的 sampleSize 列（列的欄位固定、大小幾乎一致），再乘上列數；加 1% 的陣列分隔符號與 10% 的安全邊際。
 * 抽樣用「等距取列」，不隨機，結果可重現。
 */
export function estimateRewriteBytes(dbRows, sampleSize = 64) {
  const n = dbRows.length
  if (n === 0) return 0
  const take = Math.min(sampleSize, n)
  let bytes = 0
  for (let i = 0; i < take; i++) bytes += Buffer.byteLength(JSON.stringify(dbRows[Math.floor((i * n) / take)]), 'utf8') + 1
  return Math.ceil((bytes / take) * n * 1.1)
}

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

// lsi_multiplier、anchor_pull 是 20270170 新增的欄位；舊資料沒有這兩欄（null／undefined）時視為 1 與 0，與沒有實力分的結算結果相同
export const historyFromDb = (r) => ({
  matchupId: r.matchup_id, managerId: r.manager_id, opponentId: r.opponent_id, leagueId: r.league_id, weekNumber: r.week_number,
  batchDate: r.batch_date, ratingBefore: r.rating_before, ratingAfter: r.rating_after, gamesBefore: r.games_before,
  expected: r.expected, score: r.score, k: r.k, delta: r.delta, playoff: r.playoff, scoringType: r.scoring_type, result: r.result, fingerprint: r.fingerprint,
  lsiMultiplier: r.lsi_multiplier ?? 1, anchorPull: r.anchor_pull ?? 0,
})

export const historyToDb = (r) => ({
  matchup_id: r.matchupId, manager_id: r.managerId, opponent_id: r.opponentId, league_id: r.leagueId, week_number: r.weekNumber,
  batch_date: r.batchDate, rating_before: r.ratingBefore, rating_after: r.ratingAfter, games_before: r.gamesBefore,
  expected: r.expected, score: r.score, k: r.k, delta: r.delta, playoff: r.playoff, scoring_type: r.scoringType, result: r.result, fingerprint: r.fingerprint,
  lsi_multiplier: r.lsiMultiplier ?? 1, anchor_pull: r.anchorPull ?? 0,
})

const ratingFromDb = (r) => ({ managerId: r.manager_id, rating: r.rating, games: r.games, lastBatchDate: r.last_batch_date })
const ratingToDb = (r) => ({ manager_id: r.managerId, rating: r.rating, games: r.games, last_batch_date: r.lastBatchDate })

const unwrap = (result, what) => {
  if (result.error) throw Object.assign(new Error(`${what}失敗：${result.error.message || result.error}`), { cause: result.error })
  return result.data
}

// 資料異常的數量（>0 才寫進 cron_business_runs 的 detail，讓排程健康頁看得到；pg_net 不保存網站的回應，只看 route 回應是看不到的）
const anomalyNote = ({ skipped, unknownScoring, seasonEvents, notified = 0, notifyError = null }) => {
  const parts = []
  if (seasonEvents > 0) parts.push(`已套用季末拉回 ${seasonEvents} 次`)
  if (notified > 0) parts.push(`通知 ${notified} 人`)
  if (notifyError) parts.push(`通知寫入失敗：${notifyError}`)
  if (skipped > 0) parts.push(`略過 ${skipped} 場（勝者不是雙方或自己對自己）`)
  if (unknownScoring > 0) parts.push(`找不到計分方式 ${unknownScoring} 場`)
  return parts.length ? `；${parts.join('；')}` : ''
}

// 實力分與聯盟強度的觀測（有用到實力分時才寫進 detail；等於 0 的項目不寫，與既有慣例一致）
const skillNote = (skill) => {
  if (!skill) return ''
  // 讀取每週成績的時間一定寫出來：賽季中 v_weekly_manager_stats 對進行中的聯盟是即時計算，PostgREST 單一請求有 8 秒的上限，
  // 這個數字變大（例如超過 4000 毫秒）就要考慮快取每週成績（#498 季前檢查與賽季中監控）。
  const parts = [`實力分 ${skill.skillPlayers} 人、錨點拉回 ${skill.pulled} 次（平均 ${skill.meanAbsPull.toFixed(2)} 分）`, `讀取每週成績 ${skill.weeklyReadMs} 毫秒`]
  const { extrapolated, neutral } = skill.outOfRangeLeagues
  if (extrapolated > 0 || neutral > 0) parts.push(`聯盟設定超出已觀測範圍：外插 ${extrapolated}、視為中性 ${neutral} 個聯盟`)
  if (skill.uninformativeTeamWeeks > 0) parts.push(`沒有資訊的球隊週 ${skill.uninformativeTeamWeeks}`)
  if (skill.smallPools > 0) parts.push(`樣本不足的池 ${skill.smallPools}`)
  return `；${parts.join('；')}`
}

/**
 * 建立結算函式。repo、readFlag 可以換掉（測試用記憶體假資料）；預設用真的資料庫。
 * epoch（結算起算日，預設 2027-01-01）與 seasonStart（實力分的週起始日下限，預設 2027-01-01）也可以覆寫，
 * 離線驗證 2026 資料時用；正式結算不要改。
 * 回傳 async ({ now }) => 結果摘要；不會丟錯（失敗回 { ok: false, error }，並盡量記進 cron_business_runs）。
 */
export function createSettleRatings({
  repo = realRepo, readFlagFn = readFlag, epoch = RATING_EPOCH_DATE, seasonStart = RATING_SEASON_START,
  maxRewriteBytes = MAX_REWRITE_BYTES, maxRewriteRows = MAX_REWRITE_ROWS, // 大小保護的上限也可以覆寫（測試用小數字，不用造出幾十 MB 的假資料）
} = {}) {
  const record = async (entry) => {
    try {
      await repo.logCronRun(entry)
    } catch (e) {
      console.error('[rating-settle] 寫入 cron_business_runs 失敗', e)
    }
  }

  // 讀取、重放、比對、（有差異才）寫入一次。回傳 { status: 'applied' | 'unchanged' | 'busy' | 'stale', ... }
  async function runOnce(today) {
    const matchupRows = unwrap(await repo.listMatchups(epoch, today), '讀取對戰')
    const testLeagueIds = new Set(unwrap(await repo.listTestLeagueIds(), '讀取測試聯盟').map((r) => r.league_id))
    const candidateRows = matchupRows.filter((r) => !testLeagueIds.has(r.league_id))
    const leagueSettings = unwrap(await repo.listLeagueSettings(), '讀取聯盟設定')
    const scoringTypes = new Map(leagueSettings.map((r) => [r.league_id, r.scoring_type]))

    const settleable = []
    let unknownScoring = 0
    for (const r of candidateRows) {
      const m = toMatchup(r, scoringTypes)
      if (!isSettleable(m, { today, epoch })) continue
      if (!m.scoringType) {
        unknownScoring++
        continue
      }
      settleable.push(m)
    }

    // 實力分、聯盟強度、錨點拉回：只有「有可結算的對戰」時才讀資料；測試聯盟的球隊成績與成員不進池
    let skillInputs = null
    let weeklyReadMs = 0
    if (settleable.length > 0) {
      const readStart = Date.now()
      const weeklyRows = unwrap(await repo.listWeeklyStats(seasonStart), '讀取每週球隊成績')
      weeklyReadMs = Date.now() - readStart
      const memberRows = unwrap(await repo.listLeagueMembers(), '讀取聯盟成員')
      skillInputs = buildSkillInputs({ weeklyRows, leagueSettings, leagueMembers: memberRows, testLeagueIds, seasonStart })
    }
    // 季末拉回（#484 第四節）：每年 1 月 1 日當作賽季邊界，把所有已有積分的玩家往 500 拉回 25%（見 ratingReplay.js 的 seasonRegression 說明）；
    // 2027 賽季內沒有任何邊界（第一個邊界是 2028-01-01），所以 2027 的結果與沒有這個功能時完全相同。
    const computed = replay(settleable, { ...(skillInputs ? { skill: skillInputs.provider } : {}), seasonRegression: { today, epoch } })
    const skill = skillInputs
      ? {
          ...skillRunStats(computed.rows, skillInputs.provider),
          outOfRangeLeagues: skillInputs.weekly.stats.outOfRangeLeagues,
          uninformativeTeamWeeks: skillInputs.weekly.stats.uninformativeTeamWeeks,
          smallPools: skillInputs.weekly.stats.smallPools,
          weeklyReadMs,
        }
      : null
    const storedRows = unwrap(await repo.listHistory(epoch), '讀取已存的結算')
    // 讀取指紋：寫入前由資料庫在鎖內再算一次（歷史表的列數與最大 id）
    const expectedCount = storedRows.length
    const expectedMaxId = storedRows.reduce((max, r) => Math.max(max, Number(r.id) || 0), 0)
    const stored = storedRows.map(historyFromDb)
    const fromBatch = firstDifferentBatch(stored, computed.rows)

    const storedRatings = unwrap(await repo.listRatings(), '讀取目前戰績分').map(ratingFromDb)
    const { upsert, remove } = diffRatings(storedRatings, computed.ratings)

    const base = {
      today,
      matchups: settleable.length,
      players: Object.keys(computed.ratings).length,
      fromBatch,
      historyDeleted: fromBatch ? stored.filter((r) => r.batchDate >= fromBatch).length : 0,
      historyWritten: 0,
      ratingsUpdated: 0,
      ratingsRemoved: 0,
      skipped: computed.skipped.length,
      unknownScoring,
      seasonEvents: computed.seasonEvents.length,
      skill,
    }
    if (!fromBatch && !upsert.length && !remove.length) return { status: 'unchanged', ...base }

    const fresh = fromBatch ? computed.rows.filter((r) => r.batchDate >= fromBatch) : []
    const freshDb = fresh.map(historyToDb)
    const estimatedBytes = estimateRewriteBytes(freshDb)
    if (estimatedBytes > maxRewriteBytes) {
      const mb = (n) => (n / 1024 / 1024).toFixed(2)
      throw new Error(`要重寫的歷史列約 ${mb(estimatedBytes)} MB（${fresh.length} 列），超過單次上限 ${mb(maxRewriteBytes)} MB（從 ${fromBatch} 起）；請改成分次處理後再執行`)
    }
    if (fresh.length > maxRewriteRows) {
      throw new Error(`要重寫的歷史列有 ${fresh.length} 列，超過單次上限 ${maxRewriteRows}（從 ${fromBatch} 起）；請改成分次處理後再執行`)
    }
    const applied = unwrap(await repo.applyReplay({
      expectedCount,
      expectedMaxId,
      fromDate: fromBatch,
      history: freshDb,
      upsert: upsert.map(ratingToDb),
      remove,
    }), '寫入結算')
    const status = applied?.status
    if (status === 'busy' || status === 'stale') return { status, ...base }
    if (status !== 'applied') throw new Error(`寫入結算失敗：資料庫回應未預期（${JSON.stringify(applied)}）`)
    // 結算通知：寫入成功之後才發；失敗不影響結算（歷史與分數已經寫好），只記在 notifyError 讓排程紀錄看得到
    let notified = 0
    let notifyError = null
    try {
      const prevLast = new Map(storedRatings.filter((r) => r.lastBatchDate).map((r) => [r.managerId, r.lastBatchDate]))
      const notices = buildRatingNotifications({ rows: computed.rows, ratings: computed.ratings, prevLast })
      if (notices.length > 0) {
        const sent = await repo.notifyMany(notices)
        if (sent.error) throw new Error(sent.error.message || String(sent.error))
        notified = Number(sent.data) || 0
      }
    } catch (e) {
      notifyError = String(e?.message || e).slice(0, 200)
      console.error('[rating-settle] 結算通知失敗', e)
    }
    return { status: 'applied', ...base, notified, notifyError, historyDeleted: applied.deleted ?? base.historyDeleted, historyWritten: applied.inserted ?? fresh.length, ratingsUpdated: upsert.length, ratingsRemoved: remove.length }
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
      let out
      let attempts = 0
      do {
        attempts++
        out = await runOnce(today)
      } while (out.status === 'stale' && attempts < MAX_ATTEMPTS)

      const { status, ...rest } = out
      const note = anomalyNote(rest) + skillNote(rest.skill)
      if (status === 'busy' || status === 'stale') {
        const why = status === 'busy' ? '另一個結算正在寫入' : '讀取後資料又被別的結算改過'
        await record({ ok: true, detail: `本次沒有寫入（${why}），下次執行會重新比對${note}` })
        return { ok: true, deferred: status, attempts, ...rest }
      }
      await record({
        ok: true,
        detail: rest.fromBatch
          ? `結算 ${rest.matchups} 場、${rest.players} 位玩家；從 ${rest.fromBatch} 起改寫 ${rest.historyWritten} 列（刪 ${rest.historyDeleted}）${note}`
          : `結算 ${rest.matchups} 場、${rest.players} 位玩家；${status === 'applied' ? '只更新目前戰績分' : '沒有變動'}${note}`,
      })
      return { ok: true, attempts, ...rest }
    } catch (e) {
      const error = friendlyError(e, '積分結算失敗', true)
      await record({ ok: false, error: String(e?.message || error).slice(0, 300) })
      return { ok: false, error }
    }
  }
}

export const settleRatings = createSettleRatings()
