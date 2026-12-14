import { safeTeamName } from '@/lib/shared/queryInput';
import { NextResponse } from 'next/server';
import { getRegisteredTeams } from '@/lib/server/gameDayStatus';
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { getTeamHistory, teamOn, teamSegments } from '@/lib/server/playerTeams';
import { getPlayerStatusRows, statusOn, yearOf } from '@/lib/server/realLifeStatusHistory';
import { FANTASY_POINTS_SCORING_TYPE, buildCategoryWeights, calculateFantasyPoints } from '@/lib/shared/fantasyPoints';
import { friendlyError } from '@/lib/shared/apiError'
import { viewerSeesTestData, withoutSimStats, withoutSimSchedule } from '@/lib/server/testData';

// 除錯 log 只在開發環境輸出（Workers 上 log 有 CPU 與記錄量成本）
const debugLog = process.env.NODE_ENV === 'production' ? () => {} : (...args) => console.log(...args)

// Helper: parse W/L/SV/HLD from record string
function parseRecord(record) {
    const w = record && (record === 'W' || record === '勝') ? 1 : 0;
    const l = record && (record === 'L' || record === '敗') ? 1 : 0;
    const sv = record && (record === 'SV' || record === 'S' || record === '救援') ? 1 : 0;
    const hld = record && (record === 'HLD' || record === 'H' || record === '中繼') ? 1 : 0;
    return { w, l, sv, hld };
}

// Helper: calculate pitching derived stats
function calcPitchingStats(g) {
    const ip = parseFloat(g.innings_pitched) || 0;
    // IP format: 5.1 = 5 innings + 1 out = 16 outs, 5.2 = 17 outs
    const outs = Math.floor(ip) * 3 + Math.round((ip * 10) % 10);
        const inningsDenominator = outs / 3;

        const formatRatio = (numerator, denominator) => {
            if (denominator > 0) {
                return (numerator / denominator).toFixed(2);
            }
            return numerator > 0 ? 'INF' : '0.00';
        };

    // All calculations use outs/3 as the denominator
    // ERA = ER * 9 / (outs/3) = ER * 27 / outs
        const era = formatRatio((g.earned_runs || 0) * 9, inningsDenominator);
    // WHIP = (BB + H) / (outs/3) = (BB + H) * 3 / outs
        const whip = formatRatio((g.walks || 0) + (g.hits_allowed || 0), inningsDenominator);
    // K/9 = K * 9 / (outs/3) = K * 27 / outs
        const k9 = formatRatio(g.strikeouts || 0, inningsDenominator);
    // BB/9 = BB * 9 / (outs/3) = BB * 27 / outs
        const bb9 = formatRatio(g.walks || 0, inningsDenominator);
    // H/9 = H * 9 / (outs/3) = H * 27 / outs
        const h9 = formatRatio(g.hits_allowed || 0, inningsDenominator);
        const kbb = (g.walks || 0) > 0
                ? ((g.strikeouts || 0) / (g.walks || 1)).toFixed(2)
                : ((g.strikeouts || 0) > 0 ? 'INF' : '0.00');

    // QS: position contains SP, outs >= 18 (6 IP), ER <= 3
    const isStarter = g.position && g.position.includes('SP');
    const qs = isStarter && outs >= 18 && (g.earned_runs || 0) <= 3 ? 1 : 0;

    // SHO: complete_game = 1, runs_allowed = 0
    const sho = g.complete_game === 1 && (g.runs_allowed || 0) === 0 ? 1 : 0;

    // NH: complete_game = 1, hits_allowed = 0
    const nh = g.complete_game === 1 && (g.hits_allowed || 0) === 0 ? 1 : 0;

    const { w, l, sv, hld } = parseRecord(g.record);
    const app = 1;
    const gs = isStarter ? 1 : 0;
    const rapp = isStarter ? 0 : 1;
    const rw = w && !isStarter ? 1 : 0;
    const rl = l && !isStarter ? 1 : 0;
    const winPct = (w + l) > 0 ? (w / (w + l)).toFixed(3) : '-';
    const obpa = (g.batters_faced || 0) > 0
        ? (((g.hits_allowed || 0) + (g.walks || 0) + (g.hbp || 0)) / (g.batters_faced || 1)).toFixed(3)
        : '-';
    const pg = g.complete_game === 1
        && (g.hits_allowed || 0) === 0
        && (g.walks || 0) === 0
        && (g.hbp || 0) === 0
        ? 1
        : 0;

    return {
        APP: app,
        GS: gs,
        RAPP: rapp,
        OUT: outs,
        ERA: era,
        WHIP: whip,
        'WIN%': winPct,
        'K/9': k9,
        'BB/9': bb9,
        'H/9': h9,
        'K/BB': kbb,
        OBPA: obpa,
        W: w,
        L: l,
        RW: rw,
        RL: rl,
        SV: sv,
        HLD: hld,
        'SV+HLD': sv + hld,
        QS: qs,
        PG: pg,
        SHO: sho,
        NH: nh,
        CG: g.complete_game || 0
    };
}

