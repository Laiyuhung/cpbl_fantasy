// 總攬頁「等選秀開始」的自動更新規則（#502）。全部是純函式／可注入的小工具，沒有 React、沒有 DOM，方便用 node 測試。
//
// 背景：聯盟狀態在資料庫端由 pre-draft 改成 drafting now，與有沒有人開著網頁無關；總攬頁卻只在載入時讀一次狀態，
// 玩家在頁面上等到倒數歸零，畫面不會變，要自己按 F5 才看得到「進入選秀室」。這裡決定：什麼時候、多久重讀一次狀態。
//
// 規則（維護者 2026-12-29 決定，以 30 分鐘為界線）：
//   · 只有 Live Draft、有選秀時間、狀態還是 pre-draft 才輪詢；狀態變成 drafting now（或其他）就停止，也不自動導向選秀室。
//   · 選秀前 30 分鐘內：每 30 秒重讀一次；剩 1 分鐘到歸零後 2 分鐘：每 5 秒重讀一次；之後退回每 30 秒（#508：選秀沒有正常開始時，不要讓每位在線玩家每 5 秒打 30 分鐘）。
//   · 選秀時間已過很久（預設 30 分鐘）仍是 pre-draft：代表選秀沒有正常開始（例如沒有選秀順序），停止輪詢，不要永遠打下去；
//     面板同時改成「選秀似乎沒有正常開始，請聯絡聯盟管理員」（stalled），不再說「頁面會自動更新」，因為這時真的不會再自動更新了（#508）。
//   · 分頁在背景時暫停，回到前景立刻補抓一次。

export const DRAFT_POLL_WINDOW_MIN = 30 // 選秀前幾分鐘內開始輪詢
export const DRAFT_PREP_MIN = 30 // 選秀前幾分鐘內仍是 pre-draft，面板顯示「選秀室準備中」
export const DRAFT_POLL_SLOW_MS = 30 * 1000
export const DRAFT_POLL_FAST_MS = 5 * 1000
export const DRAFT_FAST_FROM_MIN = 1 // 剩餘幾分鐘（含）以內改成快速輪詢
export const DRAFT_FAST_UNTIL_MIN = 2 // 歸零後幾分鐘（含）內維持快速輪詢，之後退回慢速直到放棄
export const DRAFT_POLL_GIVEUP_MIN = 30 // 選秀時間已過幾分鐘仍是 pre-draft 就不再輪詢
const MAX_WAIT_MS = 60 * 1000 // 還沒進入輪詢窗口時，最久睡多久再重新檢查（時間被改過、電腦休眠喚醒時不會睡過頭）

const MIN = 60 * 1000

export const DEFAULTS = Object.freeze({
  windowMin: DRAFT_POLL_WINDOW_MIN,
  prepMin: DRAFT_PREP_MIN,
  slowMs: DRAFT_POLL_SLOW_MS,
  fastMs: DRAFT_POLL_FAST_MS,
  fastFromMin: DRAFT_FAST_FROM_MIN,
  fastUntilMin: DRAFT_FAST_UNTIL_MIN,
  giveUpMin: DRAFT_POLL_GIVEUP_MIN,
})

const toMs = (value) => {
  if (value === null || value === undefined || value === '') return null
  const ms = value instanceof Date ? value.getTime() : typeof value === 'number' ? value : new Date(value).getTime()
  return Number.isFinite(ms) ? ms : null
}

/** 距離選秀開始還有幾毫秒（過了是負數）；選秀時間或現在時間無法解析回 null */
export function remainingMs(now, draftTime) {
  const n = toMs(now)
  const d = toMs(draftTime)
  if (n === null || d === null) return null
  return d - n
}

const pollable = ({ draftType, status }) => draftType === 'Live Draft' && status === 'pre-draft'

/**
 * 下一次重讀聯盟狀態要等幾毫秒（快速 5 秒：歸零前 1 分鐘～歸零後 2 分鐘；慢速 30 秒：其餘窗口內）；
 * null 表示現在不需要輪詢（不是 Live Draft、沒有選秀時間、狀態不是 pre-draft、
 * 還沒進入 30 分鐘窗口，或已經超過放棄時間）。還沒進入窗口時請用 msUntilPollWindow 決定何時再檢查。
 */
export function nextPollDelay({ now, draftTime, status, draftType }, opts = {}) {
  const o = { ...DEFAULTS, ...opts }
  if (!pollable({ draftType, status })) return null
  const rem = remainingMs(now, draftTime)
  if (rem === null) return null
  if (rem < -o.giveUpMin * MIN) return null
  if (rem <= o.fastFromMin * MIN && rem >= -o.fastUntilMin * MIN) return o.fastMs // 歸零前 1 分鐘到歸零後 2 分鐘
  if (rem <= o.windowMin * MIN) return o.slowMs // 其餘（含歸零 2 分鐘後、放棄之前）
  return null
}

/** 還要等幾毫秒才會進入輪詢窗口（已在窗口內、或根本不需要輪詢回 null）。最長回 60 秒，讓呼叫端定期重新檢查 */
export function msUntilPollWindow({ now, draftTime, status, draftType }, opts = {}) {
  const o = { ...DEFAULTS, ...opts }
  if (!pollable({ draftType, status })) return null
  const rem = remainingMs(now, draftTime)
  if (rem === null) return null
  const wait = rem - o.windowMin * MIN
  if (wait <= 0) return null
  return Math.min(wait, MAX_WAIT_MS)
}

