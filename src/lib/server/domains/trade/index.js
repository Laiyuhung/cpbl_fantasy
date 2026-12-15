import 'server-only'
// 交易領域的對外入口：route 與其他領域只能 import 這個檔（規範見 docs/architecture/domains.md）。
export { proposeTrade, respondToTrade, vetoTrade, listActiveTrades, countActiveTrades, listTradesForViewer } from './service'