// Helper: calculate batting derived stats
function calcBattingStats(b) {
    const ab = b?.at_bats ?? 0;
    const h = b?.hits ?? 0;
    const doubles = b?.doubles ?? 0;
    const triples = b?.triples ?? 0;
    const hr = b?.home_runs ?? 0;
    const bb = b?.walks ?? 0;
    const hbp = b?.hbp ?? 0;
    const sf = b?.sacrifice_flies ?? 0;
    const sh = b?.sacrifice_bunts ?? 0;

    const singles = h - doubles - triples - hr;
    const xbh = doubles + triples + hr;
    const tb = singles + doubles * 2 + triples * 3 + hr * 4;
    const pa = ab + bb + hbp + sf + sh;

    const avg = ab > 0 ? (h / ab).toFixed(3) : '-';
    const obp = (ab + bb + hbp + sf) > 0 ? ((h + bb + hbp) / (ab + bb + hbp + sf)).toFixed(3) : '-';
    const slg = ab > 0 ? (tb / ab).toFixed(3) : '-';
    const ops = obp !== '-' && slg !== '-' ? (parseFloat(obp) + parseFloat(slg)).toFixed(3) : '-';
    const cyc = singles >= 1 && doubles >= 1 && triples >= 1 && hr >= 1 ? 1 : 0;

    return {
        GP: 1,
        '1B': singles,
        '2B': doubles,
        '3B': triples,
        CYC: cyc,
        XBH: xbh,
        TB: tb,
        PA: pa,
        AVG: avg,
        OBP: obp,
        SLG: slg,
        OPS: ops
    };
}

