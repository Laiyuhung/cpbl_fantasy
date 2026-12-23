// 全站換頁的「已經點到了」回饋：點連結或呼叫 router.push／replace 後立刻在頁面頂端顯示進度條，
// 換頁完成（pathname 改變）才收起。狀態與判斷都放在這裡（純函式＋極小的訂閱機制），元件在 components/NavProgress.js。

// 保險：超過這麼久還沒換頁（導向失敗、被取消、點到沒有真的換頁的連結）就收起，不讓進度條一直掛著
export const NAV_FAILSAFE_MS = 12000

const listeners = new Set()
let active = false
let timer = null

const emit = () => { for (const fn of [...listeners]) fn(active) }

export function startNav(failsafeMs = NAV_FAILSAFE_MS) {
  if (timer) clearTimeout(timer)
  timer = setTimeout(finishNav, failsafeMs)
  if (!active) { active = true; emit() }
}

export function finishNav() {
  if (timer) { clearTimeout(timer); timer = null }
  if (active) { active = false; emit() }
}

export const isNavActive = () => active

export function subscribeNav(fn) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

/**
 * 這個目標網址會不會「換頁」（同網站、路徑不同）。只改查詢字串或 # 的導向是原頁內的狀態切換，不顯示進度條。
 * current：{ origin, pathname }。無法解析的網址一律回 false。
 */
export function targetChangesPath(href, current) {
  if (typeof href !== 'string' || !href || href.startsWith('#') || /^(javascript|mailto|tel):/i.test(href)) return false
  try {
    const url = new URL(href, `${current.origin}${current.pathname}`)
    return url.origin === current.origin && url.pathname !== current.pathname
  } catch { return false }
}

/**
 * 這次點擊是不是「在本網站內換頁的連結」。e：click 事件（button／修飾鍵）；a：被點到的 <a>（href／target／download）。
 * 新分頁（Ctrl／Cmd／Shift／中鍵／target=_blank）、下載連結、同頁錨點都不算。
 */
export function isInternalNavClick(e, a, current) {
  if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false
  if (a.target && a.target !== '_self') return false
  if (a.hasAttribute?.('download')) return false
  return targetChangesPath(a.getAttribute?.('href') ?? a.href, current)
}

// 進度條的顯示狀態機：start → 顯示（active）；finish → 先「補滿淡出」（leaving）再在 fadeMs 後消失。
// 淡出的計時器一定要能取消：快速連續換頁時，新的一次開始要把前一次還沒到的消失計時取消，否則會提前把新的進度條關掉；元件卸載時也要取消。
export const NAV_FADE_MS = 350
const realTimers = { setTimeout: (...a) => globalThis.setTimeout(...a), clearTimeout: (...a) => globalThis.clearTimeout(...a) }

export function createBarController(onChange, { fadeMs = NAV_FADE_MS, timers = realTimers } = {}) {
  let fadeTimer = null
  const cancel = () => { if (fadeTimer !== null) { timers.clearTimeout(fadeTimer); fadeTimer = null } }
  return {
    onNav(on) {
      cancel()
      if (on) onChange({ active: true, leaving: false })
      else {
        onChange({ active: true, leaving: true })
        fadeTimer = timers.setTimeout(() => { fadeTimer = null; onChange({ active: false, leaving: false }) }, fadeMs)
      }
    },
    dispose: cancel,
  }
}
