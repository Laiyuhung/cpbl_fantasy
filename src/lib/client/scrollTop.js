// 「回到最上」按鈕的判斷（純函式，方便測試）。

// 往下捲超過一個螢幕高度才出現（頁面很短、一屏看得完的時候不需要）；螢幕很矮時至少要捲過 MIN_SHOW_PX。
export const MIN_SHOW_PX = 400

export function shouldShowScrollTop(scrollY, viewportHeight) {
  const y = Number(scrollY)
  if (!Number.isFinite(y)) return false
  const threshold = Math.max(MIN_SHOW_PX, Number(viewportHeight) || 0)
  return y > threshold
}

// 使用者設定「減少動態效果」時直接跳到最上面，不要平滑捲動
export function scrollTopBehavior(prefersReducedMotion) {
  return prefersReducedMotion ? 'auto' : 'smooth'
}
