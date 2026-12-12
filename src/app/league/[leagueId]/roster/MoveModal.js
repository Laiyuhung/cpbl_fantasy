import React from 'react';
import { getNaLimit } from '@/lib/shared/rosterSlots';
import ModalShell from '@/components/ModalShell';
import PlayerAvatar from '@/components/PlayerAvatar';
import { extractStatAbbr, formatStatDisplayValue, isInfiniteRate } from '@/lib/shared/statDisplayFormat';

export default function MoveModal({
    isOpen,
    onClose,
    player,
    roster,
    batterStats, // Object with batter stats maps
    pitcherStats, // Object with pitcher stats maps
    batterStatCategories, // Array of stat category names
    pitcherStatCategories, // Array of stat category names
    rosterPositionsConfig,
    foreignerActiveLimit,
    gameDayLabel = '今天', // 球員的比賽資訊是哪一天（陣容頁選的日期）
    statsLabel = '', // 數據是哪個區間
    onMove
}) {
    if (!isOpen || !player) return null;

    // Helper: Is Position Active (Non-NA/Minor)
    const isActivePos = (pos) => !['NA', 'MINOR', 'MN', 'IL', 'DL'].includes(String(pos || '').toUpperCase());

    const isForeigner = (identity) => {
        const normalized = String(identity || '').toLowerCase();
        return normalized === 'foreigner' || normalized === 'foreign';
    };

    // Helper: Is Valid for NA (for Swaps)
    const isValidForNA = (p) => {
        const s = (p.real_life_status || '').toUpperCase();
        return s.includes('MN') || s.includes('MINOR') || s === 'NA' ||
            s.includes('DEREGISTERED') || s === 'DR' || s === 'D' ||
            s.includes('UNREGISTERED') || s === 'NR';
    };

    const canSwapPlayerMoveToSourcePos = (swapPlayer) => {
        if (!swapPlayer) return false;

        if (player.position === 'BN') return true;
        if (player.position === 'NA') return isValidForNA(swapPlayer);

        const positions = swapPlayer.position_list
            ? swapPlayer.position_list.split(',').map(p => p.trim()).filter(Boolean)
            : [];

        if (swapPlayer.batter_or_pitcher === 'batter') positions.push('Util');
        if (swapPlayer.batter_or_pitcher === 'pitcher') positions.push('P');
        positions.push('BN');

        return [...new Set(positions)].includes(player.position);
    };

    const getProjectedSwapPosition = (swapPlayer) => {
        if (!swapPlayer) return null;
        return canSwapPlayerMoveToSourcePos(swapPlayer) ? player.position : 'BN';
    };

    // Helper: Check if occupant can be swapped
    // Rule: Filter out occupants whose game has started
    // Exception: BN <-> NA swaps are not subject to this filter
    const canSwapOccupant = (occupant, targetPos) => {
        if (!occupant) return false;
        
        // Exception: BN <-> NA swaps allow any occupant
        const isBnNaSwap = ['BN', 'NA'].includes(player.position) && ['BN', 'NA'].includes(targetPos);
        if (isBnNaSwap) {
            return true;
        }
        
        // Filter: If occupant's game has started, cannot swap
        if (occupant.game_info && occupant.game_info.time && !occupant.game_info.is_postponed) {
            const occupantGameTimeUTC = new Date(occupant.game_info.time);
            const nowUTC = new Date();
            
            if (nowUTC >= occupantGameTimeUTC) {
                return false;
            }
        }
        
        return true; // Can swap
    };

    // Helper: Check Foreigner Active Limit
    const validateMove = (targetPos, swapPlayerId) => {
        // Only check if we have a limit
        if (!foreignerActiveLimit || foreignerActiveLimit === 'No limit') return { isValid: true };

        const limit = parseInt(foreignerActiveLimit, 10);
        if (isNaN(limit)) return { isValid: true };

        const currentPos = player.position;

        const swapPlayer = swapPlayerId ? roster.find(p => p.player_id === swapPlayerId) : null;
        const projectedPositions = new Map(
            roster
                .filter(p => !p.isEmpty)
                .map(p => [p.player_id, p.position])
        );

        projectedPositions.set(player.player_id, targetPos);

        if (swapPlayer) {
            projectedPositions.set(swapPlayer.player_id, getProjectedSwapPosition(swapPlayer));
        }

        const projectedActiveForeignerCount = roster.filter(p => {
            if (p.isEmpty) return false;
            const projectedPos = projectedPositions.get(p.player_id) || p.position;
            return isActivePos(projectedPos) && isForeigner(p.identity);
        }).length;

        if (projectedActiveForeignerCount > limit) {
            return { isValid: false, message: `超過外籍球員 Active 上限（${limit}）` };
        }

        // 2. Validate Total Active Limit
        const activeLimit = Object.entries(rosterPositionsConfig || {}).reduce((sum, [k, v]) => {
            return isActivePos(k) ? sum + (parseInt(v) || 0) : sum;
        }, 0);

        const projectedActiveCount = roster.filter(p => {
            if (p.isEmpty) return false;
            const projectedPos = projectedPositions.get(p.player_id) || p.position;
            return isActivePos(projectedPos);
        }).length;

        console.log('[MoveModal] Validating Active Limit:', {
            currentPos,
            targetPos,
            swapPlayerId,
            activeLimit,
            projectedActiveCount,
            projectedActiveForeignerCount,
            limitCheck: projectedActiveCount > activeLimit ? 'FAIL' : 'PASS',
            rosterConfig: rosterPositionsConfig
        });

        if (projectedActiveCount > activeLimit) {
            return { isValid: false, message: `超過 Active 名單人數上限（${activeLimit}）` };
        }

        return { isValid: true };
    };

    // Generate Available Positions
    const generateOptions = () => {
        // 1. Parse standard positions
        let distinctPositions = player.position_list ? player.position_list.split(',').map(p => p.trim()) : [];

        const enabledLeaguePositions = new Set(
            Object.entries(rosterPositionsConfig || {})
                .filter(([, count]) => (parseInt(count, 10) || 0) > 0)
                .map(([pos]) => pos)
        );

        // Keep only league-enabled active positions.
        distinctPositions = distinctPositions.filter(pos => enabledLeaguePositions.has(pos));

        // 2. Add 'BN' (Always available)
        if (!distinctPositions.includes('BN')) distinctPositions.push('BN');

        // 3. Add 'Util'/ 'P'
        if (player.batter_or_pitcher === 'batter' && enabledLeaguePositions.has('Util') && !distinctPositions.includes('Util')) distinctPositions.push('Util');
        if (player.batter_or_pitcher === 'pitcher' && enabledLeaguePositions.has('P') && !distinctPositions.includes('P')) distinctPositions.push('P');

        // 4. Add 'NA'
        const status = (player.real_life_status || '').toUpperCase();
        const isNA = status.includes('MN') || status.includes('MINOR') || status === 'NA';
        const isDR = status.includes('DEREGISTERED') || status === 'DR' || status === 'D';
        const isNR = status.includes('UNREGISTERED') || status === 'NR';

        if ((isNA || isDR || isNR) && !distinctPositions.includes('NA')) {
            distinctPositions.push('NA');
        }

        // --- Game Status Check for BN/NA Moves ---
        // If Player is BN/NA and Game Started -> Can ONLY move to BN/NA
        if (['BN', 'NA'].includes(player.position)) {
            if (player.game_info && player.game_info.time && !player.game_info.is_postponed) {
                // game_info.time is stored as timestamptz (e.g., '2026-03-09 10:35:00+00')
                // Compare directly using UTC
                const gameTimeUTC = new Date(player.game_info.time);
                const nowUTC = new Date();

                if (nowUTC >= gameTimeUTC) {
                    // Game Started -> Filter Options
                    distinctPositions = distinctPositions.filter(p => ['BN', 'NA'].includes(p));
                }
            }
        }

        return [...new Set(distinctPositions)].sort((a, b) => {
            // Priority Sort: Standard -> Util -> NA -> BN
            const order = {
                'C': 1, '1B': 2, '2B': 3, '3B': 4, 'SS': 5,
                'CI': 6, 'MI': 7, 'LF': 8, 'CF': 9, 'RF': 10, 'OF': 11,
                'Util': 12, 'SP': 13, 'RP': 14, 'P': 15, 'NA': 20, 'BN': 21
            };
            return (order[a] || 99) - (order[b] || 99);
        });
    };

    const options = generateOptions();

    // Helper to get stats string
    const getStatsReview = (targetPlayerId) => {
        // If Empty
        if (targetPlayerId === 'empty' || !targetPlayerId) return 'Empty';

        const target = roster.find(p => p.player_id === targetPlayerId);
        if (!target) return 'No Data';

        const isBatter = target.batter_or_pitcher === 'batter';
        const statsMap = isBatter ? batterStats : pitcherStats;
        const stats = statsMap[targetPlayerId];
        
        if (!stats) return 'No Stats';

        const cats = isBatter ? batterStatCategories : pitcherStatCategories;
        const displayCats = cats.slice(0, 3); // Show first 3

        return displayCats.map(c => {
            let fieldName = c;
            const matches = c.match(/\(([^)]+)\)/g);
            if (matches) fieldName = matches[matches.length - 1].replace(/[()]/g, '');
            const val = stats[fieldName.toLowerCase()];
            return `${fieldName}: ${val !== undefined ? val : '-'}`;
        }).join(' / ');
    };

    const hasPlayed = (s) => ['gp', 'ab', 'pa', 'app', 'out', 'tbf'].some((k) => Number(s?.[k]) > 0);

    // 這位球員在目前數據區間的各項數據：[{ abbr, text }]；沒出賽 → null
    const statChips = (p) => {
        const isBatter = p.batter_or_pitcher === 'batter';
        const stats = (isBatter ? batterStats : pitcherStats)?.[p.player_id];
        const cats = (isBatter ? batterStatCategories : pitcherStatCategories) || [];
        if (!stats || !hasPlayed(stats) || cats.length === 0) return null;
        return cats.slice(0, 8).map((c) => {
            const abbr = extractStatAbbr(c);
            return { abbr, text: isInfiniteRate(abbr, stats) ? 'INF' : formatStatDisplayValue(stats[abbr.toLowerCase()], c) };
        });
    };

    // 比賽狀況：{ text, tone }（只顯示簡短的「時間 vs／@ 對手」；沒比賽、延賽、已結束另有簡短說明）
    const gameStatus = (p) => {
        const g = p.game_info;
        if (!g) return { text: '無賽事', rest: '', tone: 'text-slate-400 dark:text-slate-500' };
        if (g.is_postponed) return { text: '延賽（PPD）', rest: '', tone: 'text-red-600 dark:text-red-400' };
        const side = g.is_home ? 'vs' : '@';
        if (g.away_team_score != null && g.home_team_score != null) {
            const mine = g.is_home ? g.home_team_score : g.away_team_score;
            const theirs = g.is_home ? g.away_team_score : g.home_team_score;
            const result = mine > theirs ? 'W' : mine < theirs ? 'L' : 'T';
            return { text: `${mine}:${theirs} ${result}`, rest: `${side} ${g.opponent}`, tone: result === 'W' ? 'text-emerald-600 dark:text-emerald-400' : result === 'L' ? 'text-red-600 dark:text-red-400' : 'text-cyan-700 dark:text-cyan-400' };
        }
        const time = g.time ? new Date(g.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
        return { text: time, rest: `${side} ${g.opponent}`, tone: 'text-sky-700 dark:text-sky-300' };
    };

    // 狀態徽章（跟球員頁一樣）：NA／DR／NR、洋將 F
    const Badges = ({ p }) => {
        const status = String(p.real_life_status || '').toUpperCase();
        const tag = (status.includes('MN') || status.includes('MINOR') || status === 'NA')
            ? ['NA', 'border-yellow-500/30 bg-yellow-500/15 text-yellow-700 dark:text-yellow-300']
            : (status.includes('DEREGISTERED') || status === 'DR' || status === 'D')
                ? ['DR', 'border-red-500/30 bg-red-500/15 text-red-700 dark:text-red-300']
                : (status.includes('UNREGISTERED') || status === 'NR')
                    ? ['NR', 'border-red-500/30 bg-red-500/15 text-red-700 dark:text-red-300'] : null;
        const foreign = isForeigner(p.identity);
        if (!tag && !foreign) return null;
        return (
            <>
                {tag && <span className={`rounded border px-1.5 py-0 text-[10px] font-bold ${tag[1]}`}>{tag[0]}</span>}
                {foreign && <span className="flex h-4 w-4 items-center justify-center rounded-full border border-cyan-500/30 bg-cyan-500/15 text-[10px] font-bold text-cyan-700 dark:text-cyan-300" title="洋將">F</span>}
            </>
        );
    };

    const StatLine = ({ p, className = '' }) => {
        const chips = statChips(p);
        const game = gameStatus(p);
        return (
            <div className={`space-y-1 ${className}`}>
                <div className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
                    <span className={game.tone}>{game.text}</span>{game.rest ? ` ${game.rest}` : ''}
                </div>
                {chips ? (
                    <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono text-[11px] text-slate-700 dark:text-slate-200">
                        {chips.map((c) => (
                            <span key={c.abbr}><span className="font-sans font-bold text-slate-500 dark:text-slate-400">{c.abbr}</span> {c.text}</span>
                        ))}
                    </div>
                ) : null}
            </div>
        );
    };

    return (
        <ModalShell
            isOpen={isOpen}
            onClose={onClose}
            title="移動球員"
            subtitle={
                <span className="inline-flex items-center gap-2">
                    <PlayerAvatar player={player} size="h-6 w-6" textSize="text-[10px]" />
                    <span><span className="font-bold text-slate-900 dark:text-white">{player.name}</span>（目前在 {player.position}），要移到哪裡？</span>
                </span>
            }
            maxWidth="max-w-lg"
            zIndex="z-[100000]"
        >
            <div className="mb-3 rounded-xl border border-beige-300 bg-beige-100 p-3 dark:border-white/10 dark:bg-white/5">
                <div className="flex items-start gap-3">
                    <PlayerAvatar player={player} size="h-11 w-11" textSize="text-sm" />
                    <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span className="text-sm font-black text-slate-900 dark:text-white">{player.name}</span>
                            {player.team &&<span className="text-xs font-bold text-slate-600 dark:text-slate-300">{player.team}</span>}
                            <span className="text-xs text-slate-500 dark:text-slate-400">{(() => {
                                const enabled = new Set(Object.entries(rosterPositionsConfig || {}).filter(([, c]) => (parseInt(c, 10) || 0) > 0).map(([p]) => p));
                                const list = (player.position_list ? player.position_list.split(',').map(p => p.trim()).filter(Boolean) : []).filter(p => enabled.has(p));
                                if (player.batter_or_pitcher === 'batter' && enabled.has('Util') && !list.includes('Util')) list.push('Util');
                                if (player.batter_or_pitcher === 'pitcher' && enabled.has('P') && !list.includes('P')) list.push('P');
                                return list.length ? list.join(', ') : player.position;
                            })()}</span>
                            <Badges p={player} />
                        </div>
                        <StatLine p={player} className="mt-1.5" />
                        {statsLabel && statChips(player) && <div className="mt-1 text-[10px] text-slate-400 dark:text-slate-500">{statsLabel}</div>}
                    </div>
                </div>
            </div>
            <div className="space-y-2.5">
                {options.map(pos => {
                    // 不能移到原本的位置
                    if (pos === player.position) return null;

                    // 這個守位目前的球員／空格
                    const occupants = roster.filter(p => p.position === pos && !p.isEmpty);
                    const empties = roster.filter(p => p.position === pos && p.isEmpty);

                    // 格數上限（NA 格的鍵新資料叫 'NA'、舊資料叫 'Minor'，由 getNaLimit 處理）
                    const limit = pos === 'NA'
                        ? getNaLimit(rosterPositionsConfig)
                        : (rosterPositionsConfig?.[pos] || 0);

                    // 從 NA 移到先發時，要檢查 Active 名單總人數
                    let isTotalActiveFull = false;
                    if (!isActivePos(player.position) && isActivePos(pos)) {
                        const activeLimit = Object.entries(rosterPositionsConfig || {}).reduce((sum, [k, v]) => {
                            return isActivePos(k) ? sum + (parseInt(v) || 0) : sum;
                        }, 0);
                        const currentActiveCount = roster.filter(p => isActivePos(p.position) && !p.isEmpty).length;
                        if (currentActiveCount >= activeLimit) {
                            isTotalActiveFull = true;
                        }
                    }

                    const isSlotFull = (pos !== 'BN') && (occupants.length >= limit);
                    // 格子滿了（或 Active 名單已滿）就只能交換
                    const showSwapMode = isSlotFull || (isActivePos(pos) && isTotalActiveFull);

                    const tile = 'flex h-10 w-12 shrink-0 items-center justify-center rounded-lg text-sm font-black';

                    if (showSwapMode) {
                        // 滿了：對每位球員提供交換
                        const swappableOccupants = occupants.filter(occ => canSwapOccupant(occ, pos));

                        // 沒有可以交換的人就不顯示這個守位
                        if (swappableOccupants.length === 0) return null;

                        return (
                            <div key={pos} className="space-y-2">
                                {swappableOccupants.map(occ => {
                                    const validation = validateMove(pos, occ.player_id);
                                    return (
                                        <button
                                            key={`${pos}-${occ.id}`}
                                            onClick={() => !validation.isValid ? null : onMove(pos, occ.player_id)}
                                            className={`group flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors ${!validation.isValid
                                                ? 'cursor-not-allowed border-red-300 bg-red-50 opacity-80 dark:border-red-500/40 dark:bg-red-500/10'
                                                : 'border-slate-200 bg-white hover:border-amber-400 hover:bg-amber-50 dark:border-white/10 dark:bg-white/5 dark:hover:border-amber-400/60 dark:hover:bg-amber-500/10'
                                                }`}
                                        >
                                            <div className={`${tile} ${!validation.isValid ? 'bg-red-200 text-red-700 dark:bg-red-500/30 dark:text-red-200' : 'bg-amber-500 text-white group-hover:bg-amber-400'}`}>
                                                {pos}
                                            </div>
                                            <PlayerAvatar player={occ} size="h-9 w-9" textSize="text-xs" />
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center gap-1.5">
                                                    <span className="truncate text-sm font-bold text-slate-900 dark:text-white">與 {occ.name} 交換</span>
                                                    <Badges p={occ} />
                                                </div>
                                                <StatLine p={occ} className="mt-1" />
                                                {!validation.isValid && (
                                                    <div className="mt-0.5 text-xs font-bold text-red-600 dark:text-red-300">⚠️ {validation.message}</div>
                                                )}
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        );
                    } else {
                        // 還有空間（或是 BN）：直接移過去
                        let infoLabel = 'Empty';
                        let infoColor = 'text-emerald-600 dark:text-emerald-400';
                        let tileColor = 'bg-cyan-500 text-slate-950 group-hover:bg-cyan-400';

                        if (pos === 'BN' || pos === 'NA') {
                            infoLabel = `${occupants.length} 位球員`;
                            infoColor = 'text-slate-500 dark:text-slate-400';
                            if (pos === 'BN') tileColor = 'bg-slate-300 text-slate-800 group-hover:bg-slate-200 dark:bg-slate-600 dark:text-slate-100 dark:group-hover:bg-slate-500';
                            if (pos === 'NA') tileColor = 'bg-amber-500 text-white group-hover:bg-amber-400';
                        } else if (empties.length > 0) {
                            infoLabel = '有空格';
                            infoColor = 'text-emerald-600 dark:text-emerald-400';
                        } else if (occupants.length > 0) {
                            const target = occupants[0]; // 只顯示第一位
                            infoLabel = `交換：${target.name}`;
                            infoColor = 'text-amber-600 dark:text-yellow-400';
                        }

                        const validation = validateMove(pos); // 單純移動，沒有指定交換對象

                        return (
                            <button
                                key={pos}
                                onClick={() => !validation.isValid ? null : onMove(pos)}
                                disabled={pos === player.position || !validation.isValid}
                                className={`group flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors ${pos === player.position
                                    ? 'cursor-default border-slate-200 bg-slate-100 opacity-50 dark:border-white/10 dark:bg-white/5'
                                    : !validation.isValid
                                        ? 'cursor-not-allowed border-red-300 bg-red-50 opacity-80 dark:border-red-500/40 dark:bg-red-500/10'
                                        : 'border-slate-200 bg-white hover:border-cyan-400 hover:bg-cyan-50 dark:border-white/10 dark:bg-white/5 dark:hover:border-cyan-400/60 dark:hover:bg-cyan-500/10'
                                    }`}
                            >
                                <div className={`${tile} ${pos === player.position ? 'bg-slate-300 text-slate-500 dark:bg-slate-700 dark:text-slate-400' : !validation.isValid ? 'bg-red-200 text-red-700 dark:bg-red-500/30 dark:text-red-200' : tileColor}`}>
                                    {pos}
                                </div>
                                <div className="min-w-0 flex-1">
                                    <div className="text-sm font-bold text-slate-900 dark:text-white">移到 {pos}</div>
                                    {!validation.isValid && (
                                        <div className="mt-0.5 text-xs font-bold text-red-600 dark:text-red-300">⚠️ {validation.message}</div>
                                    )}
                                </div>
                                <div className={`max-w-[10rem] truncate text-xs font-semibold ${infoColor}`}>{infoLabel}</div>
                            </button>
                        );
                    }
                })}
            </div>
        </ModalShell>
    );
}
