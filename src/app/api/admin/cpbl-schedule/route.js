import { withApi } from '@/lib/server/handler'
import { querySchedule, createScheduleGames, updateScheduleGame, deleteScheduleGame } from '@/lib/server/domains/adminCpbl'

// 後台中職賽程（資料表 cpbl_schedule，所有賽季都在這張）。只有網站管理員。
// 輸入的日期時間都是台灣時間，資料庫存 UTC timestamp。
//   GET    ?date= | ?from=&to=（預設今天前後 30 天）→ { data }
//          ?next_no=1&year=&major=&stage=            → { next_no, used }（最小的還沒用過的場次編號）
//          ?open_postponed=1&year=                   → { data }（還沒有補賽的延賽）
//          ?related=<uuid>                           → { data }（同一場的所有列：原賽事＋補賽）
//   POST   { schedules: [...] }                      → { count }
//   PUT    { uuid, updates, reschedule? }            → { data, newGame, warning }
//   DELETE ?uuid=                                    → {}
const opts = (method) => ({ access: 'siteAdmin', label: `CPBL Schedule API ${method}`, fallback: '伺服器發生錯誤' })

export const GET = withApi(async (request) => querySchedule(new URL(request.url).searchParams), opts('GET'))
export const POST = withApi(async (request) => createScheduleGames(await request.json()), opts('POST'))
export const PUT = withApi(async (request) => updateScheduleGame(await request.json()), opts('PUT'))
export const DELETE = withApi(async (request) => deleteScheduleGame(new URL(request.url).searchParams.get('uuid')), opts('DELETE'))
