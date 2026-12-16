import { withApi } from '@/lib/server/handler'
import { importCpblBox } from '@/lib/server/domains/adminCpbl'

// 後台「數據登錄」一鍵帶入官網數據。只有網站管理員。
//   POST { game_uuid, refresh? }   game_uuid＝賽程表（cpbl_schedule）那一場
//   1. 一律走 Scrape.do 向官網抓這一場（每次扣 10 credits；未啟用 Scrape.do 時回 503，不直連官網）
//   2. 走和排程／後台抓取同一條路（cpblIngest.manualIngest：Scrape.do 台灣家用 IP、斷路器、
//      8 秒冷卻）抓一場進資料庫，再從資料庫讀
//   3. 整理成登錄頁貼上框吃的文字（客隊、主隊各一段）與比分回傳；寫入資料庫仍由登錄頁原本的流程做（預覽 → 確認 → 登錄）
//   · 比賽還沒結束也會回傳目前的數據，但 finished 為 false，登錄頁會提醒。
//   · 從官網抓失敗時回對應的狀態碼，附 { outcome, blockedUntil }。
export const POST = withApi(async (request) => importCpblBox(await request.json().catch(() => ({}))),
  { access: 'siteAdmin', label: 'stats-entry cpbl-import', fallback: '帶入官網數據失敗', showRaw: true })
