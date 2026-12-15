import 'server-only'
// 對戰領域的對外入口：route 與其他領域只能 import 這個檔（規範見 docs/architecture/domains.md）。
export { getWeekMatchups, getMyMatchup, getTodayBox, getWeekStats, getWeekPlayerStats } from './service'
