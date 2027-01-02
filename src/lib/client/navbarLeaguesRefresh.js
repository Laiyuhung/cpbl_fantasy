// navbarLeaguesRefresh.js — 側欄（Navbar）「我的聯盟」清單的重讀規則。
// 側欄常駐在版面上，站內切頁不會重新掛載，所以聯盟被別人刪除、自己被移出、聯盟狀態改變、在別的分頁做了變更時，
// 清單會一直停在舊狀態。這裡決定「什麼時候重讀」與「讀回來的結果能不能寫進側欄」，React 元件只負責接上觸發時機
// （切頁、視窗 focus、分頁切回來）。全部是純邏輯，方便單元測試（tests/navbar-leagues-refresh.test.mjs）。

// 距離上次成功讀取未滿這個時間就不重讀，避免每次點選都打 API
export const LEAGUES_REFETCH_MIN_INTERVAL_MS = 30_000

// 要不要重讀：訪客（沒有 userId）不讀；已有一個在進行就不再送；距離上次成功讀取未滿下限不讀。
// 讀取失敗不會更新 lastFetchedAt，所以下一次觸發就能重試。
export function shouldRefetchLeagues({ now, lastFetchedAt, inFlight, userId, minIntervalMs = LEAGUES_REFETCH_MIN_INTERVAL_MS }) {
  if (!userId) return false
  if (inFlight) return false
  if (!Number.isFinite(lastFetchedAt) || lastFetchedAt <= 0) return true
  return now - lastFetchedAt >= minIntervalMs
}

// 「後發先至」防護：每個請求開始時領一個遞增序號，只有序號比「最後一次寫入」新的結果才能寫入。
// 別的來源寫了清單（初次載入、auth-changed、leagues-changed）或使用者登出時呼叫 invalidate()，
// 之前送出、還沒回來的請求就全部作廢，遲到的回應不會蓋掉較新的結果。
export function createLatestWinsGate() {
  let counter = 0
  let lastApplied = 0
  return {
    begin() { counter += 1; return counter },
    invalidate() { counter += 1; lastApplied = counter },
    tryCommit(ticket) {
      if (ticket <= lastApplied) return false
      lastApplied = ticket
      return true
    },
  }
}

// 把上面兩條規則組起來的重讀器（側欄用一個實例）。
//   load(userId)  → Promise<{ userId, leagues }>：讀最新清單；leagues 不是陣列（例如伺服器說已是訪客）就不寫入
//   getUserId()   → 目前側欄顯示的使用者（登出後是空字串）
//   apply(leagues)→ 把清單寫進側欄
//   onError(err)  → 讀取失敗：只記錄，側欄保留舊清單
export function createLeaguesRefresher({ load, getUserId, apply, onError = () => {}, now = () => Date.now(), minIntervalMs = LEAGUES_REFETCH_MIN_INTERVAL_MS }) {
  const gate = createLatestWinsGate()
  let inFlightTicket = 0
  let lastFetchedAt = 0

  const run = (userId) => {
    const ticket = gate.begin()
    inFlightTicket = ticket
    let promise
    try {
      promise = Promise.resolve(load(userId))
    } catch (err) {
      promise = Promise.reject(err)
    }
    return promise
      .then((result) => {
        if (inFlightTicket === ticket) lastFetchedAt = now()
        const leagues = result?.leagues
        // 回應屬於別的使用者、使用者已登出或換人、伺服器說是訪客：都不寫入
        if (!Array.isArray(leagues)) return false
        if (!result.userId || result.userId !== userId) return false
        if (getUserId() !== userId) return false
        if (!gate.tryCommit(ticket)) return false
        apply(leagues)
        return true
      })
      .catch((err) => {
        onError(err)
        return false
      })
      .finally(() => {
        if (inFlightTicket === ticket) inFlightTicket = 0
      })
  }

  return {
    // 觸發點（切頁、focus、visibilitychange）呼叫：需要重讀才送，回傳 Promise<是否寫入>；不需要就回傳 null
    maybeRefresh() {
      const userId = getUserId()
      if (!shouldRefetchLeagues({ now: now(), lastFetchedAt, inFlight: inFlightTicket !== 0, userId, minIntervalMs })) return null
      return run(userId)
    },
    // 別的來源剛寫入一份新清單（at：那份資料讀到的時間）：之前送出的重讀作廢，下限從 at 起算
    markFetched(at = now()) {
      gate.invalidate()
      lastFetchedAt = Number.isFinite(at) ? at : 0
    },
    // 登出或清空使用者：進行中的重讀作廢（回來也不寫入），也不再擋之後的重讀
    reset() {
      gate.invalidate()
      inFlightTicket = 0
      lastFetchedAt = 0
    },
    isInFlight() { return inFlightTicket !== 0 },
    getLastFetchedAt() { return lastFetchedAt },
  }
}
