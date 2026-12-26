// 浮出視窗（TieNotePopover）的焦點決策：純函式，元件只負責套用結果，方便直接測輸入輸出。

/**
 * 按 Esc 關閉面板時，要不要把焦點還給「!」按鈕？
 * 只有焦點在按鈕上，或在面板內時才還；焦點在別處（另一個輸入框、body、iframe…）就留著，不搶焦點。
 */
export function shouldRestoreFocus({ active, button, panel }) {
  if (!active) return false
  if (active === button) return true
  return !!panel?.contains?.(active)
}

/**
 * 面板開啟時按 Tab／Shift+Tab：要把焦點移到哪裡？回傳 first／last／panel 其中之一，
 * 或 null（不攔截，交給瀏覽器預設處理）。可聚焦元素 count 為 0 時一律留在面板本身。
 *   · Shift+Tab 在第一個可聚焦元素或面板本身 → 繞到最後一個
 *   · Tab 在最後一個 → 繞回第一個
 */
export function nextTrapTarget({ shift, active, first, last, panel, count }) {
  if (count === 0) return panel
  if (shift && (active === first || active === panel)) return last
  if (!shift && active === last) return first
  return null
}
