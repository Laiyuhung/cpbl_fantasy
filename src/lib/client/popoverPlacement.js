// 浮出視窗（portal、position: fixed）的定位：純函式，方便測試。
// 規則：
//   · 寬度不超過視窗（左右各留 MARGIN）；水平置中在按鈕上，夾在 [MARGIN, 視窗寬 − 寬度 − MARGIN] 之內
//   · 下方空間夠（>= PREFER_BELOW）就往下開；不夠而且上方空間比較大才往上開
//   · 高度一律限制在「所在那一側的可用空間」內（max-height），內容超過時由面板自己捲動；
//   · 算完位置後再把面板夾進視窗：寬度與高度的下限都不會超過「視窗尺寸 − 2 × MARGIN」，
//     上緣／下緣／左右緣永遠不會跑出視窗（視窗小到放不下時，寧可縮小面板，面板內本來就能捲動）
export const POPOVER_MARGIN = 8
export const POPOVER_GAP = 8
export const POPOVER_PREFER_BELOW = 240

/**
 * rect：按鈕的 getBoundingClientRect()（只用 left／right／top／bottom／width）。
 * 回傳 { left, width, maxHeight, above, top?（往下開）, bottom?（往上開，距離視窗底部的距離） }
 */
export function placePopover({ rect, viewportW, viewportH, panelW = 288 }) {
  const availW = Math.max(0, viewportW - 2 * POPOVER_MARGIN)
  const width = Math.min(Math.max(120, Math.min(panelW, availW)), availW)
  const centered = rect.left + (rect.width ?? rect.right - rect.left) / 2 - width / 2
  const left = Math.max(POPOVER_MARGIN, Math.min(centered, viewportW - width - POPOVER_MARGIN))
  const spaceBelow = viewportH - rect.bottom - POPOVER_GAP - POPOVER_MARGIN
  const spaceAbove = rect.top - POPOVER_GAP - POPOVER_MARGIN
  const above = spaceBelow < POPOVER_PREFER_BELOW && spaceAbove > spaceBelow
  const cap = Math.max(0, viewportH - 2 * POPOVER_MARGIN)
  const maxHeight = Math.min(cap, Math.max(60, above ? spaceAbove : spaceBelow))
  // 面板實際高度 <= maxHeight，所以只要 [MARGIN, 視窗高 − MARGIN − maxHeight] 之內，上下緣就都在視窗裡
  const lowest = viewportH - POPOVER_MARGIN - maxHeight
  return above
    ? { left, width, maxHeight, above, bottom: Math.max(POPOVER_MARGIN, Math.min(viewportH - rect.top + POPOVER_GAP, lowest)) }
    : { left, width, maxHeight, above, top: Math.max(POPOVER_MARGIN, Math.min(rect.bottom + POPOVER_GAP, lowest)) }
}
