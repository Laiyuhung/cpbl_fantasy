import { withApi } from '@/lib/server/handler'
import { getStoredLiveBox } from '@/lib/server/domains/adminCpbl'

// 一場比賽的官網數據（比分、逐局、每位打者的每個打席、投手成績、目前局面）。
//   GET /api/cpbl/live?year=2026&kindCode=A&gameSno=308
//   · 只讀資料庫 cpbl_game_boxscores，**絕對不會直接打官網**（不管多少玩家在看，官網都不會多一個請求）
//   · 資料由排程（/api/cron/cpbl-ingest 或 scripts/cpbl-ingest.mjs）每 5 分鐘把進行中的比賽抓進來，結束後不再更新
//   · 這場還沒有資料（還沒開打／還沒抓／官網還沒有）→ 404，pending: true
export const GET = withApi(async (request) => {
  const q = new URL(request.url).searchParams
  return getStoredLiveBox({ year: q.get('year'), kindCode: q.get('kindCode'), gameSno: q.get('gameSno') })
}, { access: 'session', label: 'cpbl-live', fallback: '讀取數據失敗' })
