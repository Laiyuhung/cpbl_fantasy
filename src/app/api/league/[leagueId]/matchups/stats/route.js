import { NextResponse } from 'next/server';
import { requireLeagueMember } from '@/lib/server/auth';
import supabase from '@/lib/server/supabaseAdmin';
import { getCurrentWeekFromSchedule } from '@/lib/shared/getCurrentWeekFromSchedule';

export async function GET(request, { params }) {
    const { leagueId } = await params;
    const { errorResponse: authError } = await requireLeagueMember(leagueId);
    if (authError) return authError;
    const { searchParams } = new URL(request.url);
    const week = searchParams.get('week');
    const metaOnly = searchParams.get('metaOnly') === '1';

    if (!leagueId) {
        return NextResponse.json({ success: false, error: '缺少聯盟編號' }, { status: 400 });
    }

    try {
        let schedule = [];
        let selectedWeek = week;

        if (!selectedWeek) {
            const { data: scheduleData, error: scheduleError } = await supabase
                .from('league_schedule')
                .select('week_number, week_start, week_end, week_type, week_label, id')
                .eq('league_id', leagueId)
                .order('week_number', { ascending: true });

            if (scheduleError) {
                console.error('Error fetching schedule:', scheduleError);
                return NextResponse.json({ success: false, error: '讀取聯盟賽程失敗' }, { status: 500 });
            }

            schedule = scheduleData || [];
            selectedWeek = String(getCurrentWeekFromSchedule(schedule));
        }

        if (metaOnly) {
            if (schedule.length === 0) {
                const { data: scheduleData, error: scheduleError } = await supabase
                    .from('league_schedule')
                    .select('week_number, week_start, week_end, week_type, week_label, id')
                    .eq('league_id', leagueId)
                    .order('week_number', { ascending: true });

                if (scheduleError) {
                    console.error('Error fetching schedule:', scheduleError);
                    return NextResponse.json({ success: false, error: '讀取聯盟賽程失敗' }, { status: 500 });
                }

                schedule = scheduleData || [];
                if (!selectedWeek) {
                    selectedWeek = String(getCurrentWeekFromSchedule(schedule));
                }
            }

            return NextResponse.json({
                success: true,
                selectedWeek: String(selectedWeek || ''),
                availableWeeks: schedule.map((w) => w.week_number),
                schedule,
            });
        }

        // 設定、對戰、每週數據、成員、戰績彼此不相依，同時查詢（原本是一個接一個）
        // 已封存的賽季（見 supabase/migrations/20261201）：各類別的勝負與得分是固定資料，不再用數據即時比較
        const [archivedRes, categoriesRes] = await Promise.all([
            supabase.from('archived_leagues').select('league_id, season').eq('league_id', leagueId).maybeSingle(),
            supabase
                .from('archived_matchup_categories')
                .select('matchup_id, category_type, category_name, col_name, sort_order, value_a, value_b, result, points_a, points_b, under_ip_a, under_ip_b')
                .eq('league_id', leagueId)
                .eq('week_number', selectedWeek)
                .order('sort_order', { ascending: true }),
        ]);
        const isArchived = !!archivedRes.data;
        const categoriesByMatchup = {};
        if (isArchived && !categoriesRes.error) {
            (categoriesRes.data || []).forEach((r) => { (categoriesByMatchup[r.matchup_id] ||= []).push(r); });
        }

        const [settingsRes, matchupsRes, statsRes, membersRes, standingsRes] = await Promise.all([
            supabase
                .from('league_settings')
                .select('scoring_type, batter_stat_categories, pitcher_stat_categories, min_innings_pitched_per_week')
                .eq('league_id', leagueId)
                .single(),
            supabase
                .from('league_matchups')
                .select('*')
                .eq('league_id', leagueId)
                .eq('week_number', selectedWeek),
            supabase
                .from('v_weekly_manager_stats')
                .select('*')
                .eq('league_id', leagueId)
                .eq('week_number', selectedWeek),
            supabase
                .from('league_members')
                .select('manager_id, nickname, managers (name)')
                .eq('league_id', leagueId),
            supabase
                .from('v_league_standings')
                .select('manager_id, wins, losses, ties')
                .eq('league_id', leagueId),
        ]);

        const { data: settings, error: settingsError } = settingsRes;
        if (settingsError) {
            console.error('Error fetching league settings:', settingsError);
            return NextResponse.json({ success: false, error: '讀取聯盟設定失敗' }, { status: 500 });
        }

        // 1.5 Fetch Weights if Fantasy Points mode
        let categoryWeights = { batter: {}, pitcher: {} };
        if (settings.scoring_type === 'Head-to-Head Fantasy Points') {
            const { data: weightsData, error: weightsError } = await supabase
                .from('league_stat_category_weights')
                .select('category_type, category_name, weight')
                .eq('league_id', leagueId);

            if (!weightsError && weightsData) {
                weightsData.forEach(w => {
                    if (w.category_type === 'batter') {
                        categoryWeights.batter[w.category_name] = w.weight;
                    } else if (w.category_type === 'pitcher') {
                        categoryWeights.pitcher[w.category_name] = w.weight;
                    }
                });
            }
        }

        const { data: matchups, error: matchupsError } = matchupsRes;
        if (matchupsError) {
            console.error('Error fetching matchups:', matchupsError);
            return NextResponse.json({ success: false, error: '讀取對戰失敗' }, { status: 500 });
        }

        const { data: stats, error: statsError } = statsRes;
        if (statsError) {
            console.error('Error fetching stats:', statsError);
            return NextResponse.json({ success: false, error: '讀取數據失敗' }, { status: 500 });
        }

        // 4. Combine data
        const statsMap = {};
        if (stats) {
            stats.forEach(stat => {
                statsMap[stat.manager_id] = stat;
            });
        }

        const enrichedMatchups = matchups.map(match => {
            // 使用正確的欄位名稱：manager_id_a 和 manager_id_b
            const manager1Id = match.manager_id_a || match.manager1_id || match.manager_id_1 || match.team_a_id;
            const manager2Id = match.manager_id_b || match.manager2_id || match.manager_id_2 || match.team_b_id;

            const stats1 = formatStats(statsMap[manager1Id] || generateEmptyStats(settings.batter_stat_categories, settings.pitcher_stat_categories));
            const stats2 = formatStats(statsMap[manager2Id] || generateEmptyStats(settings.batter_stat_categories, settings.pitcher_stat_categories));

            return {
                ...match,
                manager1_stats: stats1,
                manager2_stats: stats2,
                manager1_id: manager1Id,
                manager2_id: manager2Id,
                ...(isArchived ? { category_results: categoriesByMatchup[match.id] || [] } : {}),
            };
        });

        // 玩家名稱（取自上面一次查回的全聯盟成員）
        const managersMap = {};
        if (!membersRes.error && membersRes.data) {
            membersRes.data.forEach(m => {
                managersMap[m.manager_id] = {
                    nickname: m.nickname,
                    name: m.managers?.name || ''
                };
            });
        } else if (membersRes.error) {
            console.error("Error fetching league members:", membersRes.error);
        }

        // 戰績
        const { data: standingsData, error: standingsError } = standingsRes;
        const recordsMap = {};
        if (standingsData && !standingsError) {
            standingsData.forEach(s => {
                recordsMap[s.manager_id] = `${s.wins}-${s.losses}-${s.ties}`;
            });
        }

        const finalMatchups = enrichedMatchups.map(m => {
            const manager1Data = managersMap[m.manager1_id];
            const manager2Data = managersMap[m.manager2_id];

            return {
                ...m,
                manager1: manager1Data ? {
                    nickname: manager1Data.nickname || 'Unknown',
                    team_name: manager1Data.name || 'Team A',
                    record: recordsMap[m.manager1_id] || '0-0-0'
                } : { nickname: 'Unknown', team_name: 'Team A', record: '0-0-0' },
                manager2: manager2Data ? {
                    nickname: manager2Data.nickname || 'Unknown',
                    team_name: manager2Data.name || 'Team B',
                    record: recordsMap[m.manager2_id] || '0-0-0'
                } : { nickname: 'Unknown', team_name: 'Team B', record: '0-0-0' }
            };
        });

        const responsePayload = {
            success: true,
            ...(isArchived ? { archived: true, archived_season: archivedRes.data.season } : {}),
            matchups: finalMatchups,
            settings: {
                batter_categories: settings.batter_stat_categories,
                pitcher_categories: settings.pitcher_stat_categories,
                scoring_type: settings.scoring_type,
                min_innings_pitched_per_week: settings.min_innings_pitched_per_week,
                category_weights: categoryWeights
            },
        };

        if (!week) {
            responsePayload.schedule = schedule;
            responsePayload.availableWeeks = schedule.map((w) => w.week_number);
            responsePayload.selectedWeek = String(selectedWeek);
        }

        return NextResponse.json(responsePayload);

    } catch (error) {
        console.error('Unexpected error:', error);
        return NextResponse.json({ success: false, error: '發生未預期的錯誤' }, { status: 500 });
    }
}

