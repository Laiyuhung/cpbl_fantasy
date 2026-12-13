import supabase from '@/lib/server/supabaseAdmin';
import { requireLeagueMember } from '@/lib/server/auth';
import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/server/supabaseAdmin';
import { DRAFT_STAT_WINDOW } from '@/lib/shared/draftConfig';
import { friendlyError } from '@/lib/shared/apiError'
import { withTiming } from '@/lib/server/handler'


// 選秀的「推進」（開始選秀、設時限、時限到了自動選秀）優先交給資料庫的 draft_tick_league：
// 排程每 10 秒也會跑同一支函式，所以沒人在線時選秀也會前進（見 supabase/migrations/20261118_*.sql）。
// 這裡每次有人讀取狀態時順便呼叫一次，並標記「選秀室有人」。
// 如果資料庫還沒套用那份 migration（函式不存在），就回傳 ok:false，改走下面舊的 JavaScript 流程。
async function runDraftTick(leagueId) {
    try {
        const { data, error } = await supabaseAdmin.rpc('draft_tick_league', { p_league_id: leagueId, p_engage: true });
        if (error) return { ok: false, error };
        return { ok: true, result: data };
    } catch (error) {
        return { ok: false, error };
    }
}

// Helper: Pick Best Ranked Available Player
async function getBestRankedAvailablePlayer(leagueId, excludePlayerIds = [], requestUrl = null) {
    const { data: taken } = await supabase
        .from('draft_picks')
        .select('player_id')
        .eq('league_id', leagueId)
        .not('player_id', 'is', null);

    const takenIds = taken ? taken.map(p => p.player_id) : [];
    const allExcluded = new Set([...takenIds, ...excludePlayerIds]);

    const { data: allPlayers } = await supabase
        .from('player_list')
        .select('player_id')
        .eq('available', true);

    const validPlayers = allPlayers?.filter(p => !allExcluded.has(p.player_id)) || [];
    if (validPlayers.length === 0) return null;
    const validPlayerIdSet = new Set(validPlayers.map(p => p.player_id));

    // To get the best ranked player, we fetch the dynamic rankings for this league
    // Need absolute URL for fetch inside server action if URL is provided
    try {
        const windowQuery = `?time_window=${encodeURIComponent(DRAFT_STAT_WINDOW)}`;
        let rankingsUrl = `${process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000'}/api/league/${leagueId}/rankings${windowQuery}`;
        if (requestUrl) {
            const parsedUrl = new URL(requestUrl);
            rankingsUrl = `${parsedUrl.origin}/api/league/${leagueId}/rankings${windowQuery}`;
        }

        const res = await fetch(rankingsUrl, { cache: 'no-store', signal: AbortSignal.timeout(3000) });
        const data = await res.json();

        if (data.success && data.rankings && data.rankings.length > 0) {
            // Rankings is sorted by rank ascending (1st is index 0)
            const rankedIds = data.rankings.map(r => r.player_id);

            // Find the first valid player in the sorted rankings list
            for (const pid of rankedIds) {
                if (validPlayerIdSet.has(pid)) return pid;
            }
        }
    } catch (e) {
        console.error('[Draft AutoPick] Failed to fetch rankings for fallback, using random fallback', e);
    }

    // Ultimate fallback if rankings fetch fails or no valid players were in the ranking list
    const randomIndex = Math.floor(Math.random() * validPlayers.length);
    return validPlayers[randomIndex].player_id;
}

