import { requireSelf, requireLeagueMember } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { normalizeRosterPositions } from '@/lib/shared/rosterSlots';
import { isTradeDeadlinePassed } from '@/lib/shared/tradeDeadline';
import { withApi, ApiError } from '@/lib/server/handler';
import { parseQuery, parseBody } from '@/lib/server/validate';
import { validateTradeShape, validateTradeParties } from '@/lib/shared/tradeValidation';
import { DEFAULT_TIME_WINDOW } from '@/lib/shared/season';

// POST: 建立 pending trade
export const POST = withApi(async (request) => {
  const {
    league_id,
    initiator_manager_id,
    recipient_manager_id,
    initiator_player_ids,
    recipient_player_ids
  } = parseBody(await request.json(), {
    league_id: { type: 'uuid', label: '聯盟編號' },
    initiator_manager_id: { type: 'uuid', label: '發起人編號' },
    recipient_manager_id: { type: 'uuid', label: '交易對象編號' },
    initiator_player_ids: { type: 'array', label: '球員ID', max: 50 },
    recipient_player_ids: { type: 'array', label: '球員ID', max: 50 },
  });
  // 發起交易的人必須是登入者本人
  const { errorResponse: initiatorAuthError } = await requireSelf(initiator_manager_id);
  if (initiatorAuthError) return initiatorAuthError;


  // 雙方都必須是這個聯盟的成員，交易的球員必須各自屬於提案的那一方（不信任前端傳來的名單）
  const shapeError = validateTradeShape({ initiatorId: initiator_manager_id, recipientId: recipient_manager_id, initiatorIds: initiator_player_ids, recipientIds: recipient_player_ids });
  if (shapeError) throw new ApiError(shapeError.status, shapeError.error);
  const allIds = [...initiator_player_ids, ...recipient_player_ids];
  const [{ data: memberRows, error: memberError }, { data: ownRows, error: ownError }] = await Promise.all([
    supabase.from('league_members').select('manager_id').eq('league_id', league_id).in('manager_id', [initiator_manager_id, recipient_manager_id]),
    allIds.length
      ? supabase.from('league_player_ownership').select('player_id, manager_id').eq('league_id', league_id).in('player_id', allIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (memberError) throw memberError;
  if (ownError) throw ownError;
  const partyError = validateTradeParties({
    initiatorId: initiator_manager_id,
    recipientId: recipient_manager_id,
    initiatorIds: initiator_player_ids,
    recipientIds: recipient_player_ids,
    memberIds: (memberRows || []).map((m) => m.manager_id),
    owners: new Map((ownRows || []).map((r) => [String(r.player_id), r.manager_id])),
  });
  if (partyError) throw new ApiError(partyError.status, partyError.error);

  // 檢查聯盟設定中的交易截止日
  // （截止日當天還可以，過了當天就不行；一律用台灣日期，和資料庫的 auto_cancel_expired_trades／process_accepted_trades 一致）
  const { data: leagueSettings, error: settingsError } = await supabase
    .from('league_settings')
    .select('trade_end_date')
    .eq('league_id', league_id)
    .single();

  if (!settingsError && leagueSettings && isTradeDeadlinePassed(leagueSettings.trade_end_date)) {
    throw new ApiError(400, '已超過交易截止日，無法再提出交易');
  }

  // 寫入 pending_trade 表
  const { error } = await supabase.from('pending_trade').insert([
    {
      league_id,
      status: 'pending',
      initiator_manager_id,
      recipient_manager_id,
      initiator_player_ids,
      recipient_player_ids
    }
  ]);
  if (error) {
    throw error;
  }
  return {};
}, { label: 'trade/pending' });
// GET: 取得 pending trades
export const GET = withApi(async (request) => {
  const { league_id, manager_id, time_window } = parseQuery(request.url, {
    league_id: { type: 'uuid', label: '聯盟編號' },
    manager_id: { type: 'uuid', label: '玩家編號' },
    time_window: { type: 'string', required: false, default: DEFAULT_TIME_WINDOW, max: 40 },
  });
  const { errorResponse: authError } = await requireSelf(manager_id);
  if (authError) return authError;

  // 必須是這個聯盟的成員：下面會回傳「已接受、等待審核期」的交易（含雙方球員與名單），不能讓非成員看到
  const { errorResponse: memberError } = await requireLeagueMember(league_id);
  if (memberError) return memberError;

  // Fetch league settings for roster positions and stat categories
  const { data: settings, error: settingsError } = await supabase
    .from('league_settings')
    .select('roster_positions, batter_stat_categories, pitcher_stat_categories')
    .eq('league_id', league_id)
    .single();

  if (settingsError) {
    console.error('Error fetching league settings:', settingsError);
  }

  // Fetch league members to get nicknames
  const { data: members, error: membersError } = await supabase
    .from('league_members')
    .select('manager_id, nickname')
    .eq('league_id', league_id);

  const memberMap = {};
  if (members) {
    members.forEach(m => {
      memberMap[m.manager_id] = m.nickname;
    });
  }

  // Calculate 48 hours ago
  const fortyEightHoursAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);

  // Fetch pending trades where the user is either initiator or recipient
  // Fetch trades where the user is either initiator or recipient
  // We want PENDING trades OR (Resolved trades updated within last 48 hours)
  const { data: trades, error: tradesError } = await supabase
    .from('pending_trade')
    .select(`
      *,
      initiator:managers!fk_pending_trade_initiator (name),
      recipient:managers!fk_pending_trade_recipient (name)
    `)
    .eq('league_id', league_id)
    .order('created_at', { ascending: false });

  // Fetch viewer's role
  const { data: viewerMember } = await supabase
    .from('league_members')
    .select('role')
    .eq('league_id', league_id)
    .eq('manager_id', manager_id)
    .single();

  const viewerRole = viewerMember?.role || 'member';

  // Fetch trade settings
  const { data: tradeSettings } = await supabase
    .from('league_settings')
    .select('trade_review, trade_reject_percentage')
    .eq('league_id', league_id)
    .single();

  const tradeReview = tradeSettings?.trade_review || 'League votes';
  const tradeRejectPercentage = tradeSettings?.trade_reject_percentage || '50%';

  if (tradesError) {
    throw tradesError;
  }



  // Filter trades logic
  const filteredTrades = (trades || []).filter(t => {
    const isParticipant = t.initiator_manager_id === manager_id || t.recipient_manager_id === manager_id;

    // Pending trades are private to the two involved managers.
    if (t.status === 'pending') return isParticipant;

    // Rejected/cancelled trades are also private to involved managers, and only recent.
    if (t.status === 'rejected' || t.status === 'cancelled' || t.status === 'canceled') {
      const updatedAt = t.updated_at ? new Date(t.updated_at) : new Date(t.created_at);
      return isParticipant && updatedAt > fortyEightHoursAgo;
    }

    // Accepted trades stay visible for league review/veto.
    if (t.status === 'accepted') return true;

    // Other resolved trades are visible only within 48 hours.
    const updatedAt = t.updated_at ? new Date(t.updated_at) : new Date(t.created_at);
    return updatedAt > fortyEightHoursAgo;
  });

  if (tradesError) {
    throw tradesError;
  }

  // Enrich with player details and stats
  if (filteredTrades && filteredTrades.length > 0) {
    const playerIds = new Set();
    filteredTrades.forEach(t => {
      // Enrich nicknames
      if (t.initiator) t.initiator.nickname = memberMap[t.initiator_manager_id] || t.initiator.name;
      if (t.recipient) t.recipient.nickname = memberMap[t.recipient_manager_id] || t.recipient.name;

      if (Array.isArray(t.initiator_player_ids)) t.initiator_player_ids.forEach(id => playerIds.add(id));
      if (Array.isArray(t.recipient_player_ids)) t.recipient_player_ids.forEach(id => playerIds.add(id));
    });
    const ids = Array.from(playerIds);

    if (ids.length > 0) {
      // Fetch basic info from player_list
      const { data: playersData, error: playersError } = await supabase
        .from('player_list')
        .select('player_id, name, team, batter_or_pitcher')
        .in('player_id', ids);

      // Fetch positions from views
      const { data: batterPos, error: bError } = await supabase
        .from('v_batter_positions')
        .select('player_id, position_list')
        .in('player_id', ids);

      const { data: pitcherPos, error: pError } = await supabase
        .from('v_pitcher_positions')
        .select('player_id, position_list')
        .in('player_id', ids);

      // Fetch Stats
      const { data: batterStats, error: bsError } = await supabase
        .from('v_batting_summary')
        .select('*')
        .eq('time_window', time_window)
        .in('player_id', ids);

      const { data: pitcherStats, error: psError } = await supabase
        .from('v_pitching_summary')
        .select('*')
        .eq('time_window', time_window)
        .in('player_id', ids);

      if (playersData) {
        const playerMap = {};
        const posMap = {};
        const statsMap = {};

        if (batterPos) batterPos.forEach(p => posMap[p.player_id] = p.position_list);
        if (pitcherPos) pitcherPos.forEach(p => posMap[p.player_id] = p.position_list);

        if (batterStats) batterStats.forEach(s => statsMap[s.player_id] = s);
        if (pitcherStats) pitcherStats.forEach(s => statsMap[s.player_id] = s);

        playersData.forEach(p => {
          let pos = posMap[p.player_id];
          if (!pos) {
            pos = p.batter_or_pitcher === 'pitcher' ? 'P' : 'Util';
          }
          playerMap[p.player_id] = {
            ...p,
            position: pos,
            stats: statsMap[p.player_id] || {}
          };
        });

        filteredTrades.forEach(t => {
          t.initiator_players = (t.initiator_player_ids || []).map(id => playerMap[id] || { player_id: id, name: 'Unknown' });
          t.recipient_players = (t.recipient_player_ids || []).map(id => playerMap[id] || { player_id: id, name: 'Unknown' });
        });
      }
    }
  }

  return {
    trades: filteredTrades,
    settings: {
      roster_positions: normalizeRosterPositions(settings?.roster_positions || {}),
      batter_stat_categories: settings?.batter_stat_categories || [],
      pitcher_stat_categories: settings?.pitcher_stat_categories || []
    },
    viewer_role: viewerRole,
    trade_review: tradeReview,
    trade_reject_percentage: tradeRejectPercentage,
    total_member_count: members?.length || 0
  };
}, { label: 'trade/pending' });
