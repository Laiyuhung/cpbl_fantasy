// 排程健康狀態的判斷（純函式，後台頁與 /api/health 共用）。資料來源是資料庫的 cron_health view（migration 20270128）。
//   disabled：已停用
//   failing：最近一次執行是失敗（pg_cron 記為 failed）
//   stale：啟用中但紀錄裡（只保留 3 天）完全沒有成功過
//   ok：其他
// 限制：包裝函式自己 catch 例外再回 {ok:false}（例如 run_matchup_refresh）時，pg_cron 記為成功，這裡看不到。
export function cronJobStatus(job) {
  if (!job.active) return 'disabled'
  if (job.last_status === 'failed') return 'failing'
  if (!job.last_success_at) return 'stale'
  return 'ok'
}

/** 整體：有任何一個 failing → 'degraded'，否則 'ok'（stale 只在後台頁標示，不讓監控誤報） */
export function cronOverall(jobs) {
  return (jobs || []).some((j) => cronJobStatus(j) === 'failing') ? 'degraded' : 'ok'
}
