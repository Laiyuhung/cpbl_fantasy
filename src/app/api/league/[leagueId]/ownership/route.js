import { requireSelf } from '@/lib/auth';
import { NextResponse } from 'next/server';
import supabase from '@/lib/supabaseServer';
import { addTaiwanDays, getTaiwanDateString } from '@/lib/taiwanDate';
import { syncRosterForward } from '@/lib/rosterSync';
import { getNaLimit } from '@/lib/rosterSlots';
import { getTeamHistory, teamOn } from '@/lib/playerTeams';

// POST - 新增球員到隊伍（寫入 league_player_ownership）
export async function POST(req, { params }) {
  try {
    const { leagueId } = await params;
    const body = await req.json();
    const { player_id, manager_id, position } = body;
    const { errorResponse: authError } = await requireSelf(manager_id);
    if (authError) return authError;

    // 驗證必要參數
    if (!leagueId || !player_id || !manager_id) {
      return NextResponse.json(
        { success: false, error: 'League ID, Player ID, and Manager ID are required' },
        { status: 400 }
      );
    }

    // 1. Fetch Settings
    const { data: settings } = await supabase
      .from('league_settings')
      .select('roster_positions, foreigner_on_team_limit, foreigner_active_limit, max_acquisitions_per_week, allow_injured_to_injury_slot')
      .eq('league_id', leagueId)
      .single();

    const allowInjuredToInjurySlot = (settings?.allow_injured_to_injury_slot || '').toLowerCase() === 'yes';

    const limitSetting = settings?.max_acquisitions_per_week;
    let maxAcquisitions = Infinity;
    if (limitSetting) {
      const parsed = parseInt(limitSetting);
      if (!isNaN(parsed)) {
        maxAcquisitions = parsed;
      }
    }

    // --- MAX ACQUISITIONS CHECK ---
    if (maxAcquisitions !== Infinity) {
      // Determine Current Week via league_schedule
      const now = new Date();
      const todayTw = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });

      // Check Pre-season first (Before Week 1)
      const { data: week1 } = await supabase
        .from('league_schedule')
        .select('week_start')
        .eq('league_id', leagueId)
        .eq('week_number', 1)
        .single();

      // If we have a schedule and today is before Week 1 start, it's Pre-season -> Unlimited
      const isPreSeason = week1 && todayTw < week1.week_start;

      if (!isPreSeason) {
        // Not Pre-season, check limit
        const { data: weekData } = await supabase
          .from('league_schedule')
          .select('*')
          .eq('league_id', leagueId)
          .lte('week_start', todayTw)
          .gte('week_end', todayTw)
          .single();

        if (weekData) {
          const startTw = new Date(`${weekData.week_start}T00:00:00+08:00`);
          const endTw = new Date(`${weekData.week_end}T23:59:59.999+08:00`);

          // Check for multi-week period (e.g. All Star or Playoffs)
          // We count how many 'schedule_date' rows fall within this matchup period.
          const { count: scheduleWeeksCount, error: weekCountError } = await supabase
            .from('schedule_date')
            .select('*', { count: 'exact', head: true })
            .gte('week_start', weekData.week_start)
            .lte('week_start', weekData.week_end); // Count weeks starting in this period

          if (weekCountError) {
            console.error('[Ownership API] Error counting schedule weeks:', weekCountError);
          }

          // Default to 1 if count is 0 or undefined
          const multiplier = (scheduleWeeksCount && scheduleWeeksCount > 0) ? scheduleWeeksCount : 1;
          const currentAllotedLimit = maxAcquisitions * multiplier;

          const { count, error: countError } = await supabase
            .from('transactions_2026')
            .select('*', { count: 'exact', head: true })
            .eq('league_id', leagueId)
            .eq('manager_id', manager_id)
            .in('transaction_type', ['ADD', 'WAIVER ADD'])
            .gte('transaction_time', startTw.toISOString())
            .lte('transaction_time', endTw.toISOString());

          if (!countError && count >= currentAllotedLimit) {
            return NextResponse.json({
              success: false,
              error: `Weekly acquisition limit reached (${count}/${currentAllotedLimit})`
            }, { status: 400 });
          }
        }
      }
    }
    // ------------------------------

    // 【新版人數上限檢查】 (與 add-drop 保持一致邏輯)
    // 取得當天的陣容快照
    const tzNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei' }));
    const checkDateStr = tzNow.toISOString().split('T')[0];

    let targetRosterSnapshot = [];
    const { data: currentRosterData } = await supabase
      .from('league_roster_positions')
      .select('position, player_id, player:player_list(identity)')
      .eq('league_id', leagueId)
      .eq('manager_id', manager_id)
      .eq('game_date', checkDateStr);
    
    targetRosterSnapshot = currentRosterData || [];

    if (targetRosterSnapshot.length === 0) {
      const { data: futureDates } = await supabase
        .from('league_roster_positions')
        .select('game_date')
        .eq('league_id', leagueId)
        .eq('manager_id', manager_id)
        .gte('game_date', checkDateStr)
        .order('game_date', { ascending: true })
        .limit(1);

      if (futureDates && futureDates.length > 0) {
        const { data: nextRosterData } = await supabase
          .from('league_roster_positions')
          .select('position, player_id, player:player_list(identity)')
          .eq('league_id', leagueId)
          .eq('manager_id', manager_id)
          .eq('game_date', futureDates[0].game_date);
        targetRosterSnapshot = nextRosterData || [];
      }
    }

    // 取得要新增的球員身分
    const { data: targetPlayerInfo } = await supabase
      .from('player_list')
      .select('identity')
      .eq('player_id', player_id)
      .single();

    const { data: targetPlayerStatus } = await supabase
      .from('real_life_player_status')
      .select('status')
      .eq('player_id', player_id)
      .single();

    const isNaEligible = (targetPlayerStatus?.status || 'Active').toUpperCase() !== 'MAJOR';

    // 假設加入這名球員，優先使用前端指定的目標 slot；未指定時才預設 BN
    const requestedPosition = (position || 'BN').toUpperCase();
    const projectedPosition = (requestedPosition === 'NA' && allowInjuredToInjurySlot && isNaEligible) ? 'NA' : 'BN';
    const projectedRoster = [
      ...targetRosterSnapshot,
      { player_id: player_id, position: projectedPosition, player: { identity: targetPlayerInfo?.identity } }
    ];

    const isInactiveOrNA = (pos) => ['NA', 'MINOR', 'IL', 'DL'].includes((pos || '').toUpperCase());

    // A. Total Limit
    const rosterConfig = settings?.roster_positions || {};
    let totalLimit = Object.values(rosterConfig).reduce((sum, count) => sum + parseInt(count || 0), 0);
    if (projectedRoster.length > totalLimit) {
      return NextResponse.json({ success: false, error: `Total Roster Size Exceeded (${projectedRoster.length}/${totalLimit}). Please drop a player first.` }, { status: 400 });
    }

    // B. Active Roster Limit
    const activeLimit = Object.entries(rosterConfig)
      .filter(([key]) => !isInactiveOrNA(key))
      .reduce((sum, [_, count]) => sum + parseInt(count || 0), 0);
    
    const activeCount = projectedRoster.filter(p => !isInactiveOrNA(p.position)).length;
    if (activeCount > activeLimit) {
      return NextResponse.json({ success: false, error: `Active Roster Limit Exceeded (${activeCount}/${activeLimit}). Please drop an active player first.` }, { status: 400 });
    }

    // C. Foreigner Limits check
    const foreignerOnTeamLimit = parseInt(settings?.foreigner_on_team_limit) || 999;
    const foreignerActiveLimit = parseInt(settings?.foreigner_active_limit) || 999;
    const foreigners = projectedRoster.filter(p => (p.player?.identity || '').toLowerCase() === 'foreigner');
    const foreignerCount = foreigners.length;

    if (settings?.foreigner_on_team_limit && settings.foreigner_on_team_limit !== 'No limit') {
      if (foreignerCount > foreignerOnTeamLimit) {
        return NextResponse.json({ success: false, error: `Foreigner On-Team limit exceeded (${foreignerCount}/${foreignerOnTeamLimit}).` }, { status: 400 });
      }
    }

    if (settings?.foreigner_active_limit && settings.foreigner_active_limit !== 'No limit') {
      const activeForeignerCount = foreigners.filter(p => !isInactiveOrNA(p.position)).length;
      if (activeForeignerCount > foreignerActiveLimit) {
        return NextResponse.json({ success: false, error: `Foreigner Active limit exceeded (${activeForeignerCount}/${foreignerActiveLimit}).` }, { status: 400 });
      }
    }
    // -----------------------------------------------------------------

    // 【執行前再次檢查】檢查該球員是否已在此聯盟中，避免多人同時操作衝突
    const { data: existing, error: checkError } = await supabase
      .from('league_player_ownership')
      .select('id, status, manager_id')
      .eq('league_id', leagueId)
      .eq('player_id', player_id)
      .maybeSingle();  // 使用 maybeSingle 而非 single，避免 no rows 錯誤

    if (checkError) {
      console.error('Check ownership error:', checkError);
      return NextResponse.json(
        { success: false, error: 'Failed to verify player status', details: checkError.message },
        { status: 500 }
      );
    }

    if (existing?.manager_id) {
      // 球員已被佔用，返回具體錯誤
      if (existing.manager_id === manager_id) {
        return NextResponse.json(
          { success: false, error: 'You already own this player' },
          { status: 409 }
        );
      } else {
        return NextResponse.json(
          { success: false, error: 'This player has been taken by another team' },
          { status: 409 }
        );
      }
    }

    // 在真正寫入前再確認一次，避免前面檢查後被其他請求先撿走
    const { data: latestOwnership, error: latestCheckError } = await supabase
      .from('league_player_ownership')
      .select('id, manager_id')
      .eq('league_id', leagueId)
      .eq('player_id', player_id)
      .maybeSingle();

    if (latestCheckError) {
      console.error('Latest ownership check error:', latestCheckError);
      return NextResponse.json(
        { success: false, error: 'Failed to verify player status', details: latestCheckError.message },
        { status: 500 }
      );
    }

    if (latestOwnership?.manager_id) {
      return NextResponse.json(
        { success: false, error: 'This player has been taken by another team' },
        { status: 409 }
      );
    }

    if (latestOwnership && !latestOwnership.manager_id) {
      const { error: cleanupError } = await supabase
        .from('league_player_ownership')
        .delete()
        .eq('id', latestOwnership.id);

      if (cleanupError) {
        console.error('Cleanup waiver ownership error:', cleanupError);
        return NextResponse.json(
          { success: false, error: 'Failed to verify player status', details: cleanupError.message },
          { status: 500 }
        );
      }
    }

    // 直接使用 UTC 時間
    const now = new Date();

    // 插入新記錄（使用 upsert 確保原子性，但設定 onConflict 讓重複時返回錯誤）
    const { data: newOwnership, error: insertError } = await supabase
      .from('league_player_ownership')
      .insert({
        league_id: leagueId,
        player_id: player_id,
        manager_id: manager_id,
        status: 'On Team',
        acquired_at: now.toISOString(),
        off_waiver: null
      })
      .select()
      .single();

    if (insertError) {
      console.error('Insert ownership error:', insertError);
      // 如果是唯一性約束違反（race condition），返回友善錯誤
      if (insertError.code === '23505') {
        return NextResponse.json(
          { success: false, error: 'This player was just taken by another team' },
          { status: 409 }
        );
      }
      return NextResponse.json(
        { success: false, error: 'Failed to add player', details: insertError.message },
        { status: 500 }
      );
    }

    // 記錄 ADD 交易到 transactions_2026
    const { error: transError } = await supabase
      .from('transactions_2026')
      .insert({
        league_id: leagueId,
        player_id: player_id,
        manager_id: manager_id,
        transaction_type: 'ADD',
        transaction_time: now.toISOString()
      });

    if (transError) {
      console.error('Failed to log transaction:', transError);
      // 不阻擋主流程，僅記錄錯誤
    }

    // --- 自動生成 league_roster_positions ---
    try {
      // 1. 取得聯盟賽程的開始與結束週資訊
      const { data: scheduleInfo, error: scheduleError } = await supabase
        .from('league_schedule')
        .select('week_number, week_start, week_end')
        .eq('league_id', leagueId)
        .order('week_number', { ascending: true }); // 用於取第一週

      if (!scheduleError && scheduleInfo && scheduleInfo.length > 0) {
        // 第一週開始日 (Season Start)
        const firstWeek = scheduleInfo[0];
        const lastWeek = scheduleInfo[scheduleInfo.length - 1]; // 最後一週

        let seasonStart = new Date(firstWeek.week_start);
        let seasonEnd = new Date(lastWeek.week_end);

        // 4. 決定生成區間
        const nowTaiwan = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei' }));
        nowTaiwan.setHours(0, 0, 0, 0);

        let startDate = nowTaiwan < seasonStart ? seasonStart : nowTaiwan;

        // 5. 決定目標守備位置
        let targetPos = 'BN'; // Default

        // Check if frontend provided a position (e.g. 'NA')
        // Only accept Valid positions if needed, or trust frontend?
        if (requestedPosition === 'NA' && allowInjuredToInjurySlot && isNaEligible) {
          targetPos = 'NA';
          console.log(`[AddPlayer] Using requested position: ${targetPos}`);
        } else if (requestedPosition === 'BN') {
          targetPos = 'BN';
          console.log(`[AddPlayer] Using requested position: ${targetPos}`);
        } else {
          // Auto-calculate logic (Fallback)

          // 取得相關設定
          const { data: leagueSettings, error: settingsError } = await supabase
            .from('league_settings')
            .select('allow_injured_to_injury_slot, roster_positions')
            .eq('league_id', leagueId)
            .single();

          // 6. 檢查是否可以放入 Minor
          // 需滿足:
          // 1. 聯盟設定允許 allow_injured_to_injury_slot == 'Yes'
          // 2. 聯盟有設定 Minor 格子 (limit > 0)
          // 3. 球員真實狀態符合 'NA', 'DR', 'NR' (User request: "NR DR NA badge")
          // 4. 當天 Minor 格子未滿

          console.log(`[AddPlayer] Checking Minor slot eligibility for player ${player_id}...`);
          // console.log(`[AddPlayer] Setting - Allow Injured to Injury Slot: ${leagueSettings?.allow_injured_to_injury_slot}`);
          // console.log(`[AddPlayer] Setting - Minor Slot Limit: ${leagueSettings?.roster_positions?.['Minor']}`);

          if (!settingsError && leagueSettings) {
            const allowDirectToMinor = leagueSettings.allow_injured_to_injury_slot === 'Yes';
            const minorLimit = getNaLimit(leagueSettings.roster_positions);

            if (allowDirectToMinor && minorLimit > 0) {
              // Fetch player's real life status
              const { data: playerStatusData, error: statusError } = await supabase
                .from('real_life_player_status')
                .select('status')
                .eq('player_id', player_id)
                .single();

              const playerStatus = playerStatusData?.status || 'Active';
              // console.log(`[AddPlayer] Player Real Life Status: ${playerStatus}`);

              // User request: Only 'MAJOR' is NOT applicable for NA SLOT
              const isEligibleStatus = playerStatus.toUpperCase() !== 'MAJOR';
              // console.log(`[AddPlayer] Is eligible status for Minor (Not MAJOR)? ${isEligibleStatus}`);

              if (isEligibleStatus) {
                // 查詢 startDate 當天，該經理在 Minor 位置的球員數量
                const checkDateStr = nowTaiwan.toISOString().split('T')[0];
                // console.log(`[AddPlayer] Checking Minor usage for date: ${checkDateStr}`);

                const { count, error: countError } = await supabase
                  .from('league_roster_positions')
                  .select('*', { count: 'exact', head: true })
                  .eq('league_id', leagueId)
                  .eq('manager_id', manager_id)
                  .eq('game_date', checkDateStr)
                  .eq('position', 'NA');

                if (!countError) {
                  // console.log(`[AddPlayer] Current Minor (NA) usage: ${count} / ${minorLimit}`);
                  if (count < minorLimit) {
                    targetPos = 'NA';
                    console.log(`[AddPlayer] >>> DECISION: Assign to NA slot.`);
                  } else {
                    console.log(`[AddPlayer] >>> DECISION: Minor slot full. Assign to BN.`);
                  }
                } else {
                  console.error('Failed to count minor usage:', countError);
                }
              } else {
                console.log(`[AddPlayer] >>> DECISION: Status not eligible for Minor. Assign to BN.`);
              }
            } else {
              if (!allowDirectToMinor) console.log(`[AddPlayer] >>> DECISION: Settings do not allow direct to Minor.`);
              else if (minorLimit <= 0) console.log(`[AddPlayer] >>> DECISION: League has no Minor slots.`);
            }
          }
        }

        console.log(`[AddPlayer] Final Target Position: ${targetPos}`);


        // 生成每一天的資料：從今天（季前則從開季日）到本季最後一天，含頭尾
        const seasonStartStr = String(firstWeek.week_start).slice(0, 10);
        const seasonEndStr = String(lastWeek.week_end).slice(0, 10);
        const todayStr = getTaiwanDateString();
        const startDateStr = todayStr < seasonStartStr ? seasonStartStr : todayStr;

        const rosterRows = [];
        for (let dateStr = startDateStr; dateStr <= seasonEndStr; dateStr = addTaiwanDays(dateStr, 1)) {
          rosterRows.push({
            league_id: leagueId,
            manager_id: manager_id,
            player_id: player_id,
            game_date: dateStr,
            position: targetPos // 使用動態決定的位置 (BN 或 Minor)
          });
        }

        if (rosterRows.length > 0) {
          const { error: rosterError } = await supabase
            .from('league_roster_positions')
            .upsert(rosterRows, { onConflict: 'league_id, player_id, game_date' }); // 避免重複報錯

          if (rosterError) {
            console.error('Failed to generate roster positions:', rosterError);
          } else {
            // 新增球員等於動了起始日的陣容，之後每一天都要照起始日
            // （否則未來排過不同陣容的日子可能超出守位上限）
            await syncRosterForward(supabase, { leagueId, managerId: manager_id, fromDate: startDateStr });
          }
        }
      }
    } catch (rosterGenError) {
      console.error('Error in roster generation logic:', rosterGenError);
    }

    return NextResponse.json({
      success: true,
      message: 'Player added successfully',
      ownership: newOwnership
    });
  } catch (err) {
    console.error('Server error:', err);
    return NextResponse.json(
      { success: false, error: 'Server error', details: err.message },
      { status: 500 }
    );
  }
}

