import 'server-only'
// 加人（可附帶丟人）的共用服務（#97）：驗證 → 呼叫資料庫的 add_drop_player 一次交易寫入。
// 原本在 lib/server/rosterTransactions.js（#315 搬進 roster 領域；查表都在 ./repo）。
// add-drop route 與 ownership POST（只加不丟）都走這裡，所以規則只有一份：
//   淘汰隊伍、每週 Add 上限、名單／先發／外籍上限、NA 格位、丟人方式（直接釋出或進 Waiver）、競爭情況（球員剛被別人加走／在 Waiver 中）。
// 回傳 NextResponse（成功：{ success: true, slot }；失敗：{ success: false, error } 加上狀態碼）。
import { NextResponse } from 'next/server';
import { addTaiwanDays, getTaiwanDateString, taiwanToday, taiwanDayStart, taiwanDayEnd } from '@/lib/shared/taiwanDate';
import { checkEliminatedStatus } from '@/lib/server/domains/standings';
import { getNaLimit } from '@/lib/shared/rosterSlots';
import { getTeamHistory, teamOn } from '@/lib/server/playerTeams';
import { friendlyError } from '@/lib/shared/apiError'
import { parseWaiverDays } from '@/lib/shared/waiver'
import { isForeigner } from '@/lib/shared/playerStatus'
import { isUuid } from '@/lib/shared/queryInput'
import { normalizeLeagueSettings } from '@/lib/shared/leagueSettings';
import * as repo from './repo';

// 資料庫在鎖內重新檢查上限、超過時 raise 'limit_exceeded:種類:目前/上限'（整個交易回滾）。轉成和上面檢查一致的訊息；狀態碼用 409：
// 代表「剛剛有其他異動」，前端遇到 409 會重新整理畫面。
const LIMIT_TEXT = {
    total: (a, b) => `球員總數已超過上限（${a}/${b}），請先釋出一位球員`,
    active: (a, b) => `先發人數已超過上限（${a}/${b}）`,
    foreign_total: (a, b) => `外籍球員名單人數已超過上限（${a}/${b}）`,
    foreign_active: (a, b) => `外籍球員先發人數已超過上限（${a}/${b}）`,
    na: (a, b) => `NA 格剛剛被填滿（${a}/${b}），請重新整理後再試`,
    week: (a, b) => `本週異動次數已達上限（${b}/${b}）`,
};
export function limitExceededResponse(error) {
    const m = /^limit_exceeded:(\w+):(\d+)\/(\d+)/.exec(error?.message || '');
    if (!m || !LIMIT_TEXT[m[1]]) return null;
    return NextResponse.json({ success: false, error: LIMIT_TEXT[m[1]](m[2], m[3]) }, { status: 409 });
}

