import { requireSelf } from '@/lib/auth';
import { NextResponse } from 'next/server';
import supabase from '@/lib/supabaseServer';
import { getTaiwanDateString } from '@/lib/taiwanDate';
import { syncRosterForward } from '@/lib/rosterSync';
import { getNaLimit } from '@/lib/rosterSlots';
import { getTeamHistory, teamOn } from '@/lib/playerTeams';

const isBenchSlot = (position) => ['BN', 'NA'].includes(position);

// NA Eligibility (Match Frontend)
const isEligibleForNaSwap = (status) => {
    const s = (status || '').toUpperCase();
    return s.includes('MN') || s.includes('MINOR') || s === 'NA' ||
        s.includes('DEREGISTERED') || s === 'DR' || s === 'D' ||
        s.includes('UNREGISTERED') || s === 'NR';
};

export async function POST(request, { params }) {
    const { leagueId } = await params;

    try {
        const body = await request.json();
        const { managerId, playerId, targetPosition, currentPosition, gameDate, swapWithPlayerId } = body;
        const { errorResponse: authError } = await requireSelf(managerId);
        if (authError) return authError;

        if (!managerId || !playerId || !targetPosition || !gameDate) {
            return NextResponse.json({ success: false, error: 'Missing required fields' }, { status: 400 });
        }

        // Rule: Past Dates
        const todayStr = getTaiwanDateString();
        if (gameDate < todayStr) {
            return NextResponse.json({ success: false, error: 'Cannot modify roster for past dates.' }, { status: 400 });
        }

        // --- 1. 同時取得判斷所需的資料 ---
        const [rosterRes, playerRes, settingsRes, statusRes] = await Promise.all([
            supabase
                .from('league_roster_positions')
                .select(`
                    player_id,
                    position,
                    player:player_list (
                        player_id,
                        name,
                        identity,
                        batter_or_pitcher
                    )
                `)
                .eq('league_id', leagueId)
                .eq('manager_id', managerId)
                .eq('game_date', gameDate),
            supabase.from('player_list').select('team').eq('player_id', playerId).single(),
            supabase.from('league_settings').select('roster_positions').eq('league_id', leagueId).single(),
            targetPosition === 'NA'
                ? supabase.from('real_life_player_status').select('status').eq('player_id', playerId).single()
                : Promise.resolve({ data: null }),
        ]);

        if (rosterRes.error) throw rosterRes.error;
        const currentRosterData = rosterRes.data || [];

        const ownRow = currentRosterData.find(p => p.player_id === playerId);
        const effectiveCurrentPosition = ownRow?.position || currentPosition;
        if (!effectiveCurrentPosition) {
            return NextResponse.json({ success: false, error: 'Player roster position not found for the selected date.' }, { status: 400 });
        }

        // --- 2. 當天比賽開打後的鎖定規則 ---
        // 球員「今天」所屬的球隊（轉隊有預約生效日時，生效日前後各用各的）
        const playerTeam = teamOn(await getTeamHistory(), playerId, todayStr, playerRes.data?.team);
        if (playerTeam && gameDate === todayStr) {
            const { data: gameData } = await supabase
                .from('cpbl_schedule_2026')
                .select('*')
                .eq('major_game', true)
                .or(`home.eq.${playerTeam},away.eq.${playerTeam}`)
                .eq('date', gameDate)
                .single();

            if (gameData) {
                // gameData.time is stored as timestamptz (e.g., '2026-03-09 10:35:00+00')
                const isGameStarted = new Date() >= new Date(gameData.time);
                const isPostponed = gameData.is_postponed === true;

                if (isGameStarted && !isPostponed) {
                    // Rule 1: Starter Locked
                    if (!isBenchSlot(effectiveCurrentPosition)) {
                        return NextResponse.json({ success: false, error: 'Cannot move a starter after game has started.' }, { status: 400 });
                    }
                    // Rule 2: BN/NA to Starter Locked
                    if (!isBenchSlot(targetPosition)) {
                        return NextResponse.json({ success: false, error: 'Cannot move bench player to starting lineup after game has started.' }, { status: 400 });
                    }
                }
            }
        }

        // --- 3. 守位人數上限 ---
        let naLimit = 0;
        let targetLimit = 0;
        const positions = settingsRes.data?.roster_positions;
        if (positions) {
            naLimit = getNaLimit(positions);
            targetLimit = positions[targetPosition] || 0;
            // BN limit is effectively infinite
            if (targetPosition === 'BN') targetLimit = 999;
        }

        // --- 4. 移到 NA 的資格 ---
        if (targetPosition === 'NA') {
            const pStatus = statusRes.data?.status || 'Active';
            // Logic: Not MAJOR -> Eligible for NA
            if (pStatus.toUpperCase() === 'MAJOR') {
                return NextResponse.json({ success: false, error: 'Player is MAJOR status, cannot move to NA.' }, { status: 400 });
            }
        }

        // --- 5. 判斷是直接移動還是交換 ---
        const occupants = currentRosterData.filter(p => p.position === targetPosition);
        const updates = [];

        let isFull = false;
        if (targetPosition === 'NA') {
            isFull = occupants.length >= naLimit;
        } else if (targetPosition !== 'BN') {
            isFull = occupants.length >= targetLimit;
        }

        if (!isFull && !swapWithPlayerId) {
            // Case A: Not Full AND No Explicit Swap -> Direct Move
            updates.push({ player_id: playerId, new_position: targetPosition });
        } else {
            // Case B: Full OR Explicit Swap -> Swap or Displacement
            let targetOccupant = null;
            if (swapWithPlayerId) {
                targetOccupant = occupants.find(p => p.player_id === swapWithPlayerId);
            } else if (occupants.length > 0) {
                targetOccupant = occupants[0]; // Swap with first if unspecified (legacy)
            }

            if (!targetOccupant) {
                return NextResponse.json({ success: false, error: 'Slot is full. Please select a player to swap.' }, { status: 400 });
            }

            // 被換下來的球員能不能去主球員原本的守位
            const [targetStatusRes, batterPosRes, pitcherPosRes] = await Promise.all([
                supabase.from('real_life_player_status').select('status').eq('player_id', targetOccupant.player_id).single(),
                supabase.from('v_batter_positions').select('position_list').eq('player_id', targetOccupant.player_id).single(),
                supabase.from('v_pitcher_positions').select('position_list').eq('player_id', targetOccupant.player_id).single(),
            ]);
            const targetStatus = targetStatusRes.data?.status || 'Active';

            let occupantPositions = [];
            if (batterPosRes.data) occupantPositions = batterPosRes.data.position_list.split(',').map(s => s.trim());
            if (pitcherPosRes.data) occupantPositions = pitcherPosRes.data.position_list.split(',').map(s => s.trim());

            occupantPositions.push('BN'); // Everyone can go to BN
            if (targetOccupant.player.batter_or_pitcher === 'batter') {
                occupantPositions.push('Util');
            } else if (targetOccupant.player.batter_or_pitcher === 'pitcher') {
                occupantPositions.push('P');
            }
            if (isEligibleForNaSwap(targetStatus)) {
                occupantPositions.push('NA');
            }

            const canSwap = occupantPositions.includes(effectiveCurrentPosition);

            updates.push({ player_id: playerId, new_position: targetPosition }); // Main Player always moves
            // 換不過去就退到 BN，不讓整個操作失敗
            updates.push({ player_id: targetOccupant.player_id, new_position: canSwap ? effectiveCurrentPosition : 'BN' });
        }

        // --- 6. 寫入 ---
        // 先只改 gameDate 當天，再把當天的整份陣容覆蓋到之後每一天。
        // 不能只把這幾位球員往後推：之後的日期如果排過不同陣容，會變成兩個人擠同一個守位。
        const writeResults = await Promise.all(updates.map(update =>
            supabase
                .from('league_roster_positions')
                .update({ position: update.new_position })
                .eq('league_id', leagueId)
                .eq('manager_id', managerId)
                .eq('player_id', update.player_id)
                .eq('game_date', gameDate)
        ));
        const writeFailure = writeResults.find(r => r.error);
        if (writeFailure) {
            console.error('Move Roster update error:', writeFailure.error);
            return NextResponse.json({ success: false, error: writeFailure.error.message }, { status: 500 });
        }

        await syncRosterForward(supabase, { leagueId, managerId, fromDate: gameDate });

        return NextResponse.json({ success: true, updates });

    } catch (error) {
        console.error('Move Roster Error:', error);
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }
}
