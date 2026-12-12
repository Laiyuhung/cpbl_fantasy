// 「分頁在背景就暫停」的輪詢器（純函式，document 與計時器可注入，方便測試）。
// start() 之後：分頁可見時每 ms 毫秒呼叫 fn；變成背景就停；回到前景立刻補呼叫一次並重新計時。
// 回傳 stop()。第一次的載入由呼叫端自己做。
export function createVisiblePoller(fn, ms, doc = globalThis.document, timers = { setInterval, clearInterval }) {
  let timer = null
  const run = () => fn()
  const begin = () => { if (!timer) timer = timers.setInterval(run, ms) }
  const end = () => { if (timer) { timers.clearInterval(timer); timer = null } }
  const onVisibility = () => {
    if (doc.hidden) end()
    else { run(); begin() }
  }
  if (!doc.hidden) begin()
  doc.addEventListener('visibilitychange', onVisibility)
  return () => { end(); doc.removeEventListener('visibilitychange', onVisibility) }
}