/** 呼叫端要先確認 managerId 是登入者本人、且是這個聯盟的成員。 */
// requestId：冪等鍵（同一個動作逾時／斷線後重送要用同一個 id；已經成功過就回「已完成」，不會再加一次、不會多記 ADD，#382）。
export async function processAddDrop({ leagueId, managerId, addPlayerId, dropPlayerId, requestedSlot, requestId = null }) {
    try {
        if (!managerId || !addPlayerId) {
            return NextResponse.json({ success: false, error: '缺少必要欄位' }, { status: 400 });
        }
        // #271：球員編號格式不對（或根本不存在）是呼叫端的錯，回 400；不要讓資料庫的錯誤變成 500
        if (!isUuid(addPlayerId) || (dropPlayerId && !isUuid(dropPlayerId))) {
            return NextResponse.json({ success: false, error: '找不到這位球員' }, { status: 400 });
        }

        // 冪等重送（提交後回應遺失）：這個 request id 已經成功過 → 直接回「已完成」。
        // 要在所有「依現在的名單／異動次數算」的檢查之前：第一次加完名單可能已滿，重送會被上限檢查擋成 400（資料庫那邊的冪等判斷根本沒機會執行）。
        if (requestId) {
            const { data: done } = await repo.findAddByRequest(leagueId, managerId, addPlayerId, requestId);
            if (done) {
                const { data: pos } = await repo.findRosterPosition(leagueId, managerId, addPlayerId, getTaiwanDateString(new Date()));
                return NextResponse.json({ success: true, slot: pos?.position || requestedSlot || null, replayed: true });
            }
        }

        // Check if manager is eliminated
        const { isEliminated, reason } = await checkEliminatedStatus(leagueId, managerId);
        if (isEliminated) {
            return NextResponse.json({ success: false, error: reason || '這支隊伍已被淘汰' }, { status: 403 });
        }

        // 1. Fetch Settings
        const { data: settings } = await repo.findAddDropSettings(leagueId);

        const rosterConfig = settings?.roster_positions || {};
        const naLimit = getNaLimit(rosterConfig);
        const norm = normalizeLeagueSettings(settings);
        const allowInjuredToInjurySlot = norm.allowInjuredToInjurySlot;

        const waiverDays = parseWaiverDays(settings?.waiver_players_unfreeze_time);

        // --- MAX ACQUISITIONS CHECK ---
        const acq = await repo.acquisitionUsage({
            leagueId, managerIds: [managerId], date: getTaiwanDateString(new Date()),
            maxAcquisitionsPerWeek: settings?.max_acquisitions_per_week,
        });
        // 季前沒有上限；休賽期不在這裡擋（維持原本行為）
        if (acq.window && acq.limit !== Infinity) {
            const count = acq.usage[String(managerId)] || 0;
            if (count >= acq.limit) {
                return NextResponse.json({
                    success: false,
                    error: `本週異動次數已達上限（${count}/${acq.limit}）`
                }, { status: 400 });
            }
        }
        // ------------------------------

        const tradeGroupId = requestId || crypto.randomUUID();

        // 2. Preflight DROP only; actual write happens after ADD succeeds.
        let plannedDrop = null;
        let dropPlayerInfo = null;
        let dropOwnership = null;

        if (dropPlayerId) {
            const dropTime = new Date();
            const taiwanDateStr = getTaiwanDateString(dropTime);

            const { data: dropPlayerData, error: dpError } = await repo.findPlayerTeamName(dropPlayerId);

            if (dpError) throw dpError;
            if (!dropPlayerData) {
                return NextResponse.json({ success: false, error: '找不到要丟棄的球員' }, { status: 400 });
            }
            dropPlayerInfo = dropPlayerData;

            const { data: rosterPos } = await repo.findRosterPosition(leagueId, managerId, dropPlayerId, taiwanDateStr);

            if (rosterPos && !['BN', 'NA'].includes(rosterPos.position)) {
                // 球員「今天」所屬的球隊（轉隊有預約生效日時，生效日前後各用各的）
                const dropTeamToday = teamOn(await getTeamHistory(), dropPlayerId, taiwanDateStr, dropPlayerInfo.team);
                const { data: teamGame } = await repo.findTeamGameTime(leagueId, dropTeamToday, taiwanDateStr);

                if (teamGame && teamGame.time && !teamGame.is_postponed) {
                    const gameTimeUTC = new Date(teamGame.time);
                    const nowUTC = new Date();

                    if (nowUTC >= gameTimeUTC) {
                        return NextResponse.json({
                            success: false,
                            error: `無法釋出 ${dropPlayerInfo.name}：比賽已開打，且他在先發陣容中（${rosterPos.position}）`
                        }, { status: 400 });
                    }
                }
            }

            const { data: fetchedDropOwnership, error: fetchDropError } = await repo.findOwnershipOf(leagueId, managerId, dropPlayerId);

            if (fetchDropError && fetchDropError.code !== 'PGRST116') throw fetchDropError;
            if (!fetchedDropOwnership) {
                return NextResponse.json({ success: false, error: '要釋出的球員不在你的名單裡' }, { status: 400 });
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
        const { data: addPlayer } = await repo.findPlayerRow(addPlayerId);
        if (!addPlayer) {
            return NextResponse.json({ success: false, error: '找不到這位球員' }, { status: 400 });
        }

        const { data: addPlayerStatus } = await repo.findRealLifeStatus(addPlayerId);

        const realStatus = addPlayerStatus?.status || 'Active';

        // Determine Slot: NA or BN
        // Check NA Eligibility
        const isNaEligible = realStatus.toUpperCase() !== 'MAJOR';

        // ------------- NEW ROSTER LIMIT CHECKS -------------
        // Get target date for checking roster limits
        const checkDateStr = taiwanToday();

        let targetRosterSnapshot = [];
        const { data: currentRosterData } = await repo.listRosterIdentities(leagueId, managerId, checkDateStr);

        targetRosterSnapshot = currentRosterData || [];

        // If today has no roster (e.g. pre-season), find the closest future date's snapshot
        if (targetRosterSnapshot.length === 0) {
            const { data: futureDates } = await repo.findNextRosterDate(leagueId, managerId, checkDateStr);

            if (futureDates && futureDates.length > 0) {
                const { data: nextRosterData } = await repo.listRosterIdentities(leagueId, managerId, futureDates[0].game_date);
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
            return NextResponse.json({ success: false, error: `球員總數已超過上限（${projectedRoster.length}/${totalLimit}），請先釋出一位球員` }, { status: 400 });
        }

        // B. Active Roster Limit check
        const activeLimit = Object.entries(rosterConfig)
            .filter(([key]) => !isInactiveOrNA(key))
            .reduce((sum, [_, count]) => sum + parseInt(count || 0), 0);
        
        const activeCount = projectedRoster.filter(p => !isInactiveOrNA(p.position)).length;
        if (activeCount > activeLimit) {
            return NextResponse.json({ success: false, error: `先發人數已超過上限（${activeCount}/${activeLimit}）` }, { status: 400 });
        }

        // C. Foreigner Limits check
        const foreignerOnTeamLimit = norm.foreignerOnTeamLimit; // null／0＝沒有上限
        const foreignerActiveLimit = norm.foreignerActiveLimit;

        const foreigners = projectedRoster.filter(p => isForeigner(p.player));
        const foreignerCount = foreigners.length;

        if (foreignerOnTeamLimit) {
            if (foreignerCount > foreignerOnTeamLimit) {
                return NextResponse.json({ success: false, error: `外籍球員名單人數已超過上限（${foreignerCount}/${foreignerOnTeamLimit}）` }, { status: 400 });
            }
        }

        if (foreignerActiveLimit) {
            const activeForeignerCount = foreigners.filter(p => !isInactiveOrNA(p.position)).length;
            if (activeForeignerCount > foreignerActiveLimit) {
                return NextResponse.json({ success: false, error: `外籍球員先發人數已超過上限（${activeForeignerCount}/${foreignerActiveLimit}）` }, { status: 400 });
            }
        }
        // ---------------------------------------------------

        // #96：持有、名單格位（整季）、丟人、往後同步、異動紀錄全部在資料庫的同一個交易裡完成（add_drop_player）。
        // 任何一步失敗整段回滾——不會再留下「持有但不在名單上」的球員，也不會少記異動次數。
        // 球員已被別人持有／在 Waiver 中等競爭情況，由函式在 roster 鎖內重新檢查並回 409。
        // 1. Get Schedule Info for Season End
        const { data: scheduleInfo } = await repo.listScheduleWeeks(leagueId);

        let seasonEndStr = null;
        let seasonStartStr = null;

        if (scheduleInfo && scheduleInfo.length > 0) {
            seasonStartStr = String(scheduleInfo[0].week_start).slice(0, 10);
            seasonEndStr = String(scheduleInfo[scheduleInfo.length - 1].week_end).slice(0, 10);
        }

        // 2. Determine Start Date (Today, or season start during pre-season)
        const todayStr = getTaiwanDateString();
        const startDateStr = seasonStartStr && todayStr < seasonStartStr ? seasonStartStr : todayStr;

        // 沒有賽程：只產生今天一天（p_end 為 null）；開季前則從開季日起到季末
        // 上面的上限檢查都在鎖外（為了給清楚的訊息）；兩個同時進來的請求會各自通過。把同樣的上限交給資料庫，
        // 在鎖內寫入後重新計算，超過就整個交易回滾（#382）。
        const limits = {};
        if (totalLimit > 0) limits.total = totalLimit;
        if (activeLimit > 0) limits.active = activeLimit;
        if (foreignerOnTeamLimit) limits.foreign_total = foreignerOnTeamLimit;
        if (foreignerActiveLimit) limits.foreign_active = foreignerActiveLimit;
        if (targetSlot === 'NA' && naLimit > 0) limits.na = naLimit;
        if (acq.window && acq.limit !== Infinity) {
            limits.week_limit = acq.limit;
            limits.win_start = taiwanDayStart(acq.window.start).toISOString();
            limits.win_end = taiwanDayEnd(acq.window.end).toISOString();
        }

        const { data: result, error: rpcError } = await repo.addDropPlayerRpc({
            p_league_id: leagueId,
            p_manager_id: managerId,
            p_add_player_id: addPlayerId,
            p_drop_player_id: plannedDrop ? dropPlayerId : null,
            p_slot: targetSlot,
            p_start: startDateStr,
            p_end: seasonEndStr,
            p_drop_mode: plannedDrop ? plannedDrop.mode : null,
            p_off_waiver: plannedDrop?.mode === 'waiver' ? plannedDrop.offWaiverDate : null,
            p_today: plannedDrop ? plannedDrop.todayIso : todayStr,
            p_trade_group_id: tradeGroupId,
            p_limits: limits,
        });
        if (rpcError) {
            const limited = limitExceededResponse(rpcError);
            if (limited) return limited;
            throw rpcError;
        }
        if (!result?.ok) {
            return NextResponse.json({ success: false, error: result?.error || '加入失敗' }, { status: result?.status || 500 });
        }

        return NextResponse.json({ success: true, slot: result.slot || targetSlot, ...(result.replayed ? { replayed: true } : {}) });

    } catch (error) {
        console.error('Transaction Error:', error);
        return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
}
