"use client";

import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { getTaiwanDateString } from '@/lib/shared/taiwanDate';
import { kindCodeOf } from '@/lib/shared/cpblScheduleTables';
import ModalShell from '@/components/ModalShell';
import { CpblGameDetail } from '@/components/CpblBoxView';

// 球隊代表色：淺色底用較深的色階，確保對比足夠
const TEAM_COLORS = {
    '統一獅': 'text-orange-600 dark:text-orange-400',
    '中信兄弟': 'text-yellow-600 dark:text-yellow-400',
    '樂天桃猿': 'text-red-700 dark:text-red-400',
    '富邦悍將': 'text-blue-600 dark:text-blue-400',
    '味全龍': 'text-red-600 dark:text-red-500',
    '台鋼雄鷹': 'text-green-700 dark:text-green-500',
};

const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

const scoreClass = (mine, theirs) =>
    mine > theirs
        ? 'text-emerald-600 dark:text-green-400'
        : mine < theirs
            ? 'text-slate-400 dark:text-slate-500'
            : 'text-cyan-600 dark:text-cyan-300';

// 點一場比賽看官網數據（只讀資料庫 /api/cpbl/live，不會打官網）
function GameBoxModal({ game, onClose }) {
    const g = {
        year: Number(String(game.date).slice(0, 4)), kindCode: kindCodeOf(game), gameNo: game.game_no, uuid: game.uuid,
        away: game.away, home: game.home, awayScore: game.away_team_score, homeScore: game.home_team_score,
    };
    return (
        <ModalShell isOpen onClose={onClose} maxWidth="max-w-4xl" title={`${game.away} @ ${game.home}`} subtitle={`${game.date}　#${game.game_no}`}>
            <CpblGameDetail game={g} />
        </ModalShell>
    );
}

/**
 * 中職賽程小工具。
 * forceDark：所在頁面還沒支援淺色模式時（例如聯盟頁）傳入，讓元件固定用深色配色。
 */
