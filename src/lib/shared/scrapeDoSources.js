// Scrape.do 用量的來源（scrape_do_usage.source）與中文名稱，前後端共用（#117）。
export const SCRAPE_DO_SOURCES = Object.freeze({
  live: '即時同步',
  trans: '升降登錄',
  cron_today: '排程抓今天',
  cron_backfill: '排程補歷史',
  admin_box_ingest: '後台手動抓取',
  admin_cpbl_import: '數據登錄帶入官網',
  admin_manual: '手動抓取（其他）',
  script: '本機腳本',
})