async function handleGet(request, { params }) {
    const { leagueId } = await params;
    const { errorResponse: authError } = await requireLeagueMember(leagueId);
    if (authError) return authError;

    try {
        // 1. Fetch core state in parallel
        const [statusRes, settingsRes, totalRes, remainingRes] = await Promise.all([
            supabase
                .from('league_statuses')
                .select('status')
                .eq('league_id', leagueId)
                .maybeSingle(),
            supabase
                .from('league_settings')
                .select('live_draft_time, live_draft_pick_time, foreigner_active_limit')
                .eq('league_id', leagueId)
                .single(),
            supabase
                .from('draft_picks')
                .select('*', { count: 'exact', head: true })
                .eq('league_id', leagueId),
            supabase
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
            let sqlEngine = false; // true = 由資料庫負責推進；false = 資料庫函式還沒建立，走舊流程
            if (startTime && now >= startTime) {
                const tick = await runDraftTick(leagueId);
                if (tick.ok) {
                    sqlEngine = true;
                    if (leagueStatus === 'pre-draft') leagueStatus = 'drafting now';
                }
                // Time arrived! Ensure status is 'drafting now'
                if (!sqlEngine && leagueStatus !== 'drafting now') {
                    console.log('[DraftState] Time arrived. Switching to "drafting now"...');
                    await supabase.from('league_statuses').update({ status: 'drafting now' }).eq('league_id', leagueId);
                    leagueStatus = 'drafting now';
                }
            } else {
                // Time NOT arrived yet — always treat as pre-draft
                // Fetch "taken" picks (usually empty in pre-draft, but robust to check)
                const [picksRes, nextPicksRes] = await Promise.all([
                    supabase
                        .from('draft_picks')
                        .select('pick_id, pick_number, round_number, player_id, manager_id, picked_at, player:player_list(name, team, batter_or_pitcher, identity, original_name)')
                        .eq('league_id', leagueId)
                        .filter('player_id', 'not.is', null)
                        .order('pick_number', { ascending: true }),
                    supabase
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
                        supabase.from('v_batter_positions').select('player_id, position_list').in('player_id', playerIds),
                        supabase.from('v_pitcher_positions').select('player_id, position_list').in('player_id', playerIds)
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
            let { data: currentPicks } = await supabase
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
                const pt = (settings?.live_draft_pick_time || '').toLowerCase();
                const secs = pt.includes('minute') ? parseInt(pt) * 60 : pt.includes('second') ? parseInt(pt) : 60;
                const expected = new Date(startTime.getTime() + ((Number.isFinite(secs) ? secs : 60) + 10) * 1000);
                const stored = currentPick.deadline ? new Date(currentPick.deadline) : null;
                if (!stored || Math.abs(stored.getTime() - expected.getTime()) > 2000) {
                    const { error: fixErr } = await supabase
                        .from('draft_picks')
                        .update({ deadline: expected.toISOString() })
                        .eq('pick_id', currentPick.pick_id)
                        .is('player_id', null);
                    if (!fixErr) currentPick.deadline = expected.toISOString();
                }
            }

            // ── 以下是舊的 JavaScript 流程（資料庫函式不存在時的備援）──
            if (!sqlEngine) {
            // Get Pick Duration
            let duration = 60; // Default
            if (settings?.live_draft_pick_time) {
                const timeStr = settings.live_draft_pick_time.toLowerCase();
                if (timeStr.includes('minute')) {
                    // "1 Minute", "2 Minutes", "3 Minutes" -> 1, 2, 3 * 60
                    duration = parseInt(timeStr) * 60;
                } else if (timeStr.includes('second')) {
                    // "30 Seconds" -> 30
                    duration = parseInt(timeStr);
                }
            }
            duration += 10;

            // Init Deadline if needed
            if (!currentPick.deadline) {
                // Calculate deadline from previous pick's picked_at time
                let baseTime = now;

                // Find the most recent completed pick
                const { data: lastPick } = await supabase
                    .from('draft_picks')
                    .select('picked_at, pick_number, player_id')
                    .eq('league_id', leagueId)
                    .not('player_id', 'is', null)
                    .order('pick_number', { ascending: false })
                    .limit(1)
                    .single();

                if (lastPick?.picked_at) {
                    baseTime = new Date(lastPick.picked_at).getTime();
                    console.log('[Deadline Calc] Previous Pick:', {
                        pickNumber: lastPick.pick_number,
                        pickedAt: lastPick.picked_at,
                        baseTime: new Date(baseTime).toISOString()
                    });
                } else {
                    console.log('[Deadline Calc] No previous pick found, using server time');
                }

                const nextDeadline = new Date(baseTime + duration * 1000);
                const diff = Math.floor((nextDeadline.getTime() - now) / 1000);

                console.log('[Deadline Calc] Calculation:', {
                    previousPickTime: lastPick?.picked_at || 'N/A',
                    nowTime: new Date(now).toISOString(),
                    duration: `${duration}s`,
                    calculatedDeadline: nextDeadline.toISOString(),
                    diff: `${diff}s`
                });
                const { data: updated, error: updateError } = await supabase
                    .from('draft_picks')
                    .update({ deadline: nextDeadline.toISOString() })
                    .eq('pick_id', currentPick.pick_id)
                    .select()
                    .single();

                if (updateError) {
                    console.error('[Draft] Failed to update deadline:', updateError);
                }

                if (updated) {
                    currentPick = updated;
                } else {
                    // Fallback: Force local update so UI receives the deadline even if DB read-back failed
                    currentPick.deadline = nextDeadline.toISOString();
                }
            }
            // Expired -> AUTO PICK
            else if (new Date(currentPick.deadline) < now) {
                console.log(`[Draft] Pick ${currentPick.pick_number} expired. Auto-picking...`);

                // 0. Check Foreigner Limit Status for this Manager
                const foreignerLimit = settings?.foreigner_active_limit;
                let excludeForeigners = false;
                let foreignIds = new Set();

                if (foreignerLimit !== null && foreignerLimit !== undefined) {
                    // Count current foreigners for this manager
                    const { data: myPicks } = await supabase
                        .from('draft_picks')
                        .select('player_id, player:player_list(identity)')
                        .eq('league_id', leagueId)
                        .eq('manager_id', currentPick.manager_id)
                        .not('player_id', 'is', null);

                    const myForeignerCount = myPicks?.filter(p => {
                        const id = (p.player?.identity || '').toLowerCase();
                        return id === 'foreigner' || id === 'f';
                    }).length || 0;

                    if (myForeignerCount >= foreignerLimit) {
                        excludeForeigners = true;
                        // Fetch all foreign player IDs to exclude
                        // Or just filter checks dynamically.
                        // For random fallback we need IDs if we want to update the helper efficiently,
                        // or better: update helper to filter by property too? 
                        // Actually, easiest is to fetch all foreign IDs once if needed.
                        const { data: fPlayers } = await supabase
                            .from('player_list')
                            .select('player_id')
                            .or('identity.ilike.foreigner,identity.ilike.f');

                        fPlayers?.forEach(fp => foreignIds.add(fp.player_id));
                    }
                }

                // 1. Check Draft Queue
                const { data: queueItems } = await supabase
                    .from('draft_queues')
                    .select('player_id, queue_id, player:player_list(identity)')
                    .eq('league_id', leagueId)
                    .eq('manager_id', currentPick.manager_id)
                    .order('rank_order', { ascending: true });

                let pickedPlayerId = null;
                let usedQueueId = null;

                if (queueItems && queueItems.length > 0) {
                    const { data: taken } = await supabase
                        .from('draft_picks')
                        .select('player_id')
                        .eq('league_id', leagueId)
                        .not('player_id', 'is', null);
                    const takenSet = new Set(taken?.map(p => p.player_id) || []);

                    for (const item of queueItems) {
                        // Skip if taken
                        if (takenSet.has(item.player_id)) continue;

                        // Skip if foreigner limit reached and player is foreigner
                        if (excludeForeigners) {
                            const pIdentity = (item.player?.identity || '').toLowerCase();
                            if (pIdentity === 'foreigner' || pIdentity === 'f') {
                                console.log(`[Draft] Skipping queued foreigner ${item.player_id} due to limit.`);
                                continue;
                            }
                        }

                        pickedPlayerId = item.player_id;
                        usedQueueId = item.queue_id;
                        console.log(`[Draft] Picking from Queue: ${pickedPlayerId}`);
                        break;
                    }
                }

                // 2. Ranking Fallback
                if (!pickedPlayerId) {
                    const exclusions = excludeForeigners ? Array.from(foreignIds) : [];
                    pickedPlayerId = await getBestRankedAvailablePlayer(leagueId, exclusions, request.url);
                }

                if (pickedPlayerId) {
                    // Use optimistic locking: only update if player_id is still NULL
                    // This prevents race conditions when multiple requests try to auto-pick
                    const { data: updateResult, error: updateError } = await supabase
                        .from('draft_picks')
                        .update({
                            player_id: pickedPlayerId,
                            is_auto_picked: true,
                            picked_at: now.toISOString()
                        })
                        .eq('pick_id', currentPick.pick_id)
                        .is('player_id', null)  // Critical: only update if still NULL
                        .select();

                    // Check if update was successful (row was actually updated)
                    if (updateError || !updateResult || updateResult.length === 0) {
                        console.log(`[Draft] Pick ${currentPick.pick_number} already picked by another request. Skipping.`);
                        // Another request already handled this pick, just continue
                        // Re-fetch current state
                        const { data: refreshPicks } = await supabase
                            .from('draft_picks')
                            .select('*')
                            .eq('league_id', leagueId)
                            .is('player_id', null)
                            .order('pick_number', { ascending: true })
                            .limit(1);

                        if (refreshPicks && refreshPicks.length > 0) {
                            currentPick = refreshPicks[0];
                        }
                    } else {
                        console.log(`[Draft] Successfully auto-picked player ${pickedPlayerId} for pick ${currentPick.pick_number}`);

                        if (usedQueueId) await supabase.from('draft_queues').delete().eq('queue_id', usedQueueId);

                        // Fetch next immediately to update return
                        const { data: nextPicks } = await supabase
                            .from('draft_picks')
                            .select('*')
                            .eq('league_id', leagueId)
                            .is('player_id', null)
                            .order('pick_number', { ascending: true })
                            .limit(1);

                        if (nextPicks && nextPicks.length > 0) {
                            currentPick = nextPicks[0];
                            const nextDeadline = new Date(now.getTime() + duration * 1000);
                            const { data: nextUpdated, error: nextUpError } = await supabase
                                .from('draft_picks')
                                .update({ deadline: nextDeadline.toISOString() })
                                .eq('pick_id', currentPick.pick_id)
                                .select()
                                .single();

                            if (nextUpError) console.error('AutoPick Deadline Error:', nextUpError);

                            if (nextUpdated) {
                                currentPick = nextUpdated;
                            } else {
                                currentPick.deadline = nextDeadline.toISOString();
                            }
                        } else {
                            // Finished just now
                            console.log('[DraftState] Last pick made. Finished.');
                            // await supabase.from('league_statuses').update({ status: 'post-draft & pre-season' }).eq('league_id', leagueId);
                            return NextResponse.json({ success: true, status: 'completed' });
                        }
                    }
                }
            }

            }

            // Return Active State
            const [picksRes, nextPicksRes] = await Promise.all([
                supabase
                    .from('draft_picks')
                    .select('pick_id, pick_number, round_number, player_id, manager_id, picked_at, player:player_list(name, team, batter_or_pitcher, identity, original_name)')
                    .eq('league_id', leagueId)
                    .filter('player_id', 'not.is', null)
                    .order('pick_number', { ascending: true }),
                supabase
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
                    supabase.from('v_batter_positions').select('player_id, position_list').in('player_id', playerIds),
                    supabase.from('v_pitcher_positions').select('player_id, position_list').in('player_id', playerIds)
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
                foreignerActiveLimit: settings?.foreigner_active_limit
            });
        }

        // CASE C: Total > 0 but Remaining == 0 -> Finished
        if (remainingPicks === 0 && totalPicks > 0) {
            if (leagueStatus !== 'post-draft & pre-season' && leagueStatus !== 'in-season') {
                console.log('[DraftState] All picks done. Updating to post-draft & pre-season.');
                // await supabase.from('league_statuses').update({ status: 'post-draft & pre-season' }).eq('league_id', leagueId);
            }

            const { data: picks } = await supabase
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
                    supabase.from('v_batter_positions').select('player_id, position_list').in('player_id', playerIds),
                    supabase.from('v_pitcher_positions').select('player_id, position_list').in('player_id', playerIds)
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