export default function CpblScheduleWidget({ initialDate = null, initialGames = null, forceDark = false }) {
    const parseYmdToDate = (ymd) => {
        if (!ymd) return null;
        const [y, m, d] = ymd.split('-').map((v) => Number(v));
        return new Date(y, m - 1, d);
    };

    const [currentDate, setCurrentDate] = useState(() => {
        if (initialDate) {
            return parseYmdToDate(initialDate);
        }

        // default to Taiwan current date (so "Today" and initial view match Taiwan time)
        const taiwanYmd = getTaiwanDateString();
        return parseYmdToDate(taiwanYmd) || new Date();
    });
    const [games, setGames] = useState(initialGames || []);
    const [loading, setLoading] = useState(false);
    const didSkipInitialFetchRef = useRef(false);
    const [openGame, setOpenGame] = useState(null); // 點開看數據的那一場

    // Calendar Picker State
    const [showDatePicker, setShowDatePicker] = useState(false);
    const [viewDate, setViewDate] = useState(new Date());
    const datePickerRef = useRef(null);
    const datePickerPopupRef = useRef(null);
    const [pickerPosition, setPickerPosition] = useState({ top: 0, left: 0 });

    const formatDate = (date) => {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    };

    const fetchGames = async (date) => {
        setLoading(true);
        try {
            const dateStr = formatDate(date);
            const res = await fetch(`/api/cpbl-schedule?date=${dateStr}`);
            const data = await res.json();
            if (data.success) {
                setGames(data.data || []);
            }
        } catch (error) {
            console.error('Failed to fetch schedule:', error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        const dateStr = formatDate(currentDate);
        if (!didSkipInitialFetchRef.current && initialGames !== null && initialDate && dateStr === initialDate) {
            didSkipInitialFetchRef.current = true;
            return;
        }

        fetchGames(currentDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetchGames 每次 render 都會重建，effect 只在列出的條件改變時才重抓（不要把它加進相依，否則每次 render 都會重複請求）
    }, [currentDate, initialDate, initialGames]);

    // Close date picker when clicking outside (supports both mouse and touch)
    useEffect(() => {
        const handleClickOutside = (event) => {
            // Check if click is outside both the trigger button area and the popup
            const isOutsideTrigger = datePickerRef.current && !datePickerRef.current.contains(event.target);
            const isOutsidePopup = datePickerPopupRef.current && !datePickerPopupRef.current.contains(event.target);

            // Only close if click is outside both areas
            if (isOutsideTrigger && (isOutsidePopup || !datePickerPopupRef.current)) {
                setShowDatePicker(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('touchstart', handleClickOutside);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('touchstart', handleClickOutside);
        };
    }, []);

    const changeDate = (days) => {
        const newDate = new Date(currentDate);
        newDate.setDate(newDate.getDate() + days);
        setCurrentDate(newDate);
    };

    const changeViewMonth = (months) => {
        const newDate = new Date(viewDate);
        newDate.setMonth(newDate.getMonth() + months);
        setViewDate(newDate);
    };

    const toggleDatePicker = () => {
        if (!showDatePicker && datePickerRef.current) {
            const rect = datePickerRef.current.getBoundingClientRect();
            let top = rect.bottom + 8;
            let left = rect.left;
            if (left + 280 > window.innerWidth) left = window.innerWidth - 290;
            if (left < 10) left = 10;
            if (top + 320 > window.innerHeight) top = rect.top - 328;
            setPickerPosition({ top, left });
        }
        setViewDate(currentDate);
        setShowDatePicker(!showDatePicker);
    };

    const goToToday = () => setCurrentDate(parseYmdToDate(getTaiwanDateString()));

    const isToday = (date) => {
        const taiwanYmd = getTaiwanDateString();
        const dateYmd = formatDate(date);
        return dateYmd === taiwanYmd;
    };

    const displayDate = `${currentDate.getMonth() + 1}月${currentDate.getDate()}日 週${WEEKDAY_LABELS[currentDate.getDay()]}`;

    // Calendar Helpers
    const getDaysInMonth = (year, month) => new Date(year, month + 1, 0).getDate();
    const getFirstDayOfMonth = (year, month) => new Date(year, month, 1).getDay();

    // 同時綁 click 與 touchend：手機上避免 300ms 延遲與重複觸發
    const tap = (handler) => ({
        onClick: handler,
        onTouchEnd: (e) => {
            e.preventDefault();
            e.stopPropagation();
            handler();
        },
    });

    const arrowButtonClass = 'p-[8px] rounded-md transition-colors touch-manipulation text-slate-500 hover:bg-slate-200 hover:text-slate-900 active:bg-slate-300 dark:text-slate-400 dark:hover:bg-white/10 dark:hover:text-white dark:active:bg-white/20';

    return (
        // dark: 樣式只作用在帶有 dark class 的元素「底下」，所以 forceDark 要掛在外層
        <div className={forceDark ? 'dark h-fit' : 'h-fit'}>
        <div className="bg-white border-slate-200 dark:bg-slate-900/60 dark:border-slate-800 border rounded-xl overflow-visible shadow-sm dark:shadow-lg h-fit relative">
            {/* Header: Date Navigation */}
            <div className="bg-slate-50 border-slate-200 dark:bg-slate-800/40 dark:border-slate-800 p-3 flex items-center justify-between border-b gap-2 relative rounded-t-xl">

                {/* Date Controls */}
                <div className="flex items-center gap-[8px] flex-1 min-w-0 justify-between bg-white border-slate-200 dark:bg-slate-800/60 dark:border-white/5 rounded-lg p-1 border" ref={datePickerRef}>
                    <button {...tap(() => changeDate(-1))} className={arrowButtonClass} aria-label="前一天">
                        <svg className="w-[20px] h-[20px] shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                        </svg>
                    </button>

                    <button
                        {...tap(toggleDatePicker)}
                        className="text-slate-900 hover:text-cyan-600 active:text-cyan-700 dark:text-white dark:hover:text-cyan-300 dark:active:text-cyan-400 font-bold text-sm tracking-wide min-w-0 flex items-center justify-center gap-2 transition-colors py-2 px-1 touch-manipulation"
                    >
                        {displayDate}
                        <svg className={`w-3 h-3 transition-transform ${showDatePicker ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                        </svg>
                    </button>

                    <button {...tap(() => changeDate(1))} className={arrowButtonClass} aria-label="後一天">
                        <svg className="w-[20px] h-[20px] shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                        </svg>
                    </button>

                    {/* Date Picker Popup — rendered via portal */}
                    {showDatePicker && createPortal(
                        <div
                            className={`${forceDark ? 'dark ' : ''}fixed inset-0 z-[890]`}
                            onClick={() => setShowDatePicker(false)}
                            onTouchEnd={(e) => {
                                // Only close if tapping the backdrop, not the popup content
                                if (e.target === e.currentTarget) {
                                    e.preventDefault();
                                    setShowDatePicker(false);
                                }
                            }}
                        >
                            <div
                                ref={datePickerPopupRef}
                                className="fixed bg-white border-slate-200 dark:bg-slate-900 dark:border-slate-700 border rounded-xl shadow-2xl p-4 w-[280px] max-w-[90vw] z-[900]"
                                style={{ top: pickerPosition.top, left: pickerPosition.left }}
                                onClick={(e) => e.stopPropagation()}
                                onTouchStart={(e) => e.stopPropagation()}
                                onTouchEnd={(e) => e.stopPropagation()}
                            >
                                {/* Month Nav */}
                                <div className="flex justify-between items-center mb-4">
                                    <button
                                        {...tap(() => changeViewMonth(-1))}
                                        className="p-2 rounded transition-colors touch-manipulation text-cyan-600 hover:bg-slate-100 active:bg-slate-200 dark:text-cyan-300 dark:hover:bg-slate-700 dark:active:bg-slate-600"
                                        aria-label="上個月"
                                    >
                                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
                                    </button>
                                    <span className="text-slate-900 dark:text-white font-bold text-sm">
                                        {viewDate.getFullYear()} 年 {viewDate.getMonth() + 1} 月
                                    </span>
                                    <button
                                        {...tap(() => changeViewMonth(1))}
                                        className="p-2 rounded transition-colors touch-manipulation text-cyan-600 hover:bg-slate-100 active:bg-slate-200 dark:text-cyan-300 dark:hover:bg-slate-700 dark:active:bg-slate-600"
                                        aria-label="下個月"
                                    >
                                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
                                    </button>
                                </div>

                                {/* Days Grid */}
                                <div className="grid grid-cols-7 mb-2">
                                    {WEEKDAY_LABELS.map(d => (
                                        <div key={d} className="text-center text-[10px] font-bold text-slate-400 dark:text-slate-500">{d}</div>
                                    ))}
                                </div>
                                <div className="grid grid-cols-7 gap-1">
                                    {Array.from({ length: getFirstDayOfMonth(viewDate.getFullYear(), viewDate.getMonth()) }).map((_, i) => (
                                        <div key={`empty-${i}`} />
                                    ))}
                                    {Array.from({ length: getDaysInMonth(viewDate.getFullYear(), viewDate.getMonth()) }).map((_, i) => {
                                        const day = i + 1;
                                        const date = new Date(viewDate.getFullYear(), viewDate.getMonth(), day);
                                        const isSelected = date.toDateString() === currentDate.toDateString();
                                        const isTodayDate = isToday(date);

                                        return (
                                            <button
                                                key={day}
                                                {...tap(() => {
                                                    setCurrentDate(date);
                                                    setShowDatePicker(false);
                                                })}
                                                className={`
                                                    min-h-[32px] min-w-[32px] rounded-full flex items-center justify-center text-xs font-bold transition-all touch-manipulation
                                                    ${isSelected ? 'bg-cyan-600 text-white dark:bg-cyan-500 dark:text-slate-950 shadow' : ''}
                                                    ${!isSelected && isTodayDate ? 'border border-emerald-500 text-emerald-600 dark:text-emerald-400' : ''}
                                                    ${!isSelected && !isTodayDate ? 'text-slate-700 hover:bg-cyan-500/15 active:bg-cyan-500/25 dark:text-slate-300 dark:hover:text-white' : ''}
                                                `}
                                            >
                                                {day}
                                            </button>
                                        );
                                    })}
                                </div>

                                {/* 回到今天：放在日曆底部 */}
                                <button
                                    {...tap(() => {
                                        goToToday();
                                        setShowDatePicker(false);
                                    })}
                                    disabled={isToday(currentDate)}
                                    className="mt-3 w-full py-2 rounded-lg border text-xs font-bold transition-all touch-manipulation bg-cyan-500/10 border-cyan-500/30 text-cyan-700 hover:bg-cyan-500/20 active:bg-cyan-500/30 dark:text-cyan-300 disabled:opacity-40 disabled:cursor-default disabled:hover:bg-cyan-500/10"
                                >
                                    {isToday(currentDate) ? '目前顯示的就是今天' : '回到今天'}
                                </button>
                            </div>
                        </div>,
                        document.body
                    )}
                </div>
            </div>

            {/* Body: Game List */}
            <div className="p-4 min-h-[150px]">
                {loading ? (
                    <div className="flex justify-center items-center h-full py-8">
                        <div className="w-8 h-8 border-2 border-cyan-500 border-t-transparent rounded-full animate-spin"></div>
                    </div>
                ) : games.length === 0 ? (
                    <div className="text-center text-slate-400 dark:text-slate-500 py-8 text-sm">
                        當日沒有賽事
                    </div>
                ) : (
                    <div className="space-y-3">
                        {games.map((game) => (
                            <div
                                key={game.uuid || game.id}
                                role={game.is_postponed ? undefined : 'button'}
                                tabIndex={game.is_postponed ? undefined : 0}
                                onClick={game.is_postponed ? undefined : () => setOpenGame(game)}
                                onKeyDown={game.is_postponed ? undefined : (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpenGame(game); } }}
                                title={game.is_postponed ? undefined : '查看這場比賽的數據'}
                                className={`bg-slate-50 border-slate-200 hover:border-cyan-500/50 dark:bg-slate-800/50 dark:border-slate-700/50 dark:hover:border-cyan-500/40 rounded-lg p-3 border transition group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-500 ${game.is_postponed ? '' : 'active:scale-[0.985] active:border-cyan-500 active:bg-cyan-500/10'} ${game.is_postponed ? '' : 'cursor-pointer'}`}>
                                <div className="flex justify-between text-[10px] text-slate-500 dark:text-slate-400 mb-2 font-mono">
                                    <span className="flex items-center gap-1.5">
                                        #{game.game_no}
                                        {game.stage === 'spring_training' && (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border tracking-wider not-italic bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-900/50 dark:text-emerald-300 dark:border-emerald-500/30">
                                                熱身賽
                                            </span>
                                        )}
                                    </span>
                                    <span>
                                        {(() => {
                                            if (!game.time) return '未定';
                                            const gameDate = new Date(game.time);
                                            const timeStr = gameDate.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });

                                            // Format game.time to YYYY-MM-DD in Taiwan Time
                                            const gameDateStr = gameDate.toLocaleDateString('zh-TW', {
                                                year: 'numeric',
                                                month: '2-digit',
                                                day: '2-digit',
                                                timeZone: 'Asia/Taipei'
                                            }).replace(/\//g, '-'); // Expected format: YYYY-MM-DD

                                            // If the actual game time date differs from the scheduled date (game.date), show the date
                                            const isDifferentDate = game.date !== gameDateStr;

                                            return (
                                                <>
                                                    {timeStr}
                                                    {isDifferentDate && (
                                                        <span className="ml-1 text-[9px] text-cyan-600 dark:text-cyan-300">
                                                            ({gameDate.toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' })})
                                                        </span>
                                                    )}
                                                </>
                                            );
                                        })()} @ {game.stadium}
                                    </span>
                                </div>

                                <div className="flex items-center justify-between">
                                    {/* Away Team */}
                                    <div className="flex-1 text-left">
                                        <div className={`font-bold text-sm transition-transform group-hover:scale-105 ${TEAM_COLORS[game.away] || 'text-slate-900 dark:text-white'}`}>
                                            {game.away}
                                        </div>
                                    </div>

                                    {/* Score / VS / Status */}
                                    <div className="px-2 text-xs font-bold">
                                        {game.is_postponed ? (
                                            <span className="px-1.5 py-0.5 rounded text-[10px] text-red-700 bg-red-100 dark:text-red-400 dark:bg-red-900/30">延賽</span>
                                        ) : game.away_team_score != null && game.home_team_score != null ? (
                                            <div className="flex items-center gap-1.5">
                                                <span className={`text-base font-black tabular-nums ${scoreClass(game.away_team_score, game.home_team_score)}`}>
                                                    {game.away_team_score}
                                                </span>
                                                <span className="text-[10px] text-slate-400 dark:text-slate-600">:</span>
                                                <span className={`text-base font-black tabular-nums ${scoreClass(game.home_team_score, game.away_team_score)}`}>
                                                    {game.home_team_score}
                                                </span>
                                            </div>
                                        ) : (
                                            <span className="text-slate-400 dark:text-slate-600 transition-colors">VS</span>
                                        )}
                                    </div>

                                    {/* Home Team */}
                                    <div className="flex-1 text-right">
                                        <div className={`font-bold text-sm transition-transform group-hover:scale-105 ${TEAM_COLORS[game.home] || 'text-slate-900 dark:text-white'}`}>
                                            {game.home}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {openGame && <GameBoxModal game={openGame} onClose={() => setOpenGame(null)} />}

            {/* Footer */}
            <div className="bg-slate-50 border-slate-200 dark:bg-slate-900/80 dark:border-white/5 p-2 text-center border-t rounded-b-xl">
                <a
                    href="https://www.cpbl.com.tw"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-slate-500 hover:text-cyan-600 dark:hover:text-cyan-300 transition-colors tracking-wider font-bold flex items-center justify-center gap-1"
                >
                    中職官方網站
                    <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" /></svg>
                </a>
            </div>
        </div>
        </div>
    );
}