// GET - 獲取聯盟球員擁有權狀態
export async function GET(req, { params }) {
  try {
    const { leagueId } = await params;

    if (!leagueId) {
      return NextResponse.json(
        { success: false, error: 'League ID is required' },
        { status: 400 }
      );
    }

    // 獲取該聯盟所有球員的擁有權狀態
    const { data: ownerships, error } = await supabase
      .from('league_player_ownership')
      .select('*')
      .eq('league_id', leagueId);

    if (error) {
      console.error('Supabase error:', error);
      return NextResponse.json(
        { success: false, error: 'Failed to fetch ownership data', details: error.message },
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
      { success: false, error: 'Server error', details: err.message },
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
    const { errorResponse: authError } = await requireSelf(manager_id);
    if (authError) return authError;

    // 驗證必要參數
    if (!leagueId || !player_id || !manager_id) {
      return NextResponse.json(
        { success: false, error: 'League ID, Player ID, and Manager ID are required' },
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
        { success: false, error: 'Failed to verify player ownership', details: checkError.message },
        { status: 500 }
      );
    }

    if (!ownership) {
      return NextResponse.json(
        { success: false, error: 'Player not found in this league' },
        { status: 404 }
      );
    }

    if (ownership.manager_id !== manager_id) {
      return NextResponse.json(
        { success: false, error: 'You do not own this player' },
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
        const { data: teamGame } = await supabase
          .from('cpbl_schedule_2026')
          .select('time, is_postponed')
          .eq('date', checkDateStr)
          .eq('major_game', true)
          .or(`home.eq.${dropTeamToday},away.eq.${dropTeamToday}`)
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
              error: `Cannot drop ${dropPlayerInfo.name} - Game has started and player is in active lineup (${rosterPos.position}).`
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
        { success: false, error: 'Failed to fetch league settings', details: settingsError?.message },
        { status: 500 }
      );
    }

    // 解析 waiver_players_unfreeze_time，可能是 "2 day(s)" 或數字
    let waiverDays = 2; // 預設 2 天
    const rawValue = leagueSettings.waiver_players_unfreeze_time;
    if (rawValue) {
      if (typeof rawValue === 'number') {
        waiverDays = rawValue;
      } else if (typeof rawValue === 'string') {
        const match = rawValue.match(/(\d+)/);
        waiverDays = match ? parseInt(match[1], 10) : 2;
      }
    }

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
    console.log('=== Checking same day add & drop ===');
    console.log('acquired_at (raw):', ownership.acquired_at);
    console.log('acquired_at (UTC Date):', acquiredUTC);
    console.log('acquired_at (Taiwan Date):', acquiredStr);
    console.log('todayStr:', todayStr);
    console.log('Is same day?:', acquiredStr === todayStr);

    if (acquiredStr === todayStr) {
      console.log('→ Same day detected, deleting record...');
      // 同日 add & drop -> 直接刪除記錄（回到 FA）
      const { error: deleteError } = await supabase
        .from('league_player_ownership')
        .delete()
        .eq('id', ownership.id);

      if (deleteError) {
        console.error('Delete ownership error:', deleteError);
        return NextResponse.json(
          { success: false, error: 'Failed to drop player', details: deleteError.message },
          { status: 500 }
        );
      }

      // 記錄 DROP 交易到 transactions_2026
      const { error: transError } = await supabase
        .from('transactions_2026')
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
        message: 'Player dropped (same day add & drop)',
        action: 'deleted'
      });
    } else if (waiverDays === 0) {
      console.log('→ Waiver Time is 0, performing Instant Drop (Delete)...');
      // Waiver Time = 0 -> Instant Drop (Delete record, return to FA)
      const { error: deleteError } = await supabase
        .from('league_player_ownership')
        .delete()
        .eq('id', ownership.id);

      if (deleteError) {
        console.error('Delete ownership error (Instant Drop):', deleteError);
        return NextResponse.json(
          { success: false, error: 'Failed to drop player', details: deleteError.message },
          { status: 500 }
        );
      }

      // Record DROP transaction
      const { error: transError } = await supabase
        .from('transactions_2026')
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
        message: 'Player dropped (Instant Drop)',
        action: 'deleted'
      });
    } else {
      console.log('→ Different day detected, setting to Waiver...');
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
          { success: false, error: 'Failed to drop player', details: updateError.message },
          { status: 500 }
        );
      }

      // 記錄 DROP 交易到 transactions_2026
      const { error: transError } = await supabase
        .from('transactions_2026')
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
        message: 'Player moved to waiver',
        action: 'waiver',
        off_waiver: offWaiverDate
      });
    }
  } catch (err) {
    console.error('Server error:', err);
    return NextResponse.json(
      { success: false, error: 'Server error', details: err.message },
      { status: 500 }
    );
  }
}
