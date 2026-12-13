// 「停手 N 毫秒後才執行一次」：連續呼叫 schedule() 會一直重新計時，只有最後一次之後才真的執行 fn。
// 用在後台連續登錄多場數據時，只在最後一場之後結算一次對戰與排名（而不是每場都結算）。
//   flush()：有排程就立刻執行（離開頁面時用，免得漏掉）；cancel()：取消排程。
export function createTrailingRunner(fn, delayMs, timers = { setTimeout, clearTimeout }) {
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
