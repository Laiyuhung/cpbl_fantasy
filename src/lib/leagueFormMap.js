// 把資料庫的聯盟設定列（league_settings）轉成「建立聯盟表單」用的設定物件（續開聯盟預填用）。
// base＝表單的預設設定，資料庫某欄是空的就用預設值。
const pick = (v, fallback) => (v === null || v === undefined ? fallback : v)
const str = (v, fallback) => (v === null || v === undefined ? fallback : String(v))

export function mapRowToFormSettings(data, base) {
  return {
    general: {
      'League Name': pick(data.league_name, base.general['League Name']),
      'Draft Type': pick(data.draft_type, base.general['Draft Type']),
      'Live Draft Pick Time': pick(data.live_draft_pick_time, base.general['Live Draft Pick Time']),
      'Live Draft Time': '', // 新賽季的選秀時間要重新選
      'Max Teams': str(data.max_teams, base.general['Max Teams']),
      'Scoring Type': pick(data.scoring_type, base.general['Scoring Type']),
    },
    acquisitions: {
      'Trade Deadline': pick(data.trade_end_date, base.acquisitions['Trade Deadline']),
      'Max Acquisitions per Week': str(data.max_acquisitions_per_week, base.acquisitions['Max Acquisitions per Week']),
    },
    waivers: {
      'Waiver Players Time': pick(data.waiver_players_unfreeze_time, base.waivers['Waiver Players Time']),
      'Allow non-major players from waivers or free agents to be added directly to the NA slot': pick(data.allow_injured_to_injury_slot, base.waivers['Allow non-major players from waivers or free agents to be added directly to the NA slot']),
      'Post Draft Waiver Time': pick(data.post_draft_players_unfreeze_time, base.waivers['Post Draft Waiver Time']),
    },
    trading: {
      'Trade Review': pick(data.trade_review, base.trading['Trade Review']),
      'Trade Reject Time': pick(data.trade_reject_time, base.trading['Trade Reject Time']),
      'Trade Reject percentage needed': pick(data.trade_reject_percentage, base.trading['Trade Reject percentage needed']),
    },
    roster: {
      'Min Innings pitched per team per week': str(data.min_innings_pitched_per_week, base.roster['Min Innings pitched per team per week']),
      'Foreigner On Team Limit': data.foreigner_on_team_limit === null ? 'No limit' : str(data.foreigner_on_team_limit, base.roster['Foreigner On Team Limit']),
      'Foreigner Active Limit': data.foreigner_active_limit === null ? 'No limit' : str(data.foreigner_active_limit, base.roster['Foreigner Active Limit']),
      'Roster Positions': pick(data.roster_positions, base.roster['Roster Positions']),
    },
    scoring: {
      'Start Scoring On': base.scoring['Start Scoring On'], // 新賽季的日期，後面由表單依可選日期決定
      'Batter Stat Categories': pick(data.batter_stat_categories, base.scoring['Batter Stat Categories']),
      'Pitcher Stat Categories': pick(data.pitcher_stat_categories, base.scoring['Pitcher Stat Categories']),
    },
    playoffs: {
      'Playoffs': pick(data.playoffs, base.playoffs['Playoffs']),
      'Playoffs start': base.playoffs['Playoffs start'],
      'Playoff/ranking Tie-Breaker': pick(data.playoff_tie_breaker, base.playoffs['Playoff/ranking Tie-Breaker']),
      'Playoff Reseeding': pick(data.playoff_reseeding, base.playoffs['Playoff Reseeding']),
      'Lock Eliminated Teams': pick(data.lock_eliminated_teams, base.playoffs['Lock Eliminated Teams']),
    },
    league: {
      'Make League Publicly Viewable': pick(data.make_league_publicly_viewable, base.league['Make League Publicly Viewable']),
      'Public Join Approval': pick(data.public_join_requires_approval, base.league['Public Join Approval']),
      'Invite Permissions': pick(data.invite_permissions, base.league['Invite Permissions']),
    },
  }
}

/**
 * 續開時，哪些設定要換成新賽季的值、而不是照舊：
 *   · 開始計分日、季後賽開始日、交易截止日：舊值如果仍在新賽季的可選清單裡就沿用，否則用預設
 *   · 選秀時間：一律留空（新賽季要重新選）
 * options：{ startScoring: [...], playoffsStart: [...], tradeDeadline: [...] }
 */
export function applyNewSeasonDates(settings, oldRow, options, base) {
  const next = JSON.parse(JSON.stringify(settings))
  const keep = (value, list, fallback) => (list?.includes(value) ? value : fallback)
  next.scoring['Start Scoring On'] = keep(oldRow.start_scoring_on, options.startScoring, base.scoring['Start Scoring On'])
  next.playoffs['Playoffs start'] = oldRow.playoffs === 'No playoffs' ? base.playoffs['Playoffs start'] : keep(oldRow.playoffs_start, options.playoffsStart, base.playoffs['Playoffs start'])
  next.acquisitions['Trade Deadline'] = keep(oldRow.trade_end_date, options.tradeDeadline, base.acquisitions['Trade Deadline'])
  next.general['Live Draft Time'] = ''
  return next
}
