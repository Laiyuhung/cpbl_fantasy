import { requireSelfInLeague, requireLeagueReadable } from '@/lib/server/auth';
import { checkEliminatedStatus } from '@/lib/server/checkEliminated';
import { testDataFilters } from '@/lib/server/testData';
import { NextResponse } from 'next/server';
import supabase from '@/lib/server/supabaseAdmin';
import { addTaiwanDays, getTaiwanDateString } from '@/lib/shared/taiwanDate';
import { syncRosterForward } from '@/lib/server/rosterSync';
import { getTeamHistory, teamOn } from '@/lib/server/playerTeams';
import { parseWaiverDays } from '@/lib/shared/waiver'
import { withTiming } from '@/lib/server/handler'
import { processAddDrop } from '@/lib/server/rosterTransactions'

// POST - 新增球員到隊伍（只加不丟）。驗證與寫入與 add-drop 共用同一份（rosterTransactions.js，#97）：
// 淘汰隊伍、每週上限、名單／外籍上限、NA 格位、競爭情況都在那裡，寫入是資料庫的單一交易。
export async function POST(req, { params }) {
  try {
    const { leagueId } = await params;
    const body = await req.json();
    const { player_id, manager_id, position } = body;
    const { errorResponse: authError } = await requireSelfInLeague(manager_id, leagueId);
    if (authError) return authError;

    if (!leagueId || !player_id || !manager_id) {
      return NextResponse.json(
        { success: false, error: '缺少聯盟編號、球員編號或玩家編號' },
        { status: 400 }
      );
    }

    // 沒指定格位時預設 BN（與舊版相同；add-drop 沒指定時會自動判斷能不能放 NA）
    return await processAddDrop({
      leagueId,
      managerId: manager_id,
      addPlayerId: player_id,
      dropPlayerId: null,
      requestedSlot: position || 'BN',
    });
  } catch (err) {
    console.error('Server error:', err);
    return NextResponse.json(
      { success: false, error: '伺服器發生錯誤' },
      { status: 500 }
    );
  }
}

