// 站內確認對話框的「問答」邏輯（取代 window.confirm 的同步阻塞）：純函式，畫面由 useConfirm 與 ConfirmDialog 負責。
//   const gate = createConfirmGate((req) => setReq(req))
//   const ok = await gate.ask({ title, message, tone: 'danger' })   // 使用者按確定 → true；按返回／Esc／點背景 → false
//   gate.settle(true | false)                                       // 對話框按鈕呼叫
// 同時只會有一個問題：新的問題進來時，前一個當作「取消」。

const DEFAULTS = { title: '請確認', confirmText: '確定', cancelText: '返回', tone: 'primary' }

/** 字串當作 message；物件與預設值合併（空字串、undefined 都用預設）。 */
export function normalizeConfirm(arg) {
  const o = typeof arg === 'string' ? { message: arg } : { ...(arg || {}) }
  const out = { message: o.message == null ? '' : String(o.message) }
  for (const k of Object.keys(DEFAULTS)) out[k] = o[k] || DEFAULTS[k]
  return out
}

export function createConfirmGate(onChange) {
  let current = null
  let resolve = null
  const settle = (value) => {
    const r = resolve
    resolve = null
    current = null
    onChange?.(null)
    r?.(Boolean(value))
  }
  return {
    ask(arg) {
      if (resolve) settle(false)
      return new Promise((res) => {
        resolve = res
        current = normalizeConfirm(arg)
        onChange?.(current)
      })
    },
    settle,
    get current() { return current },
  }
}
