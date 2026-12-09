import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { getSessionUserId } from '@/lib/auth'
import { normalizeRosterPositions } from '@/lib/rosterSlots'
import { loadPreviewWeeks } from '@/lib/startScoringOptions'
import { friendlyError } from '@/lib/apiError'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

function toCategoryWeights(rows = []) {
  const weights = { batter: {}, pitcher: {} };
  rows.forEach((row) => {
    if (!row?.category_type || !row?.category_name) return;
    if (!weights[row.category_type]) return;
    weights[row.category_type][row.category_name] = parseFloat(row.weight);
  });
  return weights;
}

export async function GET(request, { params }) {
  try {
    const { leagueId } = await params;
    const userId = await getSessionUserId()

    if (!userId) {
      return NextResponse.json({ success: false, error: '尚未登入' }, { status: 401 });
    }

    const [memberRes, settingsRes, statusRes, finalizedRes] = await Promise.all([
      supabase
        .from('league_members')
        .select('role')
        .eq('league_id', leagueId)
        .eq('manager_id', userId)
        .maybeSingle(),
      supabase
        .from('league_settings')
        .select('*')
        .eq('league_id', leagueId)
        .single(),
      supabase
        .from('league_statuses')
        .select('status')
        .eq('league_id', leagueId)
        .maybeSingle(),
      // 有這一列就代表「已鎖定隊伍」（設定頁的鎖定開關要靠它顯示正確狀態）
      supabase
        .from('league_finalized_status')
        .select('league_id')
        .eq('league_id', leagueId)
        .maybeSingle(),
    ]);

    if (memberRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(memberRes.error) }, { status: 500 });
    }

    if (!memberRes.data) {
      return NextResponse.json({ success: false, error: '你不是這個聯盟的成員' }, { status: 403 });
    }

    const currentUserRole = memberRes.data.role;
    const isAuthorized = currentUserRole === 'Commissioner' || currentUserRole === 'Co-Commissioner';

    if (!isAuthorized) {
      return NextResponse.json({
        success: false,
        currentUserRole,
        isAuthorized: false,
        error: '沒有權限：只有管理員或共同管理員可以編輯聯盟設定',
      }, { status: 403 });
    }

    if (settingsRes.error || !settingsRes.data) {
      return NextResponse.json({ success: false, error: friendlyError(settingsRes.error, '讀取聯盟設定失敗') }, { status: 404 });
    }

    settingsRes.data.is_finalized = !finalizedRes.error && finalizedRes.data != null;

    // 舊資料的 NA 格鍵叫 'Minor'，統一成 'NA' 再往外傳
    if (settingsRes.data.roster_positions) {
      settingsRes.data.roster_positions = normalizeRosterPositions(settingsRes.data.roster_positions);
    }

    const [scheduleRes, draftPicksRes] = await Promise.all([
      // 賽程預覽用的週次：舊的 schedule_date（2026、模擬）＋ schedule_week 的對戰週（2027 起）
      loadPreviewWeeks(supabase).then((data) => ({ data, error: null })).catch((error) => ({ data: null, error })),
      supabase
        .from('draft_picks')
        .select('pick_number, manager_id, player_id, round_number')
        .eq('league_id', leagueId)
        .order('round_number', { ascending: true })
        .order('pick_number', { ascending: true }),
    ]);

    if (scheduleRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(scheduleRes.error) }, { status: 500 });
    }

    if (draftPicksRes.error) {
      return NextResponse.json({ success: false, error: friendlyError(draftPicksRes.error) }, { status: 500 });
    }

    let categoryWeights = { batter: {}, pitcher: {} };
    if (settingsRes.data.scoring_type === 'Head-to-Head Fantasy Points') {
      const weightsRes = await supabase
        .from('league_stat_category_weights')
        .select('category_type, category_name, weight')
        .eq('league_id', leagueId)
        .order('category_type', { ascending: true })
        .order('category_name', { ascending: true });

      if (weightsRes.error) {
        return NextResponse.json({ success: false, error: friendlyError(weightsRes.error) }, { status: 500 });
      }

      categoryWeights = toCategoryWeights(weightsRes.data || []);
    }

    const draftPicks = draftPicksRes.data || [];
    const hasDraftOrder = draftPicks.some((pick) => pick.player_id != null);

    const draftOrder = [];
    if (draftPicks.length > 0) {
      const managerIds = [...new Set(draftPicks.map((pick) => pick.manager_id).filter(Boolean))];
      const membersRes = managerIds.length > 0
        ? await supabase
          .from('league_members')
          .select('manager_id, nickname')
          .eq('league_id', leagueId)
          .in('manager_id', managerIds)
        : { data: [], error: null };

      if (membersRes.error) {
        return NextResponse.json({ success: false, error: friendlyError(membersRes.error) }, { status: 500 });
      }

      const nicknameMap = {};
      (membersRes.data || []).forEach((member) => {
        nicknameMap[member.manager_id] = member.nickname;
      });

      const seenManagers = new Set();
      draftPicks.forEach((pick) => {
        if (!pick.manager_id || seenManagers.has(pick.manager_id)) return;
        seenManagers.add(pick.manager_id);
        draftOrder.push({
          manager_id: pick.manager_id,
          nickname: nicknameMap[pick.manager_id] || '未知玩家',
        });
      });
    }

    return NextResponse.json({
      success: true,
      apiIntegrationBeta: true,
      isAuthorized: true,
      currentUserRole,
      status: statusRes.data?.status || '',
      settings: settingsRes.data,
      categoryWeights,
      scheduleData: scheduleRes.data || [],
      hasDraftOrder,
      draftOrder,
    });
  } catch (error) {
    return NextResponse.json({ success: false, error: friendlyError(error, '伺服器發生錯誤') }, { status: 500 });
  }
}
