// navbarLeaguesRefresh.js — 側欄（Navbar）使用者與「我的聯盟」清單的讀取規則。
// 側欄常駐在版面上，站內切頁不會重新掛載，所以聯盟被別人刪除、自己被移出、聯盟狀態改變、在別的分頁做了變更時，
// 清單會一直停在舊狀態。這裡決定「什麼時候重讀」與「讀回來的結果能不能寫進側欄」，React 元件只負責接上觸發時機
// （初次載入、auth-changed、leagues-changed、切頁、視窗 focus、分頁切回來）與把結果放進 state。
// 全部是純邏輯，方便單元測試（tests/navbar-leagues-refresh.test.mjs）。
//
// 會寫入側欄的請求（初次載入、auth-changed、legacy 備援、leagues-changed、切頁／focus 重讀）送出時領序號，
// 回來時只有「比最後一次寫入更晚送出」的結果能寫入；使用者身分與聯盟清單分開判斷（見 createNavbarController）。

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

// 「後發先至」防護：每個請求送出時領一個遞增序號，只有序號比「最後一次寫入」大的結果才能寫入。
// invalidate()：使用者自己登出時用，之前送出、還沒回來的請求全部作廢。
export function createLatestWinsGate() {
  let counter = 0
  let lastApplied = 0
  return {
    begin() { counter += 1; return counter },
    invalidate() { counter += 1; lastApplied = counter },
    isCurrent(ticket) { return ticket > lastApplied },
    tryCommit(ticket) {
      if (ticket <= lastApplied) return false
      lastApplied = ticket
      return true
    },
  }
}

