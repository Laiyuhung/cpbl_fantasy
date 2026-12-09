'use client';
// 陣容頁：點「Empty」空格 → 從目前的陣容裡挑一位球員放進這個位置。
// 只列出「這個位置」合格的球員（守位資格／Util／P）；放不進去的（比賽已開打、外籍或先發人數超過上限…）灰掉並寫原因。
// 真正的移動走和「點球員換位置」同一支 API（由 onPick 執行），伺服器會再檢查一次。
import ModalShell from '@/components/ModalShell';
import PlayerAvatar from '@/components/PlayerAvatar';

const isActivePos = (pos) => !['NA', 'MINOR', 'MN', 'IL', 'DL'].includes(String(pos || '').toUpperCase());
const isForeigner = (identity) => ['foreigner', 'foreign'].includes(String(identity || '').toLowerCase());

export default function SlotPickerModal({ isOpen, onClose, position, roster, rosterPositionsConfig, foreignerActiveLimit, gameDayLabel = '今天', onPick }) {
    if (!isOpen || !position) return null;

    const players = (roster || []).filter((p) => !p.isEmpty && p.player_id && p.player_id !== 'empty');

    // 這位球員能不能擔任 position
    const isEligible = (p) => {
        const list = p.position_list ? p.position_list.split(',').map((x) => x.trim()).filter(Boolean) : [];
        if (p.batter_or_pitcher === 'batter' && position === 'Util') return true;
        if (p.batter_or_pitcher === 'pitcher' && position === 'P') return true;
        return list.includes(position);
    };

    const gameStarted = (p) => {
        const g = p.game_info;
        if (!g || !g.time || g.is_postponed) return false;
        const t = new Date(g.time);
        return !isNaN(t.getTime()) && new Date() >= t;
    };

    const activeLimit = Object.entries(rosterPositionsConfig || {}).reduce((sum, [k, v]) => (isActivePos(k) ? sum + (parseInt(v, 10) || 0) : sum), 0);
    const activeCount = players.filter((p) => isActivePos(p.position)).length;
    const foreignActive = players.filter((p) => isActivePos(p.position) && isForeigner(p.identity)).length;
    const fLimit = foreignerActiveLimit && foreignerActiveLimit !== 'No limit' ? parseInt(foreignerActiveLimit, 10) : NaN;

    // 回傳不能放的原因（null = 可以）
    const blockReason = (p) => {
        // 目前在先發格、比賽已開打 → 鎖定
        if (isActivePos(p.position) && gameStarted(p)) return '比賽已開打，不能移動';
        // 板凳／NA 的球員比賽已開打 → 只能待在 BN／NA
        if (!isActivePos(p.position) || p.position === 'BN') {
            if (gameStarted(p)) return '比賽已開打，只能留在 BN／NA';
        }
        // 從非先發格移進先發格：先發人數與外籍上限
        if (!isActivePos(p.position)) {
            if (activeCount + 1 > activeLimit) return `超過 Active 名單人數上限（${activeLimit}）`;
            if (!isNaN(fLimit) && isForeigner(p.identity) && foreignActive + 1 > fLimit) return `超過外籍球員 Active 上限（${fLimit}）`;
        }
        return null;
    };

    const candidates = players
        .filter((p) => p.position !== position && isEligible(p))
        .map((p) => ({ p, reason: blockReason(p) }))
        .sort((a, b) => (a.reason ? 1 : 0) - (b.reason ? 1 : 0) || String(a.p.position).localeCompare(String(b.p.position)));

    return (
        <ModalShell
            isOpen={isOpen}
            onClose={onClose}
            title={`選擇球員放入 ${position}`}
            subtitle={`${gameDayLabel}的 ${position} 還是空的，從目前的陣容挑一位`}
            maxWidth="max-w-xl"
        >
            {candidates.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">陣容裡沒有可以放進 {position} 的球員</div>
            ) : (
                <div className="space-y-2">
                    {candidates.map(({ p, reason }) => (
                        <button
                            key={p.player_id}
                            onClick={() => !reason && onPick(p)}
                            disabled={!!reason}
                            data-testid="slot-picker-option"
                            className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${reason
                                ? 'cursor-not-allowed border-slate-200 bg-slate-50 opacity-60 dark:border-white/10 dark:bg-white/5'
                                : 'border-slate-200 bg-white hover:border-cyan-400 hover:bg-cyan-50 dark:border-white/10 dark:bg-white/5 dark:hover:border-cyan-400/50 dark:hover:bg-cyan-500/10'}`}
                        >
                            <span className="flex h-8 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-slate-100 text-xs font-black text-slate-600 dark:border-white/15 dark:bg-white/10 dark:text-slate-300">{p.position}</span>
                            <PlayerAvatar player={p} size="h-10 w-10" />
                            <div className="min-w-0 flex-1">
                                <div className="truncate text-sm font-bold text-slate-900 dark:text-white">{p.name}</div>
                                <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                                    {p.team}{p.position_list ? ` ・ ${p.position_list}` : ''}
                                </div>
                                {reason && <div className="mt-0.5 text-[11px] font-semibold text-red-500">{reason}</div>}
                            </div>
                            {!reason && <span className="shrink-0 text-xs font-bold text-cyan-600 dark:text-cyan-300">放入 →</span>}
                        </button>
                    ))}
                </div>
            )}
        </ModalShell>
    );
}
