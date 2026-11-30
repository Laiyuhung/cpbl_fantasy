import { requireSelf } from '@/lib/auth';
import { NextResponse } from 'next/server';
import supabase from '@/lib/supabaseServer';
import { addTaiwanDays, getTaiwanDateString } from '@/lib/taiwanDate';
import { checkEliminatedStatus } from '@/lib/checkEliminated';
import { syncRosterForward } from '@/lib/rosterSync';
import { getNaLimit } from '@/lib/rosterSlots';
import { getTeamHistory, teamOn } from '@/lib/playerTeams';

export async function POST(request, { params }) {
    const { leagueId } = await params;

    try {
        const body = await request.json();
        console.log('[AddDrop API] Body:', body);

        // Frontend sends 'targetSlot'
        const { managerId, addPlayerId, dropPlayerId, targetSlot: requestedSlot } = body;
        const { errorResponse: authError } = await requireSelf(managerId);
        if (authError) return authError;
        console.log('[AddDrop API] Requested Slot:', requestedSlot);

        if (!managerId || !addPlayerId) {
            return NextResponse.json({ success: false, error: 'Missing required fields' }, { status: 400 });
        }

        // Check if manager is eliminated
        const { isEliminated, reason } = await checkEliminatedStatus(leagueId, managerId);
        if (isEliminated) {
            return NextResponse.json({ success: false, error: reason || 'Already been eliminated' }, { status: 403 });
        }

        // 1. Fetch Settings
        const { data: settings } = await supabase
            .from('league_settings')
            .select('roster_positions, foreigner_on_team_limit, foreigner_active_limit, waiver_players_unfreeze_time, max_acquisitions_per_week, allow_injured_to_injury_slot')
            .eq('league_id', leagueId)
            .single();

        const rosterConfig = settings?.roster_positions || {};
        const naLimit = getNaLimit(rosterConfig);
        const allowInjuredToInjurySlot = (settings?.allow_injured_to_injury_slot || '').toLowerCase() === 'yes';

        let waiverDays = 2; // Default
        if (settings?.waiver_players_unfreeze_time) {
            const daysPart = parseInt(settings.waiver_players_unfreeze_time);
            if (!isNaN(daysPart)) {
                waiverDays = daysPart;
            }
        }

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
            const todayTw = getTaiwanDateString(now);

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
                        console.error('[AddDrop API] Error counting schedule weeks:', weekCountError);
                    }

                    // Default to 1 if count is 0 or undefined
                    const multiplier = (scheduleWeeksCount && scheduleWeeksCount > 0) ? scheduleWeeksCount : 1;
                    const currentAllotedLimit = maxAcquisitions * multiplier;

                    const { count, error: countError } = await supabase
                        .from('transactions_2026')
                        .select('*', { count: 'exact', head: true })
                        .eq('league_id', leagueId)
                        .eq('manager_id', managerId)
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

        const tradeGroupId = crypto.randomUUID();

        // 2. Preflight DROP only; actual write happens after ADD succeeds.
        let plannedDrop = null;
        let dropPlayerInfo = null;
        let dropOwnership = null;

        if (dropPlayerId) {
            const dropTime = new Date();
            const taiwanDateStr = getTaiwanDateString(dropTime);

            const { data: dropPlayerData, error: dpError } = await supabase
                .from('player_list')
                .select('team, name')
                .eq('player_id', dropPlayerId)
                .single();

            if (dpError) throw dpError;
            dropPlayerInfo = dropPlayerData;

            const { data: rosterPos, error: rpError } = await supabase
                .from('league_roster_positions')
                .select('position')
                .eq('league_id', leagueId)
                .eq('manager_id', managerId)
                .eq('player_id', dropPlayerId)
                .eq('game_date', taiwanDateStr)
                .single();

            if (rosterPos && !['BN', 'NA'].includes(rosterPos.position)) {
                // 球員「今天」所屬的球隊（轉隊有預約生效日時，生效日前後各用各的）
                const dropTeamToday = teamOn(await getTeamHistory(), dropPlayerId, taiwanDateStr, dropPlayerInfo.team);
                const { data: teamGame } = await supabase
                    .from('cpbl_schedule_2026')
                    .select('time, is_postponed')
                    .eq('date', taiwanDateStr)
                    .eq('major_game', true)
                    .or(`home.eq.${dropTeamToday},away.eq.${dropTeamToday}`)
                    .single();

                if (teamGame && teamGame.time && !teamGame.is_postponed) {
                    const gameTimeUTC = new Date(teamGame.time);
                    const nowUTC = new Date();

                    if (nowUTC >= gameTimeUTC) {
                        return NextResponse.json({
                            success: false,
                            error: `Cannot drop ${dropPlayerInfo.name} - Game has started and player is in active lineup (${rosterPos.position}).`
                        }, { status: 400 });
                    }
                }
            }

            const { data: fetchedDropOwnership, error: fetchDropError } = await supabase
                .from('league_player_ownership')
                .select('*')
                .eq('league_id', leagueId)
                .eq('manager_id', managerId)
                .eq('player_id', dropPlayerId)
                .single();

            if (fetchDropError || !fetchedDropOwnership) {
                throw new Error('Drop player not owned by manager.');
            }

            dropOwnership = fetchedDropOwnership;

            const now = new Date();
            const todayIso = getTaiwanDateString(now);
            const acquiredIso = getTaiwanDateString(new Date(dropOwnership.acquired_at));
            const isSameDay = todayIso === acquiredIso;

            if (isSameDay || waiverDays === 0) {
                plannedDrop = {
                    mode: 'delete',
                    todayIso
                };
            } else {
                const addDays = waiverDays > 0 ? waiverDays + 1 : 0;
                plannedDrop = {
                    mode: 'waiver',
                    todayIso,
                    offWaiverDate: addTaiwanDays(now, addDays)
                };
            }
        }

        // 3. Process ADD
        // Check Limits (Foreigner Limits need current roster count)
        // Fetch Current Roster (after drop)

        // Get Add Player Info
        const { data: addPlayer } = await supabase
            .from('player_list')
            .select('*')
            .eq('player_id', addPlayerId)
            .single();

        const { data: addPlayerStatus } = await supabase
            .from('real_life_player_status')
            .select('status')
            .eq('player_id', addPlayerId)
            .single();

        const isForeigner = addPlayer.identity?.toLowerCase() === 'foreigner';
        const realStatus = addPlayerStatus?.status || 'Active';

        // Determine Slot: NA or BN
        // Check NA Eligibility
        const isNaEligible = realStatus.toUpperCase() !== 'MAJOR';

        // ------------- NEW ROSTER LIMIT CHECKS -------------
        // Get target date for checking roster limits
        const tzNow = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Taipei' }));
        const checkDateStr = tzNow.toISOString().split('T')[0];

        let targetRosterSnapshot = [];
        const { data: currentRosterData } = await supabase
            .from('league_roster_positions')
            .select('position, player_id, player:player_list(identity)')
            .eq('league_id', leagueId)
            .eq('manager_id', managerId)
            .eq('game_date', checkDateStr);

        targetRosterSnapshot = currentRosterData || [];

        // If today has no roster (e.g. pre-season), find the closest future date's snapshot
        if (targetRosterSnapshot.length === 0) {
            const { data: futureDates } = await supabase
                .from('league_roster_positions')
                .select('game_date')
                .eq('league_id', leagueId)
                .eq('manager_id', managerId)
                .gte('game_date', checkDateStr)
                .order('game_date', { ascending: true })
                .limit(1);

            if (futureDates && futureDates.length > 0) {
                const { data: nextRosterData } = await supabase
                    .from('league_roster_positions')
                    .select('position, player_id, player:player_list(identity)')
                    .eq('league_id', leagueId)
                    .eq('manager_id', managerId)
                    .eq('game_date', futureDates[0].game_date);
                targetRosterSnapshot = nextRosterData || [];
            }
        }

        if (plannedDrop) {
            targetRosterSnapshot = targetRosterSnapshot.filter((player) => player.player_id !== dropPlayerId);
        }

        // Determine target Slot (BN or NA)
        let targetSlot = 'BN';
        const requestedSlotUpper = String(requestedSlot || '').toUpperCase();
        const currentNaCount = targetRosterSnapshot.filter(p => (p.position || '').toUpperCase() === 'NA').length;
        const canUseNaSlot = allowInjuredToInjurySlot && isNaEligible && naLimit > 0;
        const hasNaSpace = currentNaCount < naLimit;

        if (requestedSlotUpper === 'NA') {
            if (canUseNaSlot && hasNaSpace) {
                targetSlot = 'NA';
            }
        } else if (requestedSlotUpper === 'BN') {
            targetSlot = 'BN';
        } else if (canUseNaSlot && hasNaSpace) {
            targetSlot = 'NA';
        }

        // Apply new target slot to snapshot virtually
        const projectedRoster = [
            ...targetRosterSnapshot,
            { player_id: addPlayerId, position: targetSlot, player: { identity: addPlayer.identity } }
        ];

        const isInactiveOrNA = (pos) => ['NA', 'MINOR', 'IL', 'DL'].includes((pos || '').toUpperCase());

        // A. Total Limit check
        let totalLimit = Object.values(rosterConfig).reduce((sum, count) => sum + parseInt(count || 0), 0);
        if (projectedRoster.length > totalLimit) {
            return NextResponse.json({ success: false, error: `Total Roster Size Exceeded (${projectedRoster.length}/${totalLimit}). Please drop a player first.` }, { status: 400 });
        }

        // B. Active Roster Limit check
        const activeLimit = Object.entries(rosterConfig)
            .filter(([key]) => !isInactiveOrNA(key))
            .reduce((sum, [_, count]) => sum + parseInt(count || 0), 0);
        
        const activeCount = projectedRoster.filter(p => !isInactiveOrNA(p.position)).length;
        if (activeCount > activeLimit) {
            return NextResponse.json({ success: false, error: `Active Roster Limit Exceeded (${activeCount}/${activeLimit}).` }, { status: 400 });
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
        // ---------------------------------------------------

        // Insert Ownership
        // Check if player row already exists (e.g. was on Waiver)?
        // Upsert or Insert? 
        // If player was on Waiver (manager_id=null), we should UPDATE to claim them?
        // OR delete old waiver row and insert new?
        // Standard logic: Delete any existing ownership for simple processing, then insert new.
        // Or check unique constraint.
        const { data: latestAddOwnership, error: latestAddCheckError } = await supabase
            .from('league_player_ownership')
            .select('id, manager_id')
            .eq('league_id', leagueId)
            .eq('player_id', addPlayerId)
            .maybeSingle();

        if (latestAddCheckError) {
            throw latestAddCheckError;
        }

        if (latestAddOwnership?.manager_id) {
            if (latestAddOwnership.manager_id === managerId) {
                return NextResponse.json({ success: false, error: 'You already own this player' }, { status: 409 });
            }

            return NextResponse.json({ success: false, error: 'This player has been taken by another team' }, { status: 409 });
        }

        if (latestAddOwnership && !latestAddOwnership.manager_id) {
            const { error: cleanupError } = await supabase
                .from('league_player_ownership')
                .delete()
                .eq('id', latestAddOwnership.id);

            if (cleanupError) {
                throw cleanupError;
            }
        }

        // This clears any waiver status or previous ownership artifacts

        let addOwnershipInserted = false;

        const { error: addOwnError } = await supabase
            .from('league_player_ownership')
            .insert({
                league_id: leagueId,
                manager_id: managerId,
                player_id: addPlayerId,
                status: 'On Team',
                acquired_at: new Date().toISOString()
            });

        if (addOwnError) throw addOwnError;
        addOwnershipInserted = true;

        // Insert Roster Position (Full Season Generation)
        // Logic adapted from ownership/route.js to ensure consistency (game_date range)

        // 1. Get Schedule Info for Season End
        const { data: scheduleInfo } = await supabase
            .from('league_schedule')
            .select('week_number, week_start, week_end')
            .eq('league_id', leagueId)
            .order('week_number', { ascending: true });

        let seasonEndStr = null;
        let seasonStartStr = null;

        if (scheduleInfo && scheduleInfo.length > 0) {
            seasonStartStr = String(scheduleInfo[0].week_start).slice(0, 10);
            seasonEndStr = String(scheduleInfo[scheduleInfo.length - 1].week_end).slice(0, 10);
        }

        // 2. Determine Start Date (Today, or season start during pre-season)
        const todayStr = getTaiwanDateString();
        const startDateStr = seasonStartStr && todayStr < seasonStartStr ? seasonStartStr : todayStr;

        // 3. Generate Rows
        const rosterRows = [];
        if (seasonEndStr) {
            for (let dateStr = startDateStr; dateStr <= seasonEndStr; dateStr = addTaiwanDays(dateStr, 1)) {
                rosterRows.push({
                    league_id: leagueId,
                    manager_id: managerId,
                    player_id: addPlayerId,
                    position: targetSlot,
                    game_date: dateStr
                });
            }
        } else {
            // Fallback if no schedule: Insert for Today only
            rosterRows.push({
                league_id: leagueId,
                manager_id: managerId,
                player_id: addPlayerId,
                position: targetSlot,
                game_date: todayStr
            });
        }

        if (rosterRows.length > 0) {
            const { error: addPosError } = await supabase
                .from('league_roster_positions')
                .upsert(rosterRows, { onConflict: 'league_id, player_id, game_date' });

            if (addPosError) throw addPosError;
        }

        const rollbackAddedPlayer = async () => {
            if (!addOwnershipInserted) {
                return;
            }

            await supabase
                .from('league_player_ownership')
                .delete()
                .eq('league_id', leagueId)
                .eq('player_id', addPlayerId)
                .eq('manager_id', managerId);

            await supabase
                .from('league_roster_positions')
                .delete()
                .eq('league_id', leagueId)
                .eq('manager_id', managerId)
                .eq('player_id', addPlayerId);
        };

        try {
            if (plannedDrop) {
                if (plannedDrop.mode === 'delete') {
                    const { error: dropOwnershipError } = await supabase
                        .from('league_player_ownership')
                        .delete()
                        .eq('league_id', leagueId)
                        .eq('manager_id', managerId)
                        .eq('player_id', dropPlayerId);

                    if (dropOwnershipError) throw dropOwnershipError;
                } else {
                    const { error: dropOwnershipError } = await supabase
                        .from('league_player_ownership')
                        .update({
                            status: 'Waiver',
                            off_waiver: plannedDrop.offWaiverDate,
                            manager_id: null
                        })
                        .eq('league_id', leagueId)
                        .eq('player_id', dropPlayerId);

                    if (dropOwnershipError) throw dropOwnershipError;
                }

                const { error: posError } = await supabase
                    .from('league_roster_positions')
                    .delete()
                    .eq('league_id', leagueId)
                    .eq('manager_id', managerId)
                    .eq('player_id', dropPlayerId)
                    .gte('game_date', plannedDrop.todayIso);

                if (posError) throw posError;
            }
        } catch (dropError) {
            await rollbackAddedPlayer();
            throw dropError;
        }

        // 新增／釋出等於動了起始日的陣容，之後每一天都要照起始日
        // （否則未來排過不同陣容的日子可能超出守位上限）。失敗不回滾交易，只記錄。
        try {
            await syncRosterForward(supabase, { leagueId, managerId, fromDate: startDateStr });
        } catch (syncError) {
            console.error('Failed to sync roster after add/drop:', syncError);
        }

        // Log transactions only after both writes succeed.
        const { error: addTransError } = await supabase.from('transactions_2026').insert({
            league_id: leagueId,
            player_id: addPlayerId,
            manager_id: managerId,
            transaction_type: 'ADD',
            trade_group_id: tradeGroupId
        });

        if (addTransError) {
            console.error('Failed to log ADD transaction:', addTransError);
        }

        if (plannedDrop) {
            const { error: dropTransError } = await supabase.from('transactions_2026').insert({
                league_id: leagueId,
                player_id: dropPlayerId,
                manager_id: managerId,
                transaction_type: 'DROP',
                trade_group_id: tradeGroupId
            });

            if (dropTransError) {
                console.error('Failed to log DROP transaction:', dropTransError);
            }
        }

        return NextResponse.json({ success: true, slot: targetSlot });

    } catch (error) {
        console.error('Transaction Error:', error);
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }
}