export async function GET(request) {
    const { searchParams } = new URL(request.url);
    const playerId = searchParams.get('player_id');
    const rawTeam = searchParams.get('team');
    const team = rawTeam === null ? null : safeTeamName(rawTeam); // 組進 .or() 的值，只接受正常的球隊名稱
    const type = searchParams.get('type'); // 'pitcher' or 'batter'
    const leagueId = searchParams.get('league_id');

    if (!playerId) {
        return NextResponse.json({ success: false, error: '缺少球員編號' }, { status: 400 });
    }
    if (rawTeam !== null && !team) {
        return NextResponse.json({ success: false, error: 'team 格式不正確' }, { status: 400 });
    }

    try {
        let scoringType = '';
        let batterCategories = [];
        let pitcherCategories = [];
        let categoryWeights = { batter: {}, pitcher: {} };

        if (leagueId) {
            const { data: leagueSettings } = await supabaseAdmin
                .from('league_settings')
                .select('scoring_type, batter_stat_categories, pitcher_stat_categories')
                .eq('league_id', leagueId)
                .single();

            scoringType = leagueSettings?.scoring_type || '';
            batterCategories = Array.isArray(leagueSettings?.batter_stat_categories) ? leagueSettings.batter_stat_categories : [];
            pitcherCategories = Array.isArray(leagueSettings?.pitcher_stat_categories) ? leagueSettings.pitcher_stat_categories : [];

            if (scoringType === FANTASY_POINTS_SCORING_TYPE) {
                const { data: weightRows } = await supabaseAdmin
                    .from('league_stat_category_weights')
                    .select('category_type, category_name, weight')
                    .eq('league_id', leagueId);
                categoryWeights = buildCategoryWeights(weightRows);
            }
        }

        const withFantasyPoints = (games, categoryType) => {
            if (scoringType !== FANTASY_POINTS_SCORING_TYPE || !Array.isArray(games)) {
                return games;
            }
            const categories = categoryType === 'pitcher' ? pitcherCategories : batterCategories;
            const weights = categoryType === 'pitcher' ? categoryWeights.pitcher : categoryWeights.batter;
            return games.map((g) => ({
                ...g,
                FP: g.has_stats === false ? '-' : calculateFantasyPoints(g, categories, weights),
            }));
        };

        const today = new Date().toISOString().split('T')[0];
        debugLog('[Recent Games] today (UTC):', today, '| Now ISO:', new Date().toISOString());

        // 球員自己的賽程：轉過隊的球員，每一段只看「那段期間那支球隊」的比賽（生效日前後各用各的球隊）。
        // 沒有轉隊紀錄就是 team 參數那一支。
        const teamHistory = await getTeamHistory();
        const segments = teamSegments(teamHistory, playerId, team);
        const teamOfGame = (date) => teamOn(teamHistory, playerId, date, team);
        const seesTest = await viewerSeesTestData(leagueId); // 模擬賽季的假賽程與假成績只有測試聯盟與管理員看得到
        const playerGames = async ({ select, lte, gt, dates, ascending = false, limit = 50, notPostponed = false }) => {
            const parts = await Promise.all(segments.map(async (seg) => {
                let q = supabaseAdmin.from('cpbl_schedule').select(select)
                    .or(`home.eq.${seg.team},away.eq.${seg.team}`)
                    .eq('major_game', true);
                if (seg.from) q = q.gte('date', seg.from);
                if (seg.to) q = q.lte('date', seg.to);
                if (lte) q = q.lte('date', lte);
                if (gt) q = q.gt('date', gt);
                if (dates) q = q.in('date', dates);
                if (notPostponed) q = q.or('is_postponed.is.null,is_postponed.eq.false');
                if (!seesTest) q = withoutSimSchedule(q);
                const { data, error } = await q.order('date', { ascending }).limit(limit);
                if (error) throw error;
                return (data || []).map((g) => ({ ...g, __team: seg.team }));
            }));
            return parts.flat().sort((a, b) => (ascending ? (a.date < b.date ? -1 : 1) : (a.date < b.date ? 1 : -1))).slice(0, limit);
        };

        // If pitcher: get last 8 games from pitching_stats
        if (type === 'pitcher') {
            const TARGET_GAMES = 8;

            // First get pitcher's recent games
            let pq = supabaseAdmin
                .from('pitching_stats')
                .select('game_date, innings_pitched, batters_faced, pitches_thrown, hits_allowed, home_runs_allowed, walks, ibb, hbp, strikeouts, wild_pitches, balks, runs_allowed, earned_runs, errors, era, whip, record, position, complete_game, is_major')
                .eq('player_id', playerId)
                .eq('is_major', true);
            if (!seesTest) pq = withoutSimStats(pq);
            const { data: pitchingGames, error: pitchingError } = await pq
                .order('game_date', { ascending: false })
                .limit(TARGET_GAMES);

            if (pitchingError) {
                console.error('[Recent Games API] Pitching Error:', pitchingError);
                return NextResponse.json({ success: false, error: friendlyError(pitchingError) }, { status: 500 });
            }

            let enrichedPitchingGames = [];
            const existingDates = new Set();

            // Process existing pitching stats
            if (pitchingGames && pitchingGames.length > 0 && segments.length > 0) {
                const gameDates = pitchingGames.map(g => g.game_date);
                gameDates.forEach(d => existingDates.add(d));

                const scheduleData = await playerGames({ select: 'date, home, away', dates: gameDates });

                const scheduleMap = {};
                (scheduleData || []).forEach(s => {
                    scheduleMap[s.date] = { opponent: s.home === s.__team ? s.away : s.home, is_home: s.home === s.__team };
                });

                enrichedPitchingGames = pitchingGames.map(g => {
                    const derived = calcPitchingStats(g);
                    const schedInfo = scheduleMap[g.game_date] || { opponent: '-', is_home: false };
                    debugLog(`[Recent Games] Pitcher game: ${g.game_date} | IP: ${g.innings_pitched} | vs ${schedInfo.opponent}`);
                    return {
                        game_date: g.game_date,
                        opponent: schedInfo.opponent,
                        is_home: schedInfo.is_home,
                        has_stats: true,
                        IP: g.innings_pitched,
                        H: g.hits_allowed,
                        R: g.runs_allowed,
                        ER: g.earned_runs,
                        BB: g.walks,
                        K: g.strikeouts,
                        HR: g.home_runs_allowed,
                        HBP: g.hbp,
                        IBB: g.ibb,
                        WP: g.wild_pitches,
                        BK: g.balks,
                        TBF: g.batters_faced,
                        PC: g.pitches_thrown,
                        ...derived
                    };
                });
            }

            // If not enough games, fill with team's upcoming schedule
            if (segments.length > 0 && enrichedPitchingGames.length < TARGET_GAMES) {
                const neededGames = TARGET_GAMES - enrichedPitchingGames.length;

                const futureGames = await playerGames({ select: 'date, home, away', gt: today, ascending: true, limit: neededGames });

                if (futureGames && futureGames.length > 0) {
                    const futureEnriched = futureGames.map(fg => ({
                        game_date: fg.date,
                        opponent: fg.home === fg.__team ? fg.away : fg.home,
                        is_home: fg.home === fg.__team,
                        has_stats: false,
                        is_future: true,
                        IP: '-', APP: '-', GS: '-', RAPP: '-', H: '-', R: '-', ER: '-', BB: '-', K: '-', HR: '-',
                        HBP: '-', IBB: '-', WP: '-', BK: '-', TBF: '-', PC: '-',
                        OUT: '-', ERA: '-', WHIP: '-', 'WIN%': '-', 'K/9': '-', 'BB/9': '-', 'H/9': '-', 'K/BB': '-', 'OBPA': '-',
                        W: '-', L: '-', RW: '-', RL: '-', SV: '-', HLD: '-', 'SV+HLD': '-', QS: '-', PG: '-', SHO: '-', NH: '-', CG: '-'
                    }));
                    enrichedPitchingGames = [...enrichedPitchingGames, ...futureEnriched];
                }
            }

            return NextResponse.json({
                success: true,
                type: 'pitcher',
                games: withFantasyPoints(enrichedPitchingGames, 'pitcher')
            });
        }

        // If batter: need to get team's last 10 game dates, then fetch batting stats for those dates
        if (segments.length === 0) {
            return NextResponse.json({ success: false, error: '打者必須指定球隊' }, { status: 400 });
        }

        const TARGET_GAMES = 10;

        // Step 1: 球員自己的最近比賽（轉過隊就把各段球隊的比賽合併，依日期取最近 10 場）
        let pastGames;
        try {
            pastGames = await playerGames({ select: 'date, home, away, is_postponed', lte: today, notPostponed: true, limit: TARGET_GAMES });
        } catch (pastError) {
            console.error('[Recent Games API] Schedule Error:', pastError);
            return NextResponse.json({ success: false, error: friendlyError(pastError) }, { status: 500 });
        }

        let allScheduleGames = pastGames || [];

        // If not enough past games, fill with future games
        if (allScheduleGames.length < TARGET_GAMES) {
            const neededGames = TARGET_GAMES - allScheduleGames.length;

            const futureGames = await playerGames({ select: 'date, home, away', gt: today, ascending: true, limit: neededGames });

            if (futureGames && futureGames.length > 0) {
                // Mark future games
                const markedFutureGames = futureGames.map(fg => ({ ...fg, is_future: true }));
                allScheduleGames = [...allScheduleGames, ...markedFutureGames];
            }
        }

        if (allScheduleGames.length === 0) {
            return NextResponse.json({
                success: true,
                type: 'batter',
                games: []
            });
        }

        // Step 2: Get batting stats for ALL game dates (past + future with possible test data)
        const allGameDates = allScheduleGames.map(g => g.date);
        const futureGameDates = allScheduleGames.filter(g => g.is_future).map(g => g.date);

        debugLog('[Recent Games] Batter | player_id:', playerId, '| team:', team);
        debugLog('[Recent Games] Total schedule games:', allScheduleGames.length);
        debugLog('[Recent Games] All game dates:', allGameDates);
        debugLog('[Recent Games] Future game dates:', futureGameDates);

        let battingMap = {};
        if (allGameDates.length > 0) {
            let bq = supabaseAdmin
                .from('batting_stats')
                .select('game_date, at_bats, hits, rbis, runs, home_runs, stolen_bases, walks, strikeouts, double_plays, sacrifice_flies, hbp, is_major, caught_stealing, doubles, triples, avg, errors, sacrifice_bunts, ibb')
                .eq('player_id', playerId)
                .eq('is_major', true)
                .in('game_date', allGameDates);
            if (!seesTest) bq = withoutSimStats(bq);
            const { data: battingGames, error: battingError } = await bq
                .order('game_date', { ascending: false });

            if (battingError) {
                console.error('[Recent Games API] Batting Error:', battingError);
                return NextResponse.json({ success: false, error: friendlyError(battingError) }, { status: 500 });
            }

            (battingGames || []).forEach(g => {
                battingMap[g.game_date] = g;
            });

            debugLog('[Recent Games] Batting stats found for dates:', Object.keys(battingMap));
            debugLog('[Recent Games] Dates WITHOUT stats:', allGameDates.filter(d => !battingMap[d]));
        }

        // 沒有數據的過去比賽：球隊當天是否已登錄（只對目前是一軍的球員判斷）
        // 那一天球員在一軍還是二軍：看升降紀錄（一軍期間沒上場 → 未上場；二軍期間 → 標示二軍）
        const registeredByDate = {};
        const statusByDate = {};
        let isMajorPlayer = false; // 完全沒有升降紀錄時才用的舊猜法
        const missingDates = allScheduleGames.filter(g => !g.is_future && !battingMap[g.date]).map(g => g.date);
        if (missingDates.length > 0) {
            try {
                const uniqueMissing = [...new Set(missingDates)];
                const statusRows = await getPlayerStatusRows(playerId, uniqueMissing.map(yearOf));
                uniqueMissing.forEach((d) => { statusByDate[d] = statusOn(statusRows, d); });
                if (statusRows.length === 0) {
                    const { data: st } = await supabaseAdmin.from('real_life_player_status').select('status').eq('player_id', playerId).maybeSingle();
                    // 目前是一軍，或最近這幾場一軍有出賽過（球季末被降二軍的球員也算）
                    isMajorPlayer = st?.status === 'MAJOR' || Object.keys(battingMap).length > 0;
                }
                const needRegistered = uniqueMissing.filter((d) => statusByDate[d] === 'MAJOR' || statusByDate[d] === 'MINOR' || (statusByDate[d] == null && isMajorPlayer));
                await Promise.all(needRegistered.map(async (d) => { registeredByDate[d] = await getRegisteredTeams(d); }));
            } catch (e) {
                console.error('[Recent Games] DNP check failed:', e);
            }
        }

        // Build enriched games
        const enrichedGames = allScheduleGames.map(sg => {
            const gameTeam = sg.__team || teamOfGame(sg.date); // 球員「那一天」所屬的球隊
            const opponent = sg.home === gameTeam ? sg.away : sg.home;
            const is_home = sg.home === gameTeam;

            // Future game - check if stats exist anyway (test data)
            if (sg.is_future) {
                const b = battingMap[sg.date];
                if (b) {
                    debugLog(`[Recent Games] FUTURE game ${sg.date} vs ${opponent} → HAS data!`);
                    const derived = calcBattingStats(b);
                    return {
                        game_date: sg.date,
                        opponent,
                        is_home,
                        has_stats: true,
                        is_future: true,
                        AB: b.at_bats ?? 0,
                        H: b.hits ?? 0,
                        R: b.runs ?? 0,
                        RBI: b.rbis ?? 0,
                        HR: b.home_runs ?? 0,
                        SB: b.stolen_bases ?? 0,
                        BB: b.walks ?? 0,
                        K: b.strikeouts ?? 0,
                        CS: b.caught_stealing ?? 0,
                        '2B': b.doubles ?? 0,
                        '3B': b.triples ?? 0,
                        E: b.errors ?? 0,
                        SF: b.sacrifice_flies ?? 0,
                        SH: b.sacrifice_bunts ?? 0,
                        HBP: b.hbp ?? 0,
                        GIDP: b.double_plays ?? 0,
                        IBB: b.ibb ?? 0,
                        ...derived
                    };
                }
                debugLog(`[Recent Games] FUTURE game: ${sg.date} vs ${opponent} → no data, all dashes`);
                return {
                    game_date: sg.date,
                    opponent,
                    is_home,
                    has_stats: false,
                    is_future: true,
                    GP: '-', AB: '-', H: '-', R: '-', RBI: '-', HR: '-', SB: '-', BB: '-', K: '-',
                    CS: '-', '2B': '-', '3B': '-', '1B': '-', CYC: '-', XBH: '-', TB: '-', PA: '-',
                    AVG: '-', OBP: '-', SLG: '-', OPS: '-', E: '-', SF: '-', SH: '-',
                    HBP: '-', GIDP: '-', IBB: '-'
                };
            }

            const b = battingMap[sg.date];

            if (!b) {
                debugLog(`[Recent Games] PAST game ${sg.date} vs ${opponent} → NO batting data (player did not play)`);
                const stOn = statusByDate[sg.date];
                const registered = registeredByDate[sg.date]?.has(gameTeam) === true;
                return {
                    game_date: sg.date,
                    opponent,
                    is_home,
                    has_stats: false,
                    // 一軍期間、球隊已登錄那天的比賽，球員卻沒有數據 → 前端顯示「未上場」
                    did_not_play: (stOn == null ? isMajorPlayer : stOn === 'MAJOR') && registered,
                    // 二軍期間（球隊已登錄那天的比賽）→ 前端顯示「二軍」
                    in_minor: stOn === 'MINOR' && registered,
                    GP: '-', AB: '-', H: '-', R: '-', RBI: '-', HR: '-', SB: '-', BB: '-', K: '-',
                    CS: '-', '2B': '-', '3B': '-', '1B': '-', CYC: '-', XBH: '-', TB: '-', PA: '-',
                    AVG: '-', OBP: '-', SLG: '-', OPS: '-', E: '-', SF: '-', SH: '-',
                    HBP: '-', GIDP: '-', IBB: '-'
                };
            }

            const derived = calcBattingStats(b);
            return {
                game_date: sg.date,
                opponent,
                is_home,
                has_stats: true,
                AB: b.at_bats ?? 0,
                H: b.hits ?? 0,
                R: b.runs ?? 0,
                RBI: b.rbis ?? 0,
                HR: b.home_runs ?? 0,
                SB: b.stolen_bases ?? 0,
                BB: b.walks ?? 0,
                K: b.strikeouts ?? 0,
                CS: b.caught_stealing ?? 0,
                '2B': b.doubles ?? 0,
                '3B': b.triples ?? 0,
                E: b.errors ?? 0,
                SF: b.sacrifice_flies ?? 0,
                SH: b.sacrifice_bunts ?? 0,
                HBP: b.hbp ?? 0,
                GIDP: b.double_plays ?? 0,
                IBB: b.ibb ?? 0,
                ...derived
            };
        });

        return NextResponse.json({
            success: true,
            type: 'batter',
            games: withFantasyPoints(enrichedGames, 'batter')
        });

    } catch (error) {
        console.error('[Recent Games API] Server Error:', error);
        return NextResponse.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
    }
}