// 格式化統計數據，遵照 v_weekly_manager_stats 的小數點規則
function formatStats(stats) {
    if (!stats) return stats;

    // 移除 view 中的 metadata 欄位，只保留統計數據
    const metadataFields = ['league_id', 'week_number', 'manager_id', 'week_type', 'week_start', 'week_end', 'week_label'];
    const formatted = { ...stats };
    metadataFields.forEach(field => delete formatted[field]);

    // K/BB: BB=0 且 K>0 時以 null 表示無限大，0/0 時返回 0.00
    const pitchingK = Number(formatted.p_k);
    const pitchingBB = Number(formatted.p_bb);
    if (Number.isFinite(pitchingBB) && pitchingBB === 0) {
        if (Number.isFinite(pitchingK) && pitchingK > 0) {
            formatted['p_k/bb'] = null;  // K/0 = INF
        } else if (Number.isFinite(pitchingK) && pitchingK === 0) {
            formatted['p_k/bb'] = 0.00;  // 0/0 = 0.00
        }
    }

    // 3位小數: AVG, OBP, SLG, OPS, WIN%, OBPA
    const threeDecimals = ['b_avg', 'b_obp', 'b_slg', 'b_ops', 'p_win%', 'p_obpa'];
    threeDecimals.forEach(key => {
        if (formatted[key] !== undefined) {
            // 即使是 0 也要格式化成 "0.000"
            formatted[key] = Number(formatted[key] || 0).toFixed(3);
        }
    });

    // 2位小數: ERA, WHIP, K/9, BB/9, K/BB, H/9
    const twoDecimals = ['p_era', 'p_whip', 'p_k/9', 'p_bb/9', 'p_k/bb', 'p_h/9'];
    twoDecimals.forEach(key => {
        if (formatted[key] !== undefined) {
            // K/BB 為 null 時保持 null（前端會顯示為 INF）
            if (key === 'p_k/bb' && formatted[key] === null) {
                // 保持 null
            } else {
                // 即使是 0 也要格式化成 "0.00"
                formatted[key] = Number(formatted[key] || 0).toFixed(2);
            }
        }
    });

    // IP 保持1位小數
    if (formatted.p_ip !== undefined) {
        formatted.p_ip = Number(formatted.p_ip || 0).toFixed(1);
    }

    return formatted;
}