// GET - 獲取聯盟球員擁有權狀態
async function handleGet(req, { params }) {
  try {
    const { leagueId } = await params;

    if (!leagueId) {
      return NextResponse.json(
        { success: false, error: '缺少聯盟編號' },
        { status: 400 }
      );
    }

    // 只有成員、網站管理員、公開聯盟的訪客能看（#69）
    const { errorResponse: readError } = await requireLeagueReadable(leagueId);
    if (readError) return readError;

    // 獲取該聯盟所有球員的擁有權狀態
    const { data: ownerships, error } = await supabase
      .from('league_player_ownership')
      .select('*')
      .eq('league_id', leagueId);

    if (error) {
      console.error('Supabase error:', error);
      return NextResponse.json(
        { success: false, error: '讀取持有資料失敗' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      ownerships: ownerships || [],
    });
  } catch (err) {
    console.error('Server error:', err);
    return NextResponse.json(
      { success: false, error: '伺服器發生錯誤' },
      { status: 500 }
    );
  }
}

// DELETE - DROP 球員（設為 Waiver 或直接刪除）
export async function DELETE(req, { params }) {
  try {
    const { leagueId } = await params;
    const body = await req.json();
    const { player_id, manager_id } = body;
    const { errorResponse: authError } = await requireSelfInLeague(manager_id, leagueId);
    if (authError) return authError;

    // 被淘汰的隊伍不能再加人丟人（與 add-drop 相同）
    const { isEliminated, reason: eliminatedReason } = await checkEliminatedStatus(leagueId, manager_id);
    if (isEliminated) {
      return NextResponse.json({ success: false, error: eliminatedReason || '這支隊伍已被淘汰' }, { status: 403 });
    }

    // 驗證必要參數
    if (!leagueId || !player_id || !manager_id) {
      return NextResponse.json(
        { success: false, error: '缺少聯盟編號、球員編號或玩家編號' },
        { status: 400 }
      );
    }

    // 檢查該球員是否由此 manager 擁有
    const { data: ownership, error: checkError } = await supabase
      .from('league_player_ownership')
      .select('id, status, manager_id, acquired_at')
      .eq('league_id', leagueId)
      .eq('player_id', player_id)
      .maybeSingle();

    if (checkError) {
      console.error('Check ownership error:', checkError);
      return NextResponse.json(
        { success: false, error: '確認球員持有狀態失敗' },
        { status: 500 }
      );
    }

    if (!ownership) {
      return NextResponse.json(
        { success: false, error: '這個聯盟裡沒有這位球員' },
        { status: 404 }
      );
    }

    if (ownership.manager_id !== manager_id) {
      return NextResponse.json(
        { success: false, error: '這位球員不是你的' },
        { status: 403 }
      );
    }

    // --- DROP RESTRICTION CHECK ---
    const checkNow = new Date();
    // Get Taiwan time for proper comparison
    const taiwanTime = new Date(checkNow.toLocaleString("en-US", { timeZone: "Asia/Taipei" }));
    const checkDateStr = taiwanTime.toISOString().split('T')[0]; // YYYY-MM-DD format

    const { data: dropPlayerInfo } = await supabase
      .from('player_list')
      .select('team, name')
      .eq('player_id', player_id)
      .single();

    if (dropPlayerInfo) {
      const { data: rosterPos } = await supabase
        .from('league_roster_positions')
        .select('position')
        .eq('league_id', leagueId)
        .eq('manager_id', manager_id)
        .eq('player_id', player_id)
        .eq('game_date', checkDateStr)
        .maybeSingle();

      if (rosterPos && !['BN', 'NA'].includes(rosterPos.position)) {
        // 球員「今天」所屬的球隊（轉隊有預約生效日時，生效日前後各用各的）
        const dropTeamToday = teamOn(await getTeamHistory(), player_id, checkDateStr, dropPlayerInfo.team);
        const { data: teamGame } = await (await testDataFilters(leagueId, { anonymous: new URL(req.url).searchParams.get('hide_test') === '1' })).sched(supabase
          .from('cpbl_schedule')
          .select('time, is_postponed')
          .eq('date', checkDateStr)
          .eq('major_game', true)
          .or(`home.eq.${dropTeamToday},away.eq.${dropTeamToday}`))
          .single();

        if (teamGame && teamGame.time && !teamGame.is_postponed) {
          // teamGame.time is stored as timestamptz (e.g., '2026-03-09 10:35:00+00')
          // Compare directly using UTC
          const gameTimeUTC = new Date(teamGame.time);
          const nowUTC = new Date();

          const isGameStarted = nowUTC >= gameTimeUTC;
          if (isGameStarted) {
            return NextResponse.json({
              success: false,
              error: `無法釋出 ${dropPlayerInfo.name}：比賽已開打，且他在先發陣容中（${rosterPos.position}）`
            }, { status: 400 });
          }
        }
      }
    }
    // -----------------------------

    // 取得聯盟設定中的 waiver_players_unfreeze_time
    const { data: leagueSettings, error: settingsError } = await supabase
      .from('league_settings')
      .select('waiver_players_unfreeze_time')
      .eq('league_id', leagueId)
      .single();

    if (settingsError || !leagueSettings) {
      console.error('Failed to fetch league settings:', settingsError);
      return NextResponse.json(
        { success: false, error: '讀取聯盟設定失敗' },
        { status: 500 }
      );
    }

    // 解析 waiver_players_unfreeze_time，可能是 "2 day(s)" 或數字
    const waiverDays = parseWaiverDays(leagueSettings.waiver_players_unfreeze_time);

    // 取得台灣當前時間
    const now = new Date();
    const todayStr = getTaiwanDateString(now);

    // --- 清除未來及今日的 league_roster_positions ---
    // 無論是 Same day drop 還是 Waiver drop，今天起該球員都不應再出現在 roster 中
    const { error: rosterDeleteError } = await supabase
      .from('league_roster_positions')
      .delete()
      .eq('league_id', leagueId)
      .eq('manager_id', manager_id)
      .eq('player_id', player_id)
      .gte('game_date', todayStr);

    if (rosterDeleteError) {
      console.error('Failed to cleanup roster positions:', rosterDeleteError);
      // 不阻擋 Drop 流程，僅記錄錯誤
    } else {
      // 釋出球員等於動了今天的陣容，之後每一天都要照今天
      try {
        await syncRosterForward(supabase, { leagueId, managerId: manager_id, fromDate: todayStr });
      } catch (syncError) {
        console.error('Failed to sync roster after drop:', syncError);
      }
    }

    // 將 acquired_at (UTC) 轉換為台灣日期字串
    const acquiredUTC = new Date(ownership.acquired_at);
    const acquiredStr = getTaiwanDateString(acquiredUTC);

    // 判斷是否為同日 add & drop

    if (acquiredStr === todayStr) {
      // 同日 add & drop -> 直接刪除記錄（回到 FA）
      const { error: deleteError } = await supabase
        .from('league_player_ownership')
        .delete()
        .eq('id', ownership.id);

      if (deleteError) {
        console.error('Delete ownership error:', deleteError);
        return NextResponse.json(
          { success: false, error: '釋出球員失敗' },
          { status: 500 }
        );
      }

      // 記錄 DROP 交易到 transactions
      const { error: transError } = await supabase
        .from('transactions')
        .insert({
          league_id: leagueId,
          player_id: player_id,
          manager_id: manager_id,
          transaction_type: 'DROP',
          transaction_time: now.toISOString()
        });

      if (transError) {
        console.error('Failed to log transaction:', transError);
      }

      return NextResponse.json({
        success: true,
        message: '球員已釋出（同日加入又釋出）',
        action: 'deleted'
      });
    } else if (waiverDays === 0) {
      // Waiver Time = 0 -> Instant Drop (Delete record, return to FA)
      const { error: deleteError } = await supabase
        .from('league_player_ownership')
        .delete()
        .eq('id', ownership.id);

      if (deleteError) {
        console.error('Delete ownership error (Instant Drop):', deleteError);
        return NextResponse.json(
          { success: false, error: '釋出球員失敗' },
          { status: 500 }
        );
      }

      // Record DROP transaction
      const { error: transError } = await supabase
        .from('transactions')
        .insert({
          league_id: leagueId,
          player_id: player_id,
          manager_id: manager_id,
          transaction_type: 'DROP',
          transaction_time: now.toISOString()
        });

      if (transError) {
        console.error('Failed to log transaction:', transError);
      }

      return NextResponse.json({
        success: true,
        message: '球員已釋出（立即釋出）',
        action: 'deleted'
      });
    } else {
      // 非同日 -> 設為 Waiver，off_waiver = 台灣今天 + waiver_players_unfreeze_time + 1 天
      // 使用台灣時間計算 waiver 解凍日期
      const addDays = waiverDays > 0 ? waiverDays + 1 : 0;
      const offWaiverDate = addTaiwanDays(now, addDays);

      const { error: updateError } = await supabase
        .from('league_player_ownership')
        .update({
          status: 'Waiver',
          acquired_at: now.toISOString(),
          manager_id: null, // DETACH
          off_waiver: offWaiverDate
        })
        .eq('id', ownership.id);

      if (updateError) {
        console.error('Update ownership error:', updateError);
        return NextResponse.json(
          { success: false, error: '釋出球員失敗' },
          { status: 500 }
        );
      }

      // 記錄 DROP 交易到 transactions
      const { error: transError } = await supabase
        .from('transactions')
        .insert({
          league_id: leagueId,
          player_id: player_id,
          manager_id: manager_id,
          transaction_type: 'DROP',
          transaction_time: now.toISOString()
        });

      if (transError) {
        console.error('Failed to log transaction:', transError);
      }

      return NextResponse.json({
        success: true,
        message: '球員已移到 Waiver',
        action: 'waiver',
        off_waiver: offWaiverDate
      });
    }
  } catch (err) {
    console.error('Server error:', err);
    return NextResponse.json(
      { success: false, error: '伺服器發生錯誤' },
      { status: 500 }
    );
  }
}

export const GET = withTiming(handleGet)
