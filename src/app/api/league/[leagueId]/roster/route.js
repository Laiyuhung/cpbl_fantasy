import { NextResponse } from 'next/server';
import { testDataFilters } from '@/lib/server/testData';
import { requireLeagueMember } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { getRosterPercentageMap } from '@/lib/server/rosterPercentage';
import { getTeamHistory, teamOn } from '@/lib/server/playerTeams';
import { withTiming } from '@/lib/server/handler'

async function handleGet(request, { params }) {
    const { leagueId } = await params;
    const { errorResponse: authError } = await requireLeagueMember(leagueId);
    if (authError) return authError;
    const { searchParams } = new URL(request.url);
    const managerId = searchParams.get('manager_id');
    const gameDate = searchParams.get('game_date'); // Get game_date from query params

    if (!leagueId || !managerId) {
        return NextResponse.json({ success: false, error: '缺少聯盟編號或玩家編號' }, { status: 400 });
    }

    try {
        let gameDateStr;

        // If game_date is provided, use it directly
        if (gameDate) {
            gameDateStr = gameDate;
            console.log('='.repeat(80));
            console.log(`[Roster API] 📅 Using provided game_date: ${gameDateStr}`);
            console.log('='.repeat(80));
        } else {
            // Otherwise, calculate today's date in Taiwan Time (UTC+8) and apply clamping logic
            console.log('='.repeat(80));
            console.log(`[Roster API] ⚠️  No game_date provided, calculating from today (Taiwan time)`);
            console.log('='.repeat(80));

            const now = new Date();
            const nowTaiwan = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Taipei" }));
            const todayStr = nowTaiwan.toISOString().split('T')[0];
            const todayDate = new Date(todayStr);

            // Fetch League Settings (Start Scoring On) and Schedule (Season End)
            const { data: settings, error: settingsError } = await supabase
                .from('league_settings')
                .select('start_scoring_on')
                .eq('league_id', leagueId)
                .single();

            if (settingsError) {
                console.error('Error fetching league settings:', settingsError);
                return NextResponse.json({ success: false, error: '設定錯誤' }, { status: 500 });
            }

            const { data: scheduleInfo } = await supabase
                .from('league_schedule')
                .select('week_number, week_end')
                .eq('league_id', leagueId)
                .order('week_number', { ascending: true });

            gameDateStr = todayStr;
            let seasonEnd = null;
            let seasonStart = null;

            if (settings && settings.start_scoring_on) {
                const parts = settings.start_scoring_on.split('.');
                if (parts.length === 3) {
                    seasonStart = new Date(parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]));
                }
            }

            if (scheduleInfo && scheduleInfo.length > 0) {
                const lastWeek = scheduleInfo[scheduleInfo.length - 1];

                const { data: weekData } = await supabase
                    .from('schedule_date')
                    .select('week')
                    .eq('end', lastWeek.week_end)
                    .single();

                if (weekData) {
                    const currentWeekNum = parseInt(weekData.week.replace('W', ''), 10);
                    const nextWeekNum = currentWeekNum + 1;
                    const nextWeekStr = `W${nextWeekNum}`;

                    const { data: nextWeekData } = await supabase
                        .from('schedule_date')
                        .select('end')
                        .eq('week', nextWeekStr)
                        .single();

                    if (nextWeekData) {
                        seasonEnd = new Date(nextWeekData.end);
                    }
                }

                if (!seasonEnd) {
                    seasonEnd = new Date(lastWeek.week_end);
                }
            }

            // Logic: Clamp Date
            if (seasonStart && todayDate < seasonStart) {
                const year = seasonStart.getFullYear();
                const month = String(seasonStart.getMonth() + 1).padStart(2, '0');
                const day = String(seasonStart.getDate()).padStart(2, '0');
                gameDateStr = `${year}-${month}-${day}`;
            } else if (seasonEnd && todayDate > seasonEnd) {
                const year = seasonEnd.getFullYear();
                const month = String(seasonEnd.getMonth() + 1).padStart(2, '0');
                const day = String(seasonEnd.getDate()).padStart(2, '0');
                gameDateStr = `${year}-${month}-${day}`;
            }

            console.log(`[Roster API] 📅 Calculated game_date: ${gameDateStr}`);
        }

        // 4. 第一階段：陣容本身，以及不需要知道陣容內容的查詢，全部同時發出
        const tdf = await testDataFilters(leagueId);
        const [
            { data: rosterData, error: rosterError },
            { data: scheduleData, error: scheduleError },
            rosterPercentageMap,
        ] = await Promise.all([
            supabase
                .from('league_roster_positions')
                .select(`
        *,
        player:player_list (
          player_id,
          name,
          team,
          batter_or_pitcher,
          identity
        )
      `)
                .eq('league_id', leagueId)
                .eq('manager_id', managerId)
                .eq('game_date', gameDateStr),
            tdf.sched(supabase
                .from('cpbl_schedule')
                .select('*')
                .eq('date', gameDateStr)
                .eq('major_game', true)),
            getRosterPercentageMap(supabase),
        ]);

        if (rosterError) {
            console.error('Supabase error:', rosterError);
            return NextResponse.json({ success: false, error: '資料庫錯誤' }, { status: 500 });
        }

        // 第二階段：守位與真實狀態只查這份陣容裡的球員，不整張表抓回來
        const rosterPlayerIds = (rosterData || []).map(item => item.player_id);
        const [
            { data: batterPositions, error: batterError },
            { data: pitcherPositions, error: pitcherError },
            { data: realLifeStatus, error: statusError },
        ] = rosterPlayerIds.length > 0
            ? await Promise.all([
                supabase.from('v_batter_positions').select('player_id, position_list').in('player_id', rosterPlayerIds),
                supabase.from('v_pitcher_positions').select('player_id, position_list').in('player_id', rosterPlayerIds),
                supabase.from('real_life_player_status').select('player_id, status').in('player_id', rosterPlayerIds),
            ])
            : [{ data: [] }, { data: [] }, { data: [] }];

        if (batterError) {
            console.error('Error fetching batter positions:', batterError);
        }
        if (pitcherError) {
            console.error('Error fetching pitcher positions:', pitcherError);
        }
        if (statusError) {
            console.error('Error fetching real life status:', statusError);
        }

        // 建立位置對照表
        const positionMap = {};
        if (batterPositions) {
            batterPositions.forEach(bp => {
                positionMap[bp.player_id] = bp.position_list;
            });
        }
        if (pitcherPositions) {
            pitcherPositions.forEach(pp => {
                positionMap[pp.player_id] = pp.position_list;
            });
        }
        // 建立狀態對照表
        const statusMap = {};
        if (realLifeStatus) {
            realLifeStatus.forEach(s => {
                statusMap[s.player_id] = s.status;
            });
        }

        // Flatten and Sort
        const positionOrder = {
            'C': 1,
            '1B': 2,
            '2B': 3,
            '3B': 4,
            'SS': 5,
            'CI': 6,
            'MI': 7,
            'LF': 8,
            'CF': 9,
            'RF': 10,
            'OF': 11,
            'Util': 12,
            'SP': 13,
            'RP': 14,
            'P': 15,
            'BN': 16,
            'NA': 17 // Minor
        };

        // 5. Schedule for the Game Date（已在第一階段取得）
        if (scheduleError) {
            console.error('Error fetching schedule:', scheduleError);
        }

        const gameMap = {};
        if (scheduleData) {
            scheduleData.forEach(game => {
                // Validate time field - must be a valid timestamp string
                const validTime = game.time && typeof game.time === 'string' ? game.time : null;
                if (!validTime) {
                    console.warn(`⚠️  Game ${game.home} vs ${game.away} on ${gameDateStr} has invalid time: ${game.time}`);
                }

                // Map Home Team Key
                gameMap[game.home] = {
                    opponent: game.away,
                    is_home: true,
                    time: validTime,
                    place: game.place || 'Stadium',
                    away_team_score: game.away_team_score,
                    home_team_score: game.home_team_score,
                    is_postponed: game.is_postponed
                };
                // Map Away Team Key
                gameMap[game.away] = {
                    opponent: game.home,
                    is_home: false,
                    time: validTime,
                    place: game.place || 'Stadium',
                    away_team_score: game.away_team_score,
                    home_team_score: game.home_team_score,
                    is_postponed: game.is_postponed
                };
            });
        }

        // 球員「這一天」所屬的球隊（有轉隊的球員，生效日前後各用各的球隊對賽程）
        const teamHistory = await getTeamHistory();

        const roster = (rosterData || []).map(item => {
            const defaultPos = item.player?.batter_or_pitcher === 'pitcher' ? 'P' : 'Util';
            // Use the map populated from the full views
            const posList = positionMap[item.player_id] || defaultPos;
            const team = teamOn(teamHistory, item.player_id, gameDateStr, item.player?.team);
            const gameInfo = team ? gameMap[team] : null;

            return {
                ...item,
                name: item.player?.name,
                team: team,
                position_list: posList,
                batter_or_pitcher: item.player?.batter_or_pitcher,
                identity: item.player?.identity,
                real_life_status: statusMap[item.player_id] || 'UNREGISTERED',
                roster_percentage: rosterPercentageMap[item.player_id] ?? 0,
                game_info: gameInfo
            };
        }).sort((a, b) => {
            const orderA = positionOrder[a.position] || 99;
            const orderB = positionOrder[b.position] || 99;
            return orderA - orderB;
        });

        return NextResponse.json({
            success: true,
            date: gameDateStr,
            roster: roster
        });

    } catch (error) {
        console.error('Error fetching roster:', error);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
    }
}

export const GET = withTiming(handleGet)
