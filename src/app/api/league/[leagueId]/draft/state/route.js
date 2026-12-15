import { requireLeagueMember } from '@/lib/server/auth';
import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { draftPickDurationSeconds } from '@/lib/shared/draftConfig';
import { friendlyError } from '@/lib/shared/apiError'
import { withTiming } from '@/lib/server/handler'


// 選秀的「推進」（開始選秀、設時限、時限到了自動選秀）優先交給資料庫的 draft_tick_league：
// 排程每 10 秒也會跑同一支函式，所以沒人在線時選秀也會前進（見 supabase/migrations/20261118_*.sql）。
// 這裡每次有人讀取狀態時順便呼叫一次，並標記「選秀室有人」。
// 呼叫失敗時回傳 ok:false，呼叫端只回傳唯讀狀態（不再有 JavaScript 備援引擎，避免與資料庫引擎同時推進）。
async function runDraftTick(leagueId) {
    try {
        const { data, error } = await supabaseAdmin.rpc('draft_tick_league', { p_league_id: leagueId, p_engage: true });
        if (error) return { ok: false, error };
        return { ok: true, result: data };
    } catch (error) {
        return { ok: false, error };
    }
}

async function handleGet(request, { params }) {
    const { leagueId } = await params;
    const { errorResponse: authError } = await requireLeagueMember(leagueId);
    if (authError) return authError;

    try {
        // 1. Fetch core state in parallel
        const [statusRes, settingsRes, totalRes, remainingRes] = await Promise.all([
            supabaseAdmin
                .from('league_statuses')
                .select('status')
                .eq('league_id', leagueId)
                .maybeSingle(),
            supabaseAdmin
                .from('league_settings')
                .select('live_draft_time, live_draft_pick_time, foreigner_active_limit')
                .eq('league_id', leagueId)
                .single(),
            supabaseAdmin
                .from('draft_picks')
                .select('*', { count: 'exact', head: true })
                .eq('league_id', leagueId),
            supabaseAdmin
                .from('draft_picks')
                .select('*', { count: 'exact', head: true })
                .eq('league_id', leagueId)
                .is('player_id', null)
        ]);

        const { data: statusData } = statusRes;
        const { data: settings } = settingsRes;

        let leagueStatus = statusData?.status;
        const now = new Date();
        const startTime = settings?.live_draft_time ? new Date(settings.live_draft_time) : null;

        // 2. Pick counts
        const totalPicks = totalRes.count || 0;
        const remainingPicks = remainingRes.count || 0;

        // 3. Logic Determination

        // CASE A: No picks generated yet
        if (totalPicks === 0) {
            return NextResponse.json({ success: true,
                status: 'pre-draft',
                message: '尚未產生選秀順序',
                startTime: settings?.live_draft_time || null,
                serverTime: now.toISOString()
            });
        }

        // CASE B: Picks exist, some remaining
        if (remainingPicks > 0) {

            // Check if we should START the draft
            let warning = null;
            if (startTime && now >= startTime) {
                // 推進只交給資料庫（draft_tick_league）。呼叫失敗（逾時、鎖等待、網路）時不另外寫入，
                // 只回傳目前的唯讀狀態並附警告，排程每 10 秒會再推進一次。
                const tick = await runDraftTick(leagueId);
                if (!tick.ok) {
                    console.error('[DraftState] draft_tick_league failed; returning read-only state', tick.error);
                    warning = '選秀進度更新暫時失敗，畫面為目前資料庫中的狀態，稍後會自動更新';
                }
            } else {
                // Time NOT arrived yet — always treat as pre-draft
                // Fetch "taken" picks (usually empty in pre-draft, but robust to check)
                const [picksRes, nextPicksRes] = await Promise.all([
                    supabaseAdmin
                        .from('draft_picks')
                        .select('pick_id, pick_number, round_number, player_id, manager_id, picked_at, player:player_list(name, team, batter_or_pitcher, identity, original_name)')
                        .eq('league_id', leagueId)
                        .filter('player_id', 'not.is', null)
                        .order('pick_number', { ascending: true }),
                    supabaseAdmin
                        .from('draft_picks')
                        .select('pick_id, pick_number, round_number, manager_id')
                        .eq('league_id', leagueId)
                        .is('player_id', null)
                        .order('pick_number', { ascending: true })
                ]);

                const { data: picks } = picksRes;
                const { data: nextPicks } = nextPicksRes;

                if (picks && picks.length > 0) {
                    const playerIds = picks.map(p => p.player_id).filter(Boolean);

                    const [batterPosRes, pitcherPosRes] = await Promise.all([
                        supabaseAdmin.from('v_batter_positions').select('player_id, position_list').in('player_id', playerIds),
                        supabaseAdmin.from('v_pitcher_positions').select('player_id, position_list').in('player_id', playerIds)
                    ]);

                    const posMap = {};
                    if (batterPosRes.data) batterPosRes.data.forEach(b => posMap[b.player_id] = b.position_list);
                    if (pitcherPosRes.data) pitcherPosRes.data.forEach(p => posMap[p.player_id] = p.position_list);

                    for (const pick of picks) {
                        if (pick.player && posMap[pick.player_id]) {
                            pick.player.position_list = posMap[pick.player_id];
                        }
                    }
                }

                return NextResponse.json({ success: true,
                    status: 'pre-draft',
                    startTime: settings?.live_draft_time,
                    serverTime: now.toISOString(),
                    remainingPicks,
                    picks: picks || [],
                    nextPicks: nextPicks || [],
                    foreignerActiveLimit: settings?.foreigner_active_limit
                });
            }

            // If we are here, we are active

            // Fetch Current Pick Logic
            const { data: currentPicks } = await supabaseAdmin
                .from('draft_picks')
                .select('*')
                .eq('league_id', leagueId)
                .is('player_id', null)
                .order('pick_number', { ascending: true })
                .limit(1);

            let currentPick = currentPicks?.[0];

            if (!currentPick) {
                console.warn('[DraftState] Remaining > 0 but currentPick not found?');
                return NextResponse.json({ success: true, status: 'completed' });
            }

            // 第 1 順位的時限一律以「目前的選秀開始時間 + 每順位時間」為準。
            // 順位是在產生選秀順序時就寫入時限的，之後如果選秀時間被改過（例如改設定、排程調整），
            // 舊的時限會留著，倒數就會跳出幾小時甚至幾天。這裡每次都校正，與資料庫函式、舊流程無關。
            if (startTime && totalPicks > 0 && remainingPicks === totalPicks) {
                const expected = new Date(startTime.getTime() + draftPickDurationSeconds(settings?.live_draft_pick_time) * 1000);
                const stored = currentPick.deadline ? new Date(currentPick.deadline) : null;
                if (!stored || Math.abs(stored.getTime() - expected.getTime()) > 2000) {
                    const { error: fixErr } = await supabaseAdmin
                        .from('draft_picks')
                        .update({ deadline: expected.toISOString() })
                        .eq('pick_id', currentPick.pick_id)
                        .is('player_id', null);
                    if (!fixErr) currentPick.deadline = expected.toISOString();
                }
            }

            // Return Active State
            const [picksRes, nextPicksRes] = await Promise.all([
                supabaseAdmin
                    .from('draft_picks')
                    .select('pick_id, pick_number, round_number, player_id, manager_id, picked_at, player:player_list(name, team, batter_or_pitcher, identity, original_name)')
                    .eq('league_id', leagueId)
                    .filter('player_id', 'not.is', null)
                    .order('pick_number', { ascending: true }),
                supabaseAdmin
                    .from('draft_picks')
                    .select('pick_id, pick_number, round_number, manager_id')
                    .eq('league_id', leagueId)
                    .is('player_id', null)
                    .order('pick_number', { ascending: true })
            ]);

            const { data: picks, error: picksError } = picksRes;
            const { data: nextPicks, error: nextPicksError } = nextPicksRes;

            // Optimize: Batch fetch positions
            if (picks && picks.length > 0) {
                const playerIds = picks.map(p => p.player_id).filter(Boolean);

                // Fetch all relevant positions in parallel
                const [batterPosRes, pitcherPosRes] = await Promise.all([
                    supabaseAdmin.from('v_batter_positions').select('player_id, position_list').in('player_id', playerIds),
                    supabaseAdmin.from('v_pitcher_positions').select('player_id, position_list').in('player_id', playerIds)
                ]);

                const batterPos = batterPosRes?.data;
                const pitcherPos = pitcherPosRes?.data;

                const posMap = {};
                if (batterPos) batterPos.forEach(b => posMap[b.player_id] = b.position_list);
                if (pitcherPos) pitcherPos.forEach(p => posMap[p.player_id] = p.position_list);

                for (const pick of picks) {
                    if (pick.player && posMap[pick.player_id]) {
                        pick.player.position_list = posMap[pick.player_id];
                    }
                }
            }

            if (picksError) {
                console.error('[DraftState] Error fetching picks:', picksError);
            }

            if (nextPicksError) {
                console.error('[DraftState] Error fetching nextPicks:', nextPicksError);
            }

            return NextResponse.json({ success: true,
                status: 'active',
                currentPick,
                picks: picks || [],
                nextPicks: nextPicks || [],
                serverTime: now.toISOString(),
                foreignerActiveLimit: settings?.foreigner_active_limit,
                ...(warning ? { warning } : {})
            });
        }

        // CASE C: Total > 0 but Remaining == 0 -> Finished
        if (remainingPicks === 0 && totalPicks > 0) {
            if (leagueStatus !== 'post-draft & pre-season' && leagueStatus !== 'in-season') {
                console.log('[DraftState] All picks done. Updating to post-draft & pre-season.');
                // await supabaseAdmin.from('league_statuses').update({ status: 'post-draft & pre-season' }).eq('league_id', leagueId);
            }

            const { data: picks } = await supabaseAdmin
                .from('draft_picks')
                .select('pick_id, pick_number, round_number, player_id, manager_id, picked_at, player:player_list(name, team, batter_or_pitcher, identity, original_name)')
                .eq('league_id', leagueId)
                .filter('player_id', 'not.is', null)
                .order('pick_number', { ascending: true });

            // Optimize: Batch fetch positions
            if (picks && picks.length > 0) {
                const playerIds = picks.map(p => p.player_id).filter(Boolean);

                // Fetch all relevant positions in parallel
                const [{ data: batterPos }, { data: pitcherPos }] = await Promise.all([
                    supabaseAdmin.from('v_batter_positions').select('player_id, position_list').in('player_id', playerIds),
                    supabaseAdmin.from('v_pitcher_positions').select('player_id, position_list').in('player_id', playerIds)
                ]);

                const posMap = {};
                if (batterPos) batterPos.forEach(b => posMap[b.player_id] = b.position_list);
                if (pitcherPos) pitcherPos.forEach(p => posMap[p.player_id] = p.position_list);

                for (const pick of picks) {
                    if (pick.player && posMap[pick.player_id]) {
                        pick.player.position_list = posMap[pick.player_id];
                    }
                }
            }

            return NextResponse.json({ success: true, status: 'completed', picks: picks || [], foreignerActiveLimit: settings?.foreigner_active_limit });
        }

        return NextResponse.json({ success: true, status: 'unknown', message: '未知狀態' });

    } catch (error) {
        console.error('Draft State Error:', error);
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
}

export const GET = withTiming(handleGet)