function generateEmptyStats(batterCats, pitcherCats) {
    const stats = {
        // Batting stats
        b_gp: 0, b_pa: 0, b_ab: 0, b_r: 0, b_h: 0, b_1b: 0, b_2b: 0, b_3b: 0, b_hr: 0,
        b_xbh: 0, b_tb: 0, b_rbi: 0, b_bb: 0, b_ibb: 0, b_hbp: 0, b_k: 0, b_sb: 0,
        b_cs: 0, b_sh: 0, b_sf: 0, b_gidp: 0, b_e: 0, b_cyc: 0,
        b_avg: 0, b_obp: 0, b_slg: 0, b_ops: 0,

        // Pitching stats
        p_app: 0, p_gs: 0, p_rapp: 0, p_ip: 0, p_tbf: 0, p_pc: 0,
        p_w: 0, p_l: 0, p_sv: 0, p_hld: 0, p_svhld: 0, p_rw: 0, p_rl: 0,
        p_k: 0, p_bb: 0, p_ibb: 0, p_hbp: 0, p_h: 0, p_hr: 0, p_ra: 0, p_er: 0,
        p_qs: 0, p_cg: 0, p_sho: 0, p_pg: 0, p_nh: 0,
        p_era: 0, p_whip: 0, "p_k/9": 0, "p_bb/9": 0, "p_k/bb": 0, "p_win%": 0, "p_h/9": 0, p_obpa: 0
    };
    return stats;
}
