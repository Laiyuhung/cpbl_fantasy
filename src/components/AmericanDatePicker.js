'use client';
import Dropdown from '@/components/Dropdown'
import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Calendar as CalendarIcon, Clock, ChevronLeft, ChevronRight, X } from 'lucide-react';

const DEFAULT_MINUTE_OPTIONS = [0, 15, 30, 45];

// minuteOptions：可選的分鐘（例如 [0, 30] 只能整點／半點）。送出的值一律對齊到這些分鐘。
// minLabel：最早可選時間的規則說明（例如「距離現在至少 48 小時」），顯示在日曆下方與自動調整的提示裡。
export default function AmericanDatePicker({ value, onChange, minDate, maxDate, disabled, className, minuteOptions = DEFAULT_MINUTE_OPTIONS, minLabel = '' }) {
    const [show, setShow] = useState(false);
    const [notice, setNotice] = useState(''); // 選到的值被自動調整時的說明（下一次正常選擇就清掉）
    const [viewDate, setViewDate] = useState(new Date()); // Calendar view month
    const [popupPosition, setPopupPosition] = useState({ top: 0, left: 0 });
    const containerRef = useRef(null);
    const inputRef = useRef(null);

    // Parse input value
    const dateValue = value ? new Date(value) : null;
    const isValidDate = dateValue && !isNaN(dateValue.getTime());

    // Initialize view date from value or minDate or today
    useEffect(() => {
        if (show) {
            if (isValidDate) {
                setViewDate(new Date(dateValue));
            } else if (minDate) {
                setViewDate(new Date(minDate));
            } else {
                setViewDate(new Date());
            }
            // Calculate popup position (fixed positioning uses viewport coordinates)
            updatePosition();
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在開啟日曆時依當下的日期值設定檢視月份，之後使用者翻月不應被重設
    }, [show]);

    // Recalculate position on scroll/resize so popup stays anchored to the input
    const updatePosition = () => {
        if (inputRef.current) {
            const rect = inputRef.current.getBoundingClientRect();
            const popupHeight = 380; // approximate popup height
            const viewportHeight = window.innerHeight;
            // If there's not enough space below, show above
            const spaceBelow = viewportHeight - rect.bottom;
            const showAbove = spaceBelow < popupHeight && rect.top > popupHeight;
            setPopupPosition({
                top: showAbove ? rect.top - popupHeight - 8 : rect.bottom + 8,
                left: Math.max(8, Math.min(rect.left, window.innerWidth - 316)) // keep within viewport
            });
        }
    };

    useEffect(() => {
        if (!show) return;
        const handleScrollOrResize = () => updatePosition();
        window.addEventListener('scroll', handleScrollOrResize, true);
        window.addEventListener('resize', handleScrollOrResize);
        return () => {
            window.removeEventListener('scroll', handleScrollOrResize, true);
            window.removeEventListener('resize', handleScrollOrResize);
        };
    }, [show]);

    // Click outside to close (check both container and portal popup)
    useEffect(() => {
        const handleClickOutside = (event) => {
            const popupEl = document.getElementById('datepicker-portal-popup');
            if (containerRef.current && !containerRef.current.contains(event.target) &&
                (!popupEl || !popupEl.contains(event.target))) {
                setShow(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    // Helpers
    const getDaysInMonth = (year, month) => new Date(year, month + 1, 0).getDate();
    const getFirstDayOfMonth = (year, month) => new Date(year, month, 1).getDay();

    const handleDateClick = (day) => {
        const newDate = new Date(viewDate.getFullYear(), viewDate.getMonth(), day);

        // Preserve time from current value or default to 12:00 PM
        if (isValidDate) {
            newDate.setHours(dateValue.getHours(), dateValue.getMinutes());
        } else {
            newDate.setHours(12, 0);
        }

        // Check minDate
        if (minDate && newDate < new Date(minDate)) {
            // If selected date is before minDate (considering time), maybe just set date part and adjust time?
            // Simplified: Just allow setting date, time might be invalid, validation handles it externally?
            // Or auto-adjust time to minDate time if same day?
        }

        emitChange(newDate);
    };

    const handleTimeChange = (type, val) => {
        const current = isValidDate ? new Date(dateValue) : new Date();
        // If no value yet, use today or minDate
        if (!isValidDate && minDate) {
            current.setTime(new Date(minDate).getTime());
        }

        if (type === 'hour') {
            let h = parseInt(val);
            const isPM = current.getHours() >= 12;
            // Handle 12-hour format logic if needed or just use 0-23 inputs?
            // Let's use simple dropdowns for HH (1-12) + AM/PM
        }

        // Actually, let's just construct new date
        let newDate = new Date(current);

        // Get current AM/PM status
        let hours = newDate.getHours();
        let isPm = hours >= 12;
        if (type === 'ampm') {
            if (val === 'PM' && !isPm) hours += 12;
            else if (val === 'AM' && isPm) hours -= 12;
        } else if (type === 'hour') {
            let h = parseInt(val);
            if (h === 12) h = 0; // treat 12 as 0 temp
            if (isPm) h += 12;
            hours = h;
        } else if (type === 'minute') {
            newDate.setMinutes(parseInt(val));
        }

        newDate.setHours(hours);
        emitChange(newDate);
    };

    const emitChange = (rawDate) => {
        // 分鐘不在可選範圍就往下對齊到最近的可選分鐘（例如 :15 → :00），秒數歸零
        const date = new Date(rawDate);
        date.setSeconds(0, 0);
        let adjusted = '';
        if (!minuteOptions.includes(date.getMinutes())) {
            const floor = [...minuteOptions].sort((a, b) => a - b).filter((m) => m <= date.getMinutes()).pop();
            date.setMinutes(floor ?? minuteOptions[0]);
            adjusted = `分鐘已自動調整為可選的時間（${minuteOptions.map((m) => m.toString().padStart(2, '0')).join('、')} 分）`;
        }
        // 早於最早可選時間（minDate）就直接拉到最早可選時間，選擇當下就不會選到不合規的時間
        if (minDate) {
            const min = new Date(minDate);
            if (!Number.isNaN(min.getTime()) && date < min) {
                date.setTime(min.getTime());
                adjusted = `選的時間太早，已自動調整為最早可選時間：${formatDisplay(min)}${minLabel ? `（${minLabel}）` : ''}`;
            }
        }
        setNotice(adjusted);
        // Format to YYYY-MM-DDTHH:mm
        const pad = (n) => n.toString().padStart(2, '0');
        const isoString = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
        onChange(isoString);
    };

    // Rendering
    const monthLabel = (date) => `${date.getFullYear()} 年 ${date.getMonth() + 1} 月`;

    const daysInMonth = getDaysInMonth(viewDate.getFullYear(), viewDate.getMonth());
    const firstDay = getFirstDayOfMonth(viewDate.getFullYear(), viewDate.getMonth());
    const days = [];
    for (let i = 0; i < firstDay; i++) days.push(null);
    for (let i = 1; i <= daysInMonth; i++) days.push(i);

    // Time values
    const hours = dateValue ? (dateValue.getHours() % 12 || 12) : 12;
    const minutes = dateValue ? dateValue.getMinutes() : 0;
    const ampm = dateValue ? (dateValue.getHours() >= 12 ? 'PM' : 'AM') : 'AM';

    const formatDisplay = (date) => {
        if (!date) return '';
        return date.toLocaleString('zh-TW', {
            year: 'numeric',
            month: 'numeric',
            day: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
            hour12: true
        });
    };

    return (
        <div className={`relative ${className}`} ref={containerRef}>
            {/* Input Display */}
            <div
                ref={inputRef}
                onClick={() => !disabled && setShow(!show)}
                className={`flex items-center justify-between w-full px-3 py-2.5 bg-white dark:bg-slate-800/80 border rounded-xl cursor-pointer transition-colors ${disabled ? 'opacity-50 cursor-not-allowed border-slate-200 dark:border-white/5' : 'border-slate-300 dark:border-white/10 hover:border-cyan-500'}`}
            >
                <span className={`text-sm ${isValidDate ? 'text-slate-900 dark:text-white' : 'text-slate-400'}`}>
                    {isValidDate ? formatDisplay(dateValue) : '選擇日期與時間'}
                </span>
                <CalendarIcon className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
            </div>

            {notice && <p data-testid="picker-notice" role="status" className="mt-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400">⚠ {notice}</p>}

            {/* Popup via Portal */}
            {show && typeof document !== 'undefined' && createPortal(
                <div
                    id="datepicker-portal-popup"
                    style={{ position: 'fixed', top: popupPosition.top, left: popupPosition.left, zIndex: 9999 }}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 rounded-2xl shadow-2xl p-4 w-[300px] animate-scaleIn"
                >
                    {/* Header */}
                    <div className="flex items-center justify-between mb-4">
                        <button
                            type="button"
                            onClick={() => setViewDate(new Date(viewDate.setMonth(viewDate.getMonth() - 1)))}
                            className="p-1 hover:bg-slate-100 dark:hover:bg-white/10 rounded text-cyan-600 dark:text-cyan-300 transition-colors"
                        >
                            <ChevronLeft className="w-5 h-5" />
                        </button>
                        <span className="font-bold text-slate-900 dark:text-white">
                            {monthLabel(viewDate)}
                        </span>
                        <button
                            type="button"
                            onClick={() => setViewDate(new Date(viewDate.setMonth(viewDate.getMonth() + 1)))}
                            className="p-1 hover:bg-slate-100 dark:hover:bg-white/10 rounded text-cyan-600 dark:text-cyan-300 transition-colors"
                        >
                            <ChevronRight className="w-5 h-5" />
                        </button>
                    </div>

                    {/* Days Grid */}
                    <div className="grid grid-cols-7 gap-1 mb-4 text-center">
                        {['日', '一', '二', '三', '四', '五', '六'].map(d => (
                            <div key={d} className="text-xs font-bold text-slate-400 py-1">{d}</div>
                        ))}
                        {days.map((day, i) => {
                            if (day === null) return <div key={`empty-${i}`} />;

                            const currentDayDate = new Date(viewDate.getFullYear(), viewDate.getMonth(), day);
                            const isSelected = isValidDate &&
                                dateValue.getDate() === day &&
                                dateValue.getMonth() === viewDate.getMonth() &&
                                dateValue.getFullYear() === viewDate.getFullYear();

                            const isToday = new Date().toDateString() === currentDayDate.toDateString();
                            const isDisabled = (minDate && new Date(currentDayDate.setHours(23, 59, 59, 999)) < new Date(minDate)) ||
                                (maxDate && new Date(viewDate.getFullYear(), viewDate.getMonth(), day, 0, 0, 0) > new Date(maxDate));

                            return (
                                <button
                                    key={day}
                                    type="button"
                                    disabled={isDisabled}
                                    onClick={() => handleDateClick(day)}
                                    className={`
                    text-sm p-1 rounded-full transition-all
                    ${isSelected ? 'bg-cyan-500 text-slate-950 font-bold shadow-lg shadow-cyan-500/30' : ''}
                    ${!isSelected && !isDisabled ? 'hover:bg-cyan-500/15 text-slate-700 dark:text-slate-300' : ''}
                    ${isDisabled ? 'text-slate-300 dark:text-slate-700 cursor-not-allowed' : ''}
                    ${isToday && !isSelected ? 'border border-cyan-500/60' : ''}
                  `}
                                >
                                    {day}
                                </button>
                            );
                        })}
                    </div>

                    {/* Time Picker */}
                    <div className="border-t border-slate-200 dark:border-white/10 pt-3 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                            <Clock className="w-4 h-4 text-cyan-600 dark:text-cyan-400" />
                            <Dropdown
                                value={hours}
                                onChange={(e) => handleTimeChange('hour', e.target.value)}
                                className="bg-slate-100 dark:bg-slate-800 border-none rounded text-slate-900 dark:text-white text-sm p-1 cursor-pointer focus:ring-1 focus:ring-cyan-500"
                            >
                                {Array.from({ length: 12 }, (_, i) => i + 1).map(h => (
                                    <option key={h} value={h}>{h}</option>
                                ))}
                            </Dropdown>
                            <span className="text-slate-700 dark:text-white">:</span>
                            <Dropdown
                                value={minutes}
                                onChange={(e) => handleTimeChange('minute', e.target.value)}
                                className="bg-slate-100 dark:bg-slate-800 border-none rounded text-slate-900 dark:text-white text-sm p-1 cursor-pointer focus:ring-1 focus:ring-cyan-500"
                            >
                                {minuteOptions.map(m => (
                                    <option key={m} value={m}>{m.toString().padStart(2, '0')}</option>
                                ))}
                                {!minuteOptions.includes(minutes) && (
                                    <option value={minutes}>{minutes.toString().padStart(2, '0')}</option>
                                )}
                            </Dropdown>
                            <Dropdown
                                value={ampm}
                                onChange={(e) => handleTimeChange('ampm', e.target.value)}
                                className="bg-slate-100 dark:bg-slate-800 border-none rounded text-slate-900 dark:text-white text-sm p-1 cursor-pointer focus:ring-1 focus:ring-cyan-500"
                            >
                                <option value="AM">上午</option>
                                <option value="PM">下午</option>
                            </Dropdown>
                        </div>
                        <button
                            type="button"
                            onClick={() => setShow(false)}
                            className="text-xs font-bold text-cyan-600 dark:text-cyan-300 hover:text-cyan-500"
                        >
                            完成
                        </button>
                    </div>
                    {minDate && !Number.isNaN(new Date(minDate).getTime()) && (
                        <p data-testid="picker-min-hint" className="mt-2 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                            最早可選：{formatDisplay(new Date(minDate))}{minLabel ? `（${minLabel}）` : ''}
                        </p>
                    )}
                    {notice && <p data-testid="picker-popup-notice" className="mt-1 text-[11px] font-semibold leading-snug text-amber-600 dark:text-amber-400">{notice}</p>}
                </div>,
                document.body
            )}
        </div>
    );
}
