// 對話框的焦點循環（#521 建議 1）。純函式，沒有 DOM 相依，可用 node 測試。
//   count        對話框內可聚焦元素的數量
//   activeIndex  目前焦點在這些元素中的位置；-1＝焦點不在對話框內（例如在導覽列、或元素被移除後落到 BODY）
//   shift        是不是 Shift+Tab（往前）
// 回傳：
//   null          不用處理，讓瀏覽器照常移動焦點（還在對話框內、也不是頭尾）
//   { index }     要把焦點移到第 index 個元素（頭尾循環，或把跑到對話框外的焦點拉回來）
//   { dialog: true }  對話框內沒有任何可聚焦元素：焦點留在對話框本身（它要有 tabindex="-1"）
export function trapTarget({ count, activeIndex, shift = false }) {
  if (!(count > 0)) return { dialog: true }
  if (activeIndex < 0) return { index: shift ? count - 1 : 0 }
  if (shift && activeIndex === 0) return { index: count - 1 }
  if (!shift && activeIndex === count - 1) return { index: 0 }
  return null
}

/** 對話框內「可以用 Tab 聚焦」的元素選擇器（不含 disabled、tabindex="-1"、隱藏的） */
export const FOCUSABLE_SELECTOR = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])', 'select:not([disabled])',
  'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])',
].join(',')
