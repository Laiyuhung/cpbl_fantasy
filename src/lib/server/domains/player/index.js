import 'server-only'
// 球員資料領域的對外入口：route 只能 import 這個檔（規範見 docs/architecture/domains.md）。
export { getEnglishLastNames, addPlayer, summarizeStats } from './service'
