import { withApi } from '@/lib/server/handler'
import { getGameDayStatus } from '@/lib/server/domains/player'

// 某一天（?date=，預設台灣今天）的「未上場」名單：球隊已登錄當天比賽數據、但沒有數據的一軍球員。見 src/lib/server/gameDayStatus.js。
// 只回傳球員 ID 與球隊，不含個人資料，和其他球員數據 API 一樣不需要登入。
export const GET = withApi(
  async (request) => getGameDayStatus(new URL(request.url).searchParams.get('date')),
  { label: 'playerStats/game-day-status', fallback: '發生未預期的錯誤' },
)
