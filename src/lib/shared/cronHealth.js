// 排程健康狀態的判斷（純函式，後台頁與 /api/health 共用）。資料來源是資料庫的 cron_health view（migration 20270128）。
//   disabled：已停用
//   failing：最近一次執行是失敗（pg_cron 記為 failed）
//   stale：啟用中但紀錄裡（只保留 3 天）完全沒有成功過
//   ok：其他
// matchup-rollover 的 {ok:false} 由 cron_business_runs 補記；其他工作仍以 pg_cron 為準。
export function cronJobStatus(job) {
  if (!job.active) return 'disabled'
  if (job.last_status === 'failed') return 'failing'
  if (job.business_last_ok === false) return 'failing'
  if (!job.last_success_at) return 'stale'
  return 'ok'
}

/** 整體：有任何一個 failing → 'degraded'，否則 'ok'（stale 只在後台頁標示，不讓監控誤報） */
export function cronOverall(jobs) {
  return (jobs || []).some((j) => cronJobStatus(j) === 'failing') ? 'degraded' : 'ok'
}

export const CRITICAL_CRON_NAMES = [
  'cpbl-live-tick', 'cpbl-trans-tick', 'matchup-rollover',
  'waiver-cycle', 'trade-cycle', 'notify-push',
]

/** 公開健康端點只回排程名稱、狀態、最後成功時間，不包含錯誤內容。 */
export function criticalCronSnapshot(jobs) {
  const byName = new Map((jobs || []).map((job) => [job.jobname, job]))
  return CRITICAL_CRON_NAMES.map((jobname) => {
    const job = byName.get(jobname)
    return { jobname, status: job ? cronJobStatus(job) : 'missing', last_success_at: job?.last_success_at ?? null }
  })
}