// 側欄的讀取控制器（側欄用一個實例）。
//   loadBootstrap({ forceRefresh }) → /api/navbar/bootstrap 的資料（forceRefresh 繞過模組快取）
//   getBootstrapFetchedAt()         → 模組快取裡那份資料讀到的時間（0＝沒有）
//   loadLegacy()                    → bootstrap 失敗時的備援：{ createLeagueDisabled, user: { userId, name, is_admin } | null }
//   loadManagerLeagues(userId)      → /api/managers/leagues 的聯盟陣列（leagues-changed 與 legacy 備援用）
//   onUser(user) / onClearUser() / onLeagues(leagues) / onCreateLeagueDisabled(bool)：寫進側欄 state
//   onError(err)                    → 讀取失敗：只記錄，側欄保留舊清單
//
// 兩個序號閘門，分開判斷：
//   身分閘門（identity）：只有「身分同步」（初次載入、auth-changed、legacy 備援）會領。較新的身分同步作廢較舊的身分同步；
//     只更新聯盟的請求不領、也不會讓身分同步作廢，所以帳號切換不會被 leagues-changed 或重讀擋掉。
//   聯盟閘門（leagues）：所有會寫聯盟清單的請求都領（身分同步、leagues-changed、重讀），同一使用者的清單以送出順序為準。
//     使用者換人、清空或登出時整個作廢：舊帳號還沒回來的聯盟請求一律不寫。
export function createNavbarController({
  loadBootstrap,
  getBootstrapFetchedAt = () => 0,
  loadLegacy,
  loadManagerLeagues,
  onUser = () => {},
  onClearUser = () => {},
  onLeagues = () => {},
  onCreateLeagueDisabled = () => {},
  onError = () => {},
  now = () => Date.now(),
  minIntervalMs = LEAGUES_REFETCH_MIN_INTERVAL_MS,
}) {
  const identityGate = createLatestWinsGate()
  const leaguesGate = createLatestWinsGate()
  let userId = ''
  let inFlightTicket = 0 // 目前進行中的「重讀」（切頁／focus／visibilitychange）的聯盟序號；0＝沒有
  let lastFetchedAt = 0

  // 同步呼叫載入函式（同步丟錯也轉成失敗的 Promise），請求在呼叫當下就送出
  const call = (fn, ...args) => {
    try { return Promise.resolve(fn(...args)) } catch (err) { return Promise.reject(err) }
  }

  // 聯盟清單寫入前的關卡：序號要比最後一次寫入新；通過後，比它更早送出的重讀就算作廢（不再佔著進行中、回來也不改時間）
  const commitLeagues = (ticket, fetchedAt) => {
    if (!leaguesGate.tryCommit(ticket)) return false
    if (inFlightTicket && inFlightTicket < ticket) inFlightTicket = 0
    if (Number.isFinite(fetchedAt)) lastFetchedAt = fetchedAt
    return true
  }

  // 舊使用者的聯盟請求全部作廢（換人、清空、登出）
  const dropLeagueRequests = () => {
    leaguesGate.invalidate()
    inFlightTicket = 0
    lastFetchedAt = 0
  }

  // 寫入身分：換了使用者就先作廢舊帳號的聯盟請求
  const setUser = (user) => {
    const nextId = user.userId || ''
    if (nextId !== userId) dropLeagueRequests()
    userId = nextId
    onUser({ userId, name: user.name || '', isAdmin: Boolean(user.is_admin) })
  }
  const clearUserState = () => {
    dropLeagueRequests()
    userId = ''
    onClearUser()
  }

  // /api/managers/leagues：leagues-changed 與 legacy 備援用。回來時使用者已不同、或有更晚送出的聯盟結果寫入了，就不寫。
  const refreshFromManagers = (uid) => {
    if (!uid) return Promise.resolve(false)
    const ticket = leaguesGate.begin()
    return call(loadManagerLeagues, uid)
      .then((leagues) => {
        if (userId !== uid) return false
        if (!commitLeagues(ticket, now())) return false
        onLeagues(Array.isArray(leagues) ? leagues : [])
        return true
      })
      .catch((err) => {
        onError(err)
        return false
      })
  }

  const hydrateFromLegacy = async (identityTicket) => {
    let legacy
    try {
      legacy = await loadLegacy()
    } catch (err) {
      onError(err)
      if (identityGate.tryCommit(identityTicket)) clearUserState()
      return false
    }
    if (!identityGate.isCurrent(identityTicket)) return false
    onCreateLeagueDisabled(Boolean(legacy?.createLeagueDisabled))
    const user = legacy?.user
    if (!user || !user.name) {
      if (identityGate.tryCommit(identityTicket)) clearUserState()
      return true
    }
    if (!identityGate.tryCommit(identityTicket)) return false
    setUser(user)
    // 聯盟另外讀，讀完才開始計算 30 秒下限（等它完成，初次載入後才不會馬上又重讀一次）
    return refreshFromManagers(userId)
  }

  // 初次載入與 auth-changed：讀 bootstrap（失敗改走 legacy 備援），寫入使用者與聯盟
  const hydrate = async ({ forceRefresh = false } = {}) => {
    const identityTicket = identityGate.begin()
    const leaguesTicket = leaguesGate.begin()
    let data
    try {
      data = await loadBootstrap({ forceRefresh })
    } catch {
      return hydrateFromLegacy(identityTicket)
    }
    if (!identityGate.isCurrent(identityTicket)) return false
    identityGate.tryCommit(identityTicket)
    onCreateLeagueDisabled(Boolean(data?.createLeagueDisabled))
    if (data?.isGuest || !data?.user) {
      clearUserState()
      return true
    }
    const switched = (data.user.userId || '') !== userId
    setUser(data.user)
    // 非強制讀取可能拿到模組快取：以快取實際讀到的時間起算 30 秒（舊快取就會馬上重讀）
    const fetchedAt = forceRefresh ? now() : (getBootstrapFetchedAt() || now())
    // 換了使用者：舊帳號的聯盟請求已全部作廢，這份就是新帳號的清單，直接寫入（用作廢之後的新序號）
    const ticket = switched ? leaguesGate.begin() : leaguesTicket
    if (!commitLeagues(ticket, fetchedAt)) return true // 同一使用者已有更晚送出的聯盟結果：身分照樣更新，清單不動
    onLeagues(Array.isArray(data.leagues) ? data.leagues : [])
    return true
  }

  // 切頁／focus／visibilitychange 的重讀（只更新聯盟，不改身分）
  const runRefresh = (uid) => {
    const ticket = leaguesGate.begin()
    inFlightTicket = ticket
    return call(loadBootstrap, { forceRefresh: true })
      .then((data) => {
        // 已被更晚送出的結果取代、或使用者已換人／登出：什麼都不改（時間也不改）
        if (inFlightTicket !== ticket || !leaguesGate.isCurrent(ticket)) return false
        // 成功讀到最新狀態：即使不寫入（伺服器說已是訪客、或是別的使用者）也算讀過，避免每次切頁都再打
        lastFetchedAt = now()
        if (data?.isGuest || !data?.user) return false
        if (!data.user.userId || data.user.userId !== uid || userId !== uid) return false
        if (!commitLeagues(ticket, lastFetchedAt)) return false
        onLeagues(Array.isArray(data.leagues) ? data.leagues : [])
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
    hydrate,
    // leagues-changed：照舊打 /api/managers/leagues，不受 30 秒下限影響
    refreshManagerLeagues() { return refreshFromManagers(userId) },
    // 觸發點（切頁、focus、visibilitychange）呼叫：需要重讀才送，回傳 Promise<是否寫入>；不需要就回傳 null
    maybeRefresh() {
      if (!shouldRefetchLeagues({ now: now(), lastFetchedAt, inFlight: inFlightTicket !== 0, userId, minIntervalMs })) return null
      return runRefresh(userId)
    },
    // 使用者自己登出：之前送出的所有請求（身分與聯盟）作廢，回來也不寫入，清空側欄
    logout() {
      identityGate.invalidate()
      clearUserState()
    },
    getUserId() { return userId },
    isInFlight() { return inFlightTicket !== 0 },
    getLastFetchedAt() { return lastFetchedAt },
  }
}
