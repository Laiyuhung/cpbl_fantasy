import { withApi } from '@/lib/server/handler'
import { getStartingStatus } from '@/lib/server/domains/player'
import { getTaiwanDateString } from '@/lib/shared/taiwanDate'

// 某一天（?date=，預設台灣今天）的先發名單：打序、有公布名單的球隊、先發投手。公開的比賽資訊，不需要登入。
export const GET = withApi(async (request) => {
  const date = new URL(request.url).searchParams.get('date') || getTaiwanDateString()
  return { date, ...(await getStartingStatus(date)) }
}, { label: 'starting-status', fallback: '讀取先發狀態失敗' })
