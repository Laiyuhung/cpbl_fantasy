// 把資料庫的聯盟設定列（league_settings）轉成「建立聯盟表單」用的設定物件（續開聯盟預填用）。
// base＝表單的預設設定，資料庫某欄是空的就用預設值。對照表在 leagueSettingsSchema.js。
import { rowToForm } from '@/lib/shared/leagueSettingsSchema'

export function mapRowToFormSettings(data, base) {
  return rowToForm(data, base)
}

/**
 * 續開時，哪些設定要換成新賽季的值、而不是照舊：
 *   · 開始計分日、季後賽開始日、交易截止日：舊值如果仍在新賽季的可選清單裡就沿用，否則用預設
 *   · 選秀時間、手動登錄的登錄期限：一律留空（新賽季要重新選）
 * options：{ startScoring: [...], playoffsStart: [...], tradeDeadline: [...] }
 */
export function applyNewSeasonDates(settings, oldRow, options, base) {
  const next = JSON.parse(JSON.stringify(settings))
  const keep = (value, list, fallback) => (list?.includes(value) ? value : fallback)
  next.scoring['Start Scoring On'] = keep(oldRow.start_scoring_on, options.startScoring, base.scoring['Start Scoring On'])
  next.playoffs['Playoffs start'] = oldRow.playoffs === 'No playoffs' ? base.playoffs['Playoffs start'] : keep(oldRow.playoffs_start, options.playoffsStart, base.playoffs['Playoffs start'])
  next.acquisitions['Trade Deadline'] = keep(oldRow.trade_end_date, options.tradeDeadline, base.acquisitions['Trade Deadline'])
  next.general['Live Draft Time'] = ''
  next.general['Manual Draft Deadline'] = '' // 手動登錄的登錄期限也不沿用（設計文件 2.14）
  return next
}
