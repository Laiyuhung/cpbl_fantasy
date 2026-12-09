import { requireSelf } from '@/lib/auth';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { normalizeRosterPositions } from '@/lib/rosterSlots';
import { isTradeDeadlinePassed } from '@/lib/tradeDeadline';
import { friendlyError } from '@/lib/apiError'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// POST: 建立 pending trade
export async function POST(request) {
  try {
    const body = await request.json();
    const {
      league_id,
      initiator_manager_id,
      recipient_manager_id,
      initiator_player_ids,
      recipient_player_ids
    } = body;
    // 發起交易的人必須是登入者本人
    const { errorResponse: initiatorAuthError } = await requireSelf(initiator_manager_id);
    if (initiatorAuthError) return initiatorAuthError;

    if (!league_id || !initiator_manager_id || !recipient_manager_id) {
      return NextResponse.json({ success: false, error: '缺少必要欄位' }, { status: 400 });
    }
    if (!Array.isArray(initiator_player_ids) || !Array.isArray(recipient_player_ids)) {
      return NextResponse.json({ success: false, error: '球員ID格式錯誤' }, { status: 400 });
    }

    // 檢查聯盟設定中的交易截止日
    // （截止日當天還可以，過了當天就不行；一律用台灣日期，和資料庫的 auto_cancel_expired_trades／process_accepted_trades 一致）
    const { data: leagueSettings, error: settingsError } = await supabase
      .from('league_settings')
      .select('trade_end_date')
      .eq('league_id', league_id)
      .single();

    if (!settingsError && leagueSettings && isTradeDeadlinePassed(leagueSettings.trade_end_date)) {
      return NextResponse.json({
        success: false,
        error: '已超過交易截止日，無法再提出交易'
      }, { status: 400 });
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
      return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
    return NextResponse.json({ success: true });
  } catch (err) {
    return NextResponse.json({ success: false, error: friendlyError(err) }, { status: 500 });
  }
}
// GET: 取得 pending trades
export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const league_id = searchParams.get('league_id');
    const manager_id = searchParams.get('manager_id');
    const { errorResponse: authError } = await requireSelf(manager_id);
    if (authError) return authError;
    const time_window = searchParams.get('time_window') || '2027 Season';

    if (!league_id || !manager_id) {
      return NextResponse.json({ success: false, error: '缺少聯盟編號或玩家編號' }, { status: 400 });
    }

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
      return NextResponse.json({ success: false, error: friendlyError(tradesError) }, { status: 500 });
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
      return NextResponse.json({ success: false, error: friendlyError(tradesError) }, { status: 500 });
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

    return NextResponse.json({
      success: true,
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
    });
  } catch (err) {
    return NextResponse.json({ success: false, error: friendlyError(err) }, { status: 500 });
  }
}
