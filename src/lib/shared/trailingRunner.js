// 「停手 N 毫秒後才執行一次」：連續呼叫 schedule() 會一直重新計時，只有最後一次之後才真的執行 fn。
// 用在後台連續登錄多場數據時，只在最後一場之後結算一次對戰與排名（而不是每場都結算）。
//   flush()：有排程就立刻執行（離開頁面時用，免得漏掉）；cancel()：取消排程。
// 預設計時器不能寫成 { setTimeout, clearTimeout }：瀏覽器的 setTimeout 必須以 window 為 this 呼叫，
// 掛在物件上再呼叫（timers.setTimeout(...)）會 TypeError: Illegal invocation（Node 不挑 this，所以只在瀏覽器壞）。同 visiblePoller.js。
const defaultTimers = { setTimeout: (...a) => globalThis.setTimeout(...a), clearTimeout: (...a) => globalThis.clearTimeout(...a) }
export function createTrailingRunner(fn, delayMs, timers = defaultTimers) {
  let timer = null
  const run = () => {
    timer = null
    return fn()
  }
  return {
    schedule() {
      if (timer !== null) timers.clearTimeout(timer)
      timer = timers.setTimeout(run, delayMs)
    },
    flush() {
      if (timer === null) return undefined
      timers.clearTimeout(timer)
      return run()
    },
    cancel() {
      if (timer !== null) timers.clearTimeout(timer)
      timer = null
    },
    get pending() { return timer !== null },
  }
}
