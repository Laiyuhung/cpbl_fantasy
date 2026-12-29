import 'server-only'
import { ApiError, friendlyError } from '@/lib/shared/apiError'
import { lastBatchDeltas } from '@/lib/shared/ratingBoard'
import { rankEligible, selectPage, buildMe, parseLeaderboardQuery, LEADERBOARD_MIN_GAMES } from '@/lib/shared/ratingLeaderboard'
import * as realRepo from './repo.js'

// 全站積分排行（issue #484 PR 7）：GET /api/ratings/leaderboard，以及「不在排行榜顯示」的個人設定。
// 讀取量固定、與玩家人數無關（不是每位玩家各查一次）：
//   1. manager_ratings 中完成 10 場以上的列（全站約數百筆）。
//   2. managers 中選擇隱藏的玩家 id（只選 manager_id，幾個到幾十個）。
//   3. managers 的 manager_id 與 name：只查「這一頁」的玩家（最多 100 筆）。
//   4. manager_rating_history：只查這一頁玩家（與自己）最近一個結算日的變動。
//   （定位期、還沒有資料的自己：再多查 manager_ratings 一列。）
// 不看 system_settings.rating_enabled：開關只管「要不要結算」，讀取永遠可以；沒有資料就是空榜（hasData: false）。
// 名次與前 N% 以所有上榜玩家（含隱藏者）計算；隱藏的人不出現在列表，自己看得到自己的名次（規則在 ratingLeaderboard.js）。
// 玩家名稱用 managers.name（註冊時自己取的顯示名稱，登入用的是 email；站內本來就會對聯盟成員與歷史頁顯示）。回傳不含 manager_id、email 等任何其他欄位。

const dbFail = (error) => new ApiError(500, friendlyError(error, '讀取積分排行失敗'))
const round2 = (n) => Math.round(n * 100) / 100

/** 欄位（或 PostgREST schema 快取）還沒有這個欄位：20270175 尚未套用 */
export const isMissingColumn = (e) => !!e && (e.code === '42703' || e.code === 'PGRST204' || /column .*(does not exist|schema cache)/i.test(String(e.message || '')))

const FEATURE_OFF = '功能尚未啟用'

export function createLeaderboardService({ repo = realRepo, warn = console.warn } = {}) {
  // 欄位還沒建時每次讀都會失敗：只在這個程序記一次 log，不洗版
  let warned = false
  const noteMissing = () => {
    if (warned) return
    warned = true
    warn('[rating leaderboard] managers.hide_from_leaderboard 不存在（20270175 還沒套用）：視為沒有人隱藏，隱藏功能停用')
  }

  async function readHidden() {
    const { data, error } = await repo.listHiddenManagerIds()
    if (error) {
      if (isMissingColumn(error)) { noteMissing(); return { ids: new Set(), available: false } }
      throw dbFail(error)
    }
    return { ids: new Set((data || []).map((r) => r.manager_id)), available: true }
  }

  async function getLeaderboard(userId, query = {}) {
    let params
    try {
      params = parseLeaderboardQuery(query)
    } catch (error) {
      throw new ApiError(400, error.message)
    }

    const { data: ratingRows, error: ratingError } = await repo.listEligibleRatings(LEADERBOARD_MIN_GAMES)
    if (ratingError) throw dbFail(ratingError)
    const hidden = await readHidden()
    const { total, ranked } = rankEligible(ratingRows || [], { hiddenIds: hidden.ids })

    // 自己不在榜上（定位期或還沒有資料）：多讀自己的一列，才能顯示「定位中 n/10」與目前積分
    let myRow = null
    if (!ranked.some((p) => p.manager_id === userId)) {
      const { data, error } = await repo.findRatingFor(userId)
      if (error) throw dbFail(error)
      myRow = data || null
    }
    const me = buildMe({ meId: userId, ranked, total, ratingRow: myRow, hidden: hidden.ids.has(userId) })
    const page = selectPage(ranked, params)

    // 這一頁的玩家名稱（只查這一頁）
    const pageIds = page.rows.map((p) => p.manager_id)
    const names = new Map()
    if (pageIds.length > 0) {
      const { data, error } = await repo.listManagerNames(pageIds)
      if (error) throw dbFail(error)
      for (const r of data || []) names.set(r.manager_id, r.name)
    }

    // 最近一個結算日的變動：這一頁的玩家與自己
    const lastDates = new Map()
    for (const p of page.rows) if (p.last_batch_date) lastDates.set(p.manager_id, String(p.last_batch_date).slice(0, 10))
    if (me.last_batch_date) lastDates.set(userId, String(me.last_batch_date).slice(0, 10))
    let deltas = new Map()
    if (lastDates.size > 0) {
      const fromDate = [...lastDates.values()].sort()[0]
      const { data: history, error } = await repo.listHistoryDeltasFor([...lastDates.keys()], fromDate)
      if (error) throw dbFail(error)
      deltas = lastBatchDeltas(history || [], lastDates)
    }
    const deltaOf = (id) => (deltas.has(id) ? round2(deltas.get(id)) : null)

    const { last_batch_date: _last, ...myCard } = me
    return {
      success: true,
      hasData: total > 0,
      total,
      listTotal: page.listTotal,
      page: page.page,
      pageSize: page.pageSize,
      pages: page.pages,
      hasMore: page.hasMore,
      tier: params.tier,
      players: page.rows.map((p) => ({
        rank: p.rank,
        name: names.get(p.manager_id) || '玩家',
        rating: p.rating,
        games: p.games,
        tier: p.tier,
        delta_last: deltaOf(p.manager_id),
        isMe: p.manager_id === userId,
      })),
      me: { ...myCard, delta_last: deltaOf(userId) },
      privacy: { available: hidden.available },
    }
  }

  async function getRatingPrivacy(userId) {
    const { data, error } = await repo.findHideFlag(userId)
    if (error) {
      if (isMissingColumn(error)) { noteMissing(); return { available: false, hide: false } }
      throw dbFail(error)
    }
    return { available: true, hide: Boolean(data?.hide_from_leaderboard) }
  }

  async function setRatingPrivacy(userId, hide) {
    if (typeof hide !== 'boolean') throw new ApiError(400, 'hide 必須是 true 或 false')
    const { data, error } = await repo.findHideFlag(userId)
    if (error) {
      if (isMissingColumn(error)) { noteMissing(); throw new ApiError(503, FEATURE_OFF) }
      throw dbFail(error)
    }
    if (!data) throw new ApiError(404, '找不到帳號')
    const { error: updateError } = await repo.updateHideFlag(userId, hide)
    if (updateError) {
      if (isMissingColumn(updateError)) { noteMissing(); throw new ApiError(503, FEATURE_OFF) }
      throw dbFail(updateError)
    }
    return { available: true, hide }
  }

  return { getLeaderboard, getRatingPrivacy, setRatingPrivacy }
}

const service = createLeaderboardService()
export const getLeaderboard = service.getLeaderboard
export const getRatingPrivacy = service.getRatingPrivacy
export const setRatingPrivacy = service.setRatingPrivacy