/**
 * 選秀面板該顯示哪一個階段：
 *   countdown  還沒到準備時間（剩餘 ≥ 30 分鐘）：只顯示倒數
 *   preparing  剩餘不到 30 分鐘、狀態仍是 pre-draft：倒數＋「選秀室準備中，請稍後」
 *   starting   選秀時間已到、狀態仍是 pre-draft：「選秀時間已到，系統正在開始選秀…」，頁面會自動更新
 *   stalled    選秀時間已過放棄時間（預設 30 分鐘）仍是 pre-draft：「選秀似乎沒有正常開始」，輪詢已經停止，不能再說會自動更新（#508）
 *   open       狀態是 drafting now：選秀進行中＋進入選秀室
 *   ended      選秀已經結束（或不是選秀中的其他狀態）：不顯示狀態區塊
 *   unknown    選秀時間無法解析：不顯示狀態區塊
 */
export function draftPanelPhase({ now, draftTime, status }, opts = {}) {
  const o = { ...DEFAULTS, ...opts }
  if (status === 'drafting now') return 'open'
  if (status !== 'pre-draft') return 'ended'
  const rem = remainingMs(now, draftTime)
  if (rem === null) return 'unknown'
  if (rem < -o.giveUpMin * MIN) return 'stalled' // 與 nextPollDelay 的放棄條件同一條線
  if (rem <= 0) return 'starting'
  if (rem < o.prepMin * MIN) return 'preparing'
  return 'countdown'
}

/**
 * 面板階段還有幾毫秒會改變（preparing → starting → stalled 的邊界）；沒有下一個邊界回 null。
 * 面板要在邊界時重新繪製：歸零之後倒數不再每秒更新，沒有別的東西會讓它重繪，不補這個計時器就永遠停在「系統正在開始選秀」。
 * 最長回 60 秒（時間被改過、電腦休眠醒來時重新計算，不會睡過頭）。
 */
export function msUntilPanelChange({ now, draftTime, status }, opts = {}) {
  const o = { ...DEFAULTS, ...opts }
  if (status !== 'pre-draft') return null
  const rem = remainingMs(now, draftTime)
  if (rem === null) return null
  const waits = []
  if (rem >= o.prepMin * MIN) waits.push(rem - o.prepMin * MIN + 1) // countdown → preparing（rem < prepMin）
  if (rem > 0) waits.push(rem) // → starting（rem <= 0）
  if (rem >= -o.giveUpMin * MIN) waits.push(rem + o.giveUpMin * MIN + 1) // → stalled（rem < -giveUp）
  if (!waits.length) return null
  return Math.min(Math.min(...waits), MAX_WAIT_MS)
}

const defaultTimers = { setTimeout: (...a) => globalThis.setTimeout(...a), clearTimeout: (...a) => globalThis.clearTimeout(...a) }
const STOP_STATUSES = new Set([401, 403, 404]) // 沒有權限讀或聯盟不存在：再打也一樣，停止

/**
 * 輪詢器（純 JS，計時器與 document 可注入）。
 *   getParams()      → { draftTime, status, draftType }，每次排程都重新讀（呼叫端放在 ref）
 *   fetchStatus()    → Promise<string|null>，只讀聯盟狀態
 *   onStatus(status) 讀到狀態時呼叫（呼叫端 setLeagueStatus 並同步快取）
 * 回傳 { reschedule, stop }。呼叫端在選秀時間或狀態變動時呼叫 reschedule()。
 * 只會同時有一個請求在途；讀取失敗不中斷（下一輪再試），但 401／403／404 會永久停止。
 * 讀到的新狀態立刻影響下一次排程（不等 React 重繪），所以變成 drafting now 就不會再多打一次。
 */
export function createDraftStatusWatcher({ getParams, fetchStatus, onStatus, getNow = () => Date.now(), doc = globalThis.document, timers = defaultTimers, opts = {} }) {
  let timer = null
  let stopped = false
  let inflight = false
  let known = null // { from, to }：最近一次讀到的狀態，用來在 getParams 還沒更新前先套用

  const clear = () => { if (timer) { timers.clearTimeout(timer); timer = null } }
  const hidden = () => Boolean(doc && doc.hidden)
  const current = () => {
    const p = getParams() || {}
    const status = known && known.from === p.status ? known.to : p.status
    return { ...p, status, now: getNow() }
  }

  const schedule = () => {
    clear()
    if (stopped || hidden()) return
    const p = current()
    const delay = nextPollDelay(p, opts)
    if (delay !== null) { timer = timers.setTimeout(poll, delay); return }
    const wait = msUntilPollWindow(p, opts)
    if (wait !== null) timer = timers.setTimeout(schedule, wait)
  }

  const poll = async () => {
    timer = null
    if (stopped || hidden() || inflight) return schedule()
    // timer 是「排程當下」算好的；觸發時可能已過了放棄時間，或狀態已被呼叫端改掉（不經過 reschedule）。
    // 送請求前用「現在」重新確認，不再輪詢就不打（schedule() 會視情況停止或排到下一個窗口）。
    if (nextPollDelay(current(), opts) === null) return schedule()
    inflight = true
    try {
      const status = await fetchStatus()
      if (stopped) return
      if (status) {
        known = { from: (getParams() || {}).status, to: status }
        onStatus(status)
      }
    } catch (err) {
      if (STOP_STATUSES.has(err?.status)) { stopped = true; return }
    } finally {
      inflight = false
    }
    schedule()
  }

  const onVisibility = () => {
    if (stopped) return
    if (hidden()) { clear(); return }
    const p = current()
    if (nextPollDelay(p, opts) !== null) { clear(); poll() } else schedule() // 回到前景：在輪詢範圍內就立刻補抓一次
  }
  if (doc && doc.addEventListener) doc.addEventListener('visibilitychange', onVisibility)
  schedule()

  return {
    reschedule: () => { if (!stopped) schedule() },
    stop: () => {
      stopped = true
      clear()
      if (doc && doc.removeEventListener) doc.removeEventListener('visibilitychange', onVisibility)
    },
  }
}
