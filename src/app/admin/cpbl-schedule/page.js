'use client';

import { useState, useEffect } from 'react';

export default function CpblScheduleAdmin() {
    // Stage 1: Series Configuration
    const [config, setConfig] = useState({
        startDate: '',
        startGameNo: '',
        count: 3,
        time: '18:35',
        homeTeam: '',
        awayTeam: '',
        stadium: '',
        majorGame: true,
        stage: 'regular_season'
    });

    // Stage 2: Generated Games (Editable)
    const [games, setGames] = useState([]);

    // Existing Schedule (Sidebar)
    const [existingSchedule, setExistingSchedule] = useState([]);
    const [editingId, setEditingId] = useState(null); // UUID of game being edited
    const [editForm, setEditForm] = useState({}); // Form data for editing
    const [scheduleTab, setScheduleTab] = useState('major'); // 'major' or 'minor'
    const [stageTab, setStageTab] = useState('regular_season'); // 'regular_season' or 'spring_training'

    const [loading, setLoading] = useState(false);
    const [fetching, setFetching] = useState(false);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState('');

    // Teams List
    const teams = [
        '統一獅', '中信兄弟', '樂天桃猿',
        '富邦悍將', '味全龍', '台鋼雄鷹'
    ];

    const teamColors = {
        '統一獅': 'text-orange-600 dark:text-orange-400',
        '中信兄弟': 'text-yellow-600 dark:text-yellow-400',
        '樂天桃猿': 'text-rose-600 dark:text-rose-400',
        '富邦悍將': 'text-blue-600 dark:text-blue-400',
        '味全龍': 'text-red-600 dark:text-red-500',
        '台鋼雄鷹': 'text-green-600 dark:text-green-500',
    };

    // --- Data Fetching ---
    const fetchSchedule = async (date = null) => {
        setFetching(true);
        try {
            const url = date ? `/api/admin/cpbl-schedule?date=${date}` : '/api/admin/cpbl-schedule';
            const res = await fetch(url);
            const data = await res.json();
            if (data.success) {
                setExistingSchedule(data.data || []);
            }
        } catch (err) {
            console.error('Failed to fetch schedule:', err);
        } finally {
            setFetching(false);
        }
    };

    useEffect(() => {
        fetchSchedule();
    }, []);

    // --- Handlers ---

    const handleConfigChange = (e) => {
        const { name, value } = e.target;
        setConfig(prev => ({ ...prev, [name]: value }));
    };

    const handleGenerate = (e) => {
        e.preventDefault();
        setMessage('');

        if (!config.startDate || !config.startGameNo || !config.count || !config.homeTeam || !config.awayTeam) {
            setMessage('請填寫所有必填的設定欄位。');
            return;
        }

        const generatedGames = [];
        const start = new Date(config.startDate);
        let startNo = parseInt(config.startGameNo, 10);
        let count = parseInt(config.count, 10);

        for (let i = 0; i < count; i++) {
            const gameDate = new Date(start);
            gameDate.setDate(gameDate.getDate() + i);
            const dateStr = gameDate.toISOString().split('T')[0];

            const defaultTime = config.time;

            generatedGames.push({
                date: dateStr,
                game_no: startNo + i,
                time: defaultTime,
                home: config.homeTeam,
                away: config.awayTeam,
                stadium: config.stadium,
                major_game: config.majorGame,
                stage: config.stage
            });
        }
        setGames(generatedGames);
    };

    const handleGameChange = (index, field, value) => {
        const newGames = [...games];
        newGames[index] = { ...newGames[index], [field]: value };
        setGames(newGames);
    };

    const handleReset = () => {
        setGames([]);
        setMessage('');
    };

    const handleSubmit = async () => {
        setLoading(true);
        setMessage('');

        try {
            const res = await fetch('/api/admin/cpbl-schedule', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ schedules: games })
            });

            const data = await res.json();

            if (data.success) {
                setMessage(`已成功新增 ${data.count} 場賽事！`);
                const lastGame = games[games.length - 1];
                const nextNo = parseInt(lastGame.game_no) + 1;

                setConfig(prev => ({
                    ...prev,
                    startGameNo: nextNo,
                }));
                setGames([]);
                fetchSchedule();
            } else {
                setMessage(`Error: ${data.error}`);
            }

        } catch (err) {
            console.error(err);
            setMessage('發生未預期的錯誤。');
        } finally {
            setLoading(false);
        }
    };

    // --- Sidebar Editing Handlers ---

    const startEditing = (game) => {
        setEditingId(game.uuid);

        // Convert UTC timestamp to HH:mm for the time input
        let timeStr = game.time;
        if (game.time && game.time.includes('T')) {
            const dateObj = new Date(game.time);
            // Format to HH:mm (24-hour) in Taiwan Time
            timeStr = dateObj.toLocaleTimeString('zh-TW', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
                timeZone: 'Asia/Taipei'
            });
        }

        setEditForm({
            ...game,
            time: timeStr, // Set straightforward HH:mm for the input
            major_game: game.major_game !== false // Default to true if undefined
        });
    };

    const cancelEditing = () => {
        setEditingId(null);
        setEditForm({});
    };

    const handleEditChange = (field, value) => {
        setEditForm(prev => ({ ...prev, [field]: value }));
    };

    const saveEdit = async () => {
        setSaving(true);
        try {
            const payload = { uuid: editingId, updates: editForm };

            // If postponed and reschedule info is filled, add it to payload
            if (editForm.is_postponed && editForm.rescheduleDate && editForm.rescheduleTime) {
                payload.reschedule = {
                    date: editForm.rescheduleDate,
                    time: editForm.rescheduleTime,
                    stadium: editForm.rescheduleStadium
                };
            }

            const res = await fetch('/api/admin/cpbl-schedule', {
                method: 'PUT', // We added PUT support to the API
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });

            const data = await res.json();
            if (data.success) {
                // Update local state to reflect change without full refresh
                // API returns the updated row with proper UTC time
                setExistingSchedule(prev => prev.map(g => g.uuid === editingId ? data.data : g));
                setEditingId(null);
            } else {
                alert(`更新失敗：${data.error}`);
            }
        } catch (err) {
            console.error(err);
            alert('更新失敗');
        } finally {
            setSaving(false);
        }
    };

    // --- Render ---

    return (
        <div className="p-4 md:p-8 flex flex-col md:flex-row gap-8">
            {/* ... (Left Side omitted as it works with plain inputs) ... */}
            <div className="flex-1 max-w-4xl">
                {/* ... Content ... */}
                <h1 className="text-3xl font-bold mb-6 text-cyan-600 dark:text-cyan-400">中職賽程批次新增</h1>
                {/* ... */}
                {games.length === 0 && (
                    <div className="bg-white/90 dark:bg-slate-900/70 rounded-2xl p-6 shadow-sm border border-slate-200 dark:border-slate-700 mb-8 backdrop-blur">
                        {/* ... Stage 1 Form ... */}
                        {/* ... */}
                        <form onSubmit={handleGenerate} className="space-y-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                {/* Row 1 */}
                                <div>
                                    <label className="block text-sm font-medium text-slate-500 dark:text-slate-400 mb-1">開始日期</label>
                                    <input
                                        type="date"
                                        name="startDate"
                                        value={config.startDate}
                                        onChange={handleConfigChange}
                                        className="w-full bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-cyan-500/60 outline-none text-slate-900 dark:text-white"
                                        required
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-slate-500 dark:text-slate-400 mb-1">起始場次編號</label>
                                    <input
                                        type="number"
                                        name="startGameNo"
                                        value={config.startGameNo}
                                        onChange={handleConfigChange}
                                        className="w-full bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-cyan-500/60 outline-none text-slate-900 dark:text-white"
                                        placeholder="例如：1"
                                        required
                                    />
                                </div>
                                {/* Row 2 */}
                                <div>
                                    <label className="block text-sm font-medium text-slate-500 dark:text-slate-400 mb-1">場次數量</label>
                                    <input
                                        type="number"
                                        name="count"
                                        value={config.count}
                                        onChange={handleConfigChange}
                                        className="w-full bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-cyan-500/60 outline-none text-slate-900 dark:text-white"
                                        min="1"
                                        max="10"
                                        required
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-slate-500 dark:text-slate-400 mb-1">預設時間</label>
                                    <input
                                        type="time"
                                        name="time"
                                        value={config.time}
                                        onChange={handleConfigChange}
                                        className="w-full bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-cyan-500/60 outline-none text-slate-900 dark:text-white"
                                        required
                                    />
                                </div>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                <div>
                                    <label className="block text-sm font-medium text-slate-500 dark:text-slate-400 mb-1">客隊</label>
                                    <select
                                        name="awayTeam"
                                        value={config.awayTeam}
                                        onChange={handleConfigChange}
                                        className="w-full bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-cyan-500/60 outline-none text-slate-900 dark:text-white"
                                        required
                                    >
                                        <option value="">選擇球隊</option>
                                        {teams.map(t => <option key={t} value={t}>{t}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-slate-500 dark:text-slate-400 mb-1">主隊</label>
                                    <select
                                        name="homeTeam"
                                        value={config.homeTeam}
                                        onChange={handleConfigChange}
                                        className="w-full bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-cyan-500/60 outline-none text-slate-900 dark:text-white"
                                        required
                                    >
                                        <option value="">選擇球隊</option>
                                        {teams.map(t => <option key={t} value={t}>{t}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-sm font-medium text-slate-500 dark:text-slate-400 mb-1">球場</label>
                                    <input
                                        type="text"
                                        name="stadium"
                                        value={config.stadium}
                                        onChange={handleConfigChange}
                                        className="w-full bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-700 rounded-lg px-4 py-2 focus:ring-2 focus:ring-cyan-500/60 outline-none text-slate-900 dark:text-white"
                                        placeholder="例如：台北大巨蛋"
                                    />
                                </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-4 md:gap-6 mt-4">
                                <div className="flex items-center gap-3">
                                    <input
                                        type="checkbox"
                                        id="majorGame"
                                        name="majorGame"
                                        checked={config.majorGame}
                                        onChange={(e) => setConfig(prev => ({ ...prev, majorGame: e.target.checked }))}
                                        className="w-5 h-5 rounded border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-700/60 text-cyan-600 focus:ring-2 focus:ring-cyan-500/60"
                                    />
                                    <label htmlFor="majorGame" className="text-sm font-medium text-slate-700 dark:text-slate-300">一軍 (Major League)</label>
                                </div>
                                <div className="flex items-center gap-2">
                                    <label className="text-sm font-medium text-slate-500 dark:text-slate-400">賽事階段：</label>
                                    <select
                                        name="stage"
                                        value={config.stage}
                                        onChange={handleConfigChange}
                                        className="bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-1.5 text-sm focus:ring-2 focus:ring-cyan-500/60 outline-none text-slate-900 dark:text-white"
                                    >
                                        <option value="regular_season">例行賽</option>
                                        <option value="spring_training">春訓</option>
                                    </select>
                                </div>
                            </div>

                            <div className="pt-4">
                                <button
                                    type="submit"
                                    className="w-full py-3 px-4 rounded-lg font-bold text-white bg-cyan-600 hover:bg-cyan-500 hover:shadow-lg transition-all dark:bg-cyan-500 dark:hover:bg-cyan-400 dark:text-slate-950"
                                >
                                    產生表單
                                </button>
                            </div>
                        </form>
                    </div>
                )}

                {/* STAGE 2: EDIT GAMES */}
                {games.length > 0 && (
                    <div className="space-y-4">
                        <div className="flex justify-between items-center">
                            <h2 className="text-xl font-bold text-cyan-700 dark:text-cyan-300">Generated Games ({games.length})</h2>
                            <button onClick={handleReset} className="text-sm text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300">全部清除</button>
                        </div>
                        {games.map((game, idx) => (
                            <div key={idx} className="bg-white/90 dark:bg-slate-900/70 rounded-2xl p-4 shadow-sm border border-slate-200 dark:border-slate-700 grid grid-cols-2 sm:flex sm:flex-wrap gap-3 md:gap-4 items-end backdrop-blur">
                                <div>
                                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">日期</label>
                                    <input
                                        type="date"
                                        value={game.date}
                                        onChange={(e) => handleGameChange(idx, 'date', e.target.value)}
                                        className="bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-700 rounded px-2 py-1 text-sm text-slate-900 dark:text-white"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">場次</label>
                                    <input
                                        type="number"
                                        value={game.game_no}
                                        onChange={(e) => handleGameChange(idx, 'game_no', parseInt(e.target.value))}
                                        className="w-20 bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-700 rounded px-2 py-1 text-sm text-slate-900 dark:text-white"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">時間</label>
                                    <input
                                        type="time"
                                        value={game.time}
                                        onChange={(e) => handleGameChange(idx, 'time', e.target.value)}
                                        className="bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-700 rounded px-2 py-1 text-sm text-slate-900 dark:text-white"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">客</label>
                                    <select
                                        value={game.away}
                                        onChange={(e) => handleGameChange(idx, 'away', e.target.value)}
                                        className="bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-700 rounded px-2 py-1 text-sm text-slate-900 dark:text-white"
                                    >
                                        {teams.map(t => <option key={t} value={t}>{t}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">主</label>
                                    <select
                                        value={game.home}
                                        onChange={(e) => handleGameChange(idx, 'home', e.target.value)}
                                        className="bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-700 rounded px-2 py-1 text-sm text-slate-900 dark:text-white"
                                    >
                                        {teams.map(t => <option key={t} value={t}>{t}</option>)}
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">球場</label>
                                    <input
                                        type="text"
                                        value={game.stadium || ''}
                                        onChange={(e) => handleGameChange(idx, 'stadium', e.target.value)}
                                        className="bg-slate-100 dark:bg-slate-700/60 border border-slate-200 dark:border-slate-700 rounded px-2 py-1 text-sm text-slate-900 dark:text-white"
                                    />
                                </div>
                                <div className="flex items-center gap-2">
                                    <input
                                        type="checkbox"
                                        id={`major_${idx}`}
                                        checked={game.major_game !== false}
                                        onChange={(e) => handleGameChange(idx, 'major_game', e.target.checked)}
                                        className="rounded border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-700/60 text-slate-900 dark:text-white"
                                    />
                                    <label htmlFor={`major_${idx}`} className="text-xs text-cyan-600 dark:text-cyan-400">一軍</label>
                                </div>
                            </div>
                        ))}
                        <div className="flex gap-4 mt-6">
                            <button onClick={handleReset} className="flex-1 py-3 px-4 rounded-lg font-bold bg-slate-100 dark:bg-slate-700/60 hover:bg-slate-200 dark:hover:bg-slate-600/80 transition-all">
                                取消
                            </button>
                            <button onClick={handleSubmit} disabled={loading} className="flex-1 py-3 px-4 rounded-lg font-bold bg-green-600 hover:bg-green-500 transition-all disabled:opacity-50">
                                {loading ? 'Inserting...' : `Insert ${games.length} Games`}
                            </button>
                        </div>
                        {message && <div className={`p-3 rounded-lg ${message.includes('Error') ? 'bg-red-50 dark:bg-red-900/50 text-red-700 dark:text-red-300' : 'bg-green-50 dark:bg-green-900/50 text-green-700 dark:text-green-300'}`}>{message}</div>}
                    </div>
                )}
            </div>

            {/* SIDEBAR (Existing Schedule) - Right Side */}
            <div className="w-full md:w-96 bg-white/90 dark:bg-slate-900/70 p-4 rounded-2xl border border-slate-200 dark:border-slate-700 h-fit max-h-[calc(100vh-2rem)] overflow-y-auto md:ml-auto backdrop-blur">
                {/* ... Header ... */}
                <div className="flex justify-between items-center mb-4 pb-2 border-b border-slate-200 dark:border-slate-700">
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white">近期賽事</h3>
                    <div className="flex gap-2">
                        <button
                            onClick={() => {
                                const today = new Date().toLocaleDateString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/\//g, '-');
                                fetchSchedule(today);
                            }}
                            className="text-xs px-2 py-1 bg-cyan-50 text-cyan-700 hover:bg-cyan-100 dark:bg-cyan-500/20 dark:text-cyan-200 dark:hover:bg-cyan-500/30 rounded transition-colors"
                            disabled={fetching}
                        >
                            今天
                        </button>
                        <button
                            onClick={() => fetchSchedule()}
                            className="text-xs text-cyan-600 dark:text-cyan-400 hover:text-cyan-700 dark:hover:text-cyan-300"
                            disabled={fetching}
                        >
                            {fetching ? '…' : '重新整理'}
                        </button>
                    </div>
                </div>

                {/* Major/Minor Tabs */}
                <div className="flex mb-4 bg-slate-50/80 dark:bg-slate-900/50 rounded-lg p-1">
                    <button
                        onClick={() => setScheduleTab('major')}
                        className={`flex-1 py-2 px-3 text-sm font-bold rounded-md transition-all ${scheduleTab === 'major'
                            ? 'bg-cyan-600 text-white shadow-lg dark:bg-cyan-500 dark:hover:bg-cyan-400 dark:text-slate-950'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-600/80'
                            }`}
                    >
                        一軍 (Major)
                    </button>
                    <button
                        onClick={() => setScheduleTab('minor')}
                        className={`flex-1 py-2 px-3 text-sm font-bold rounded-md transition-all ${scheduleTab === 'minor'
                            ? 'bg-slate-100 dark:bg-slate-700/60 text-slate-700 dark:text-white shadow-lg'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-600/80'
                            }`}
                    >
                        二軍 (Minor)
                    </button>
                </div>

                {/* Stage Tabs */}
                <div className="flex mb-4 bg-slate-50/80 dark:bg-slate-900/50 rounded-lg p-1">
                    <button
                        onClick={() => setStageTab('regular_season')}
                        className={`flex-1 py-1.5 px-3 text-xs font-bold rounded-md transition-all ${stageTab === 'regular_season'
                            ? 'bg-cyan-600 text-white shadow-lg dark:bg-cyan-500 dark:hover:bg-cyan-400 dark:text-slate-950'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-600/80'
                            }`}
                    >
                        例行賽
                    </button>
                    <button
                        onClick={() => setStageTab('spring_training')}
                        className={`flex-1 py-1.5 px-3 text-xs font-bold rounded-md transition-all ${stageTab === 'spring_training'
                            ? 'bg-emerald-600 text-white shadow-lg'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-600/80'
                            }`}
                    >
                        春訓
                    </button>
                </div>

                {existingSchedule.filter(g => {
                    const majorMatch = scheduleTab === 'major' ? g.major_game !== false : g.major_game === false;
                    const stageMatch = stageTab === 'spring_training' ? g.stage === 'spring_training' : g.stage !== 'spring_training';
                    return majorMatch && stageMatch;
                }).length === 0 ? (
                    <p className="text-slate-500 text-sm text-center py-4">沒有賽事。</p>
                ) : (
                    <div className="space-y-3">
                        {existingSchedule.filter(g => {
                            const majorMatch = scheduleTab === 'major' ? g.major_game !== false : g.major_game === false;
                            const stageMatch = stageTab === 'spring_training' ? g.stage === 'spring_training' : g.stage !== 'spring_training';
                            return majorMatch && stageMatch;
                        }).map((game) => (
                            <div key={game.uuid || game.id} className="bg-slate-100 dark:bg-slate-700/50 p-3 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600/80 transition-colors relative group">
                                {editingId === game.uuid ? (
                                    // EDIT MODE
                                    <div className="space-y-2">
                                        <div className="flex gap-2">
                                            <input
                                                type="number"
                                                className="w-16 bg-white dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-900 dark:text-white"
                                                value={editForm.game_no}
                                                onChange={(e) => handleEditChange('game_no', e.target.value)}
                                            />
                                            <input
                                                type="date"
                                                className="flex-1 bg-white dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-900 dark:text-white"
                                                value={editForm.date}
                                                onChange={(e) => handleEditChange('date', e.target.value)}
                                            />
                                            <input
                                                type="time"
                                                className="w-20 bg-white dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-900 dark:text-white"
                                                value={editForm.time}
                                                onChange={(e) => handleEditChange('time', e.target.value)}
                                            />
                                        </div>
                                        {/* ... (Other edit fields) ... */}
                                        <div className="flex gap-2">
                                            <select
                                                className="flex-1 bg-white dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-900 dark:text-white"
                                                value={editForm.away}
                                                onChange={(e) => handleEditChange('away', e.target.value)}
                                            >
                                                {teams.map(t => <option key={t} value={t}>{t}</option>)}
                                            </select>
                                            <span className="text-xs self-center">@</span>
                                            <select
                                                className="flex-1 bg-white dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-900 dark:text-white"
                                                value={editForm.home}
                                                onChange={(e) => handleEditChange('home', e.target.value)}
                                            >
                                                {teams.map(t => <option key={t} value={t}>{t}</option>)}
                                            </select>
                                        </div>
                                        <div className="flex flex-col gap-2 bg-slate-50/80 dark:bg-slate-900/50 p-2 rounded border border-slate-200 dark:border-white/5 mt-2">
                                            <div className="flex gap-2 text-xs text-slate-700 dark:text-slate-300 items-center">
                                                <input
                                                    type="checkbox"
                                                    id="major_game"
                                                    checked={editForm.major_game !== false}
                                                    onChange={(e) => handleEditChange('major_game', e.target.checked)}
                                                    className="rounded border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/70"
                                                />
                                                <label htmlFor="major_game" className="font-bold text-cyan-600 dark:text-cyan-400">一軍 (Major)</label>
                                            </div>
                                            <div className="flex gap-2 text-xs text-slate-700 dark:text-slate-300 items-center">
                                                <input
                                                    type="checkbox"
                                                    id="postponed"
                                                    checked={editForm.is_postponed || false}
                                                    onChange={(e) => handleEditChange('is_postponed', e.target.checked)}
                                                    className="rounded border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/70"
                                                />
                                                <label htmlFor="postponed" className="font-bold text-red-600 dark:text-red-400">延賽</label>
                                            </div>

                                            {/* Reschedule Inputs - Only show if Postponed is checked */}
                                            {editForm.is_postponed && (
                                                <div className="pl-4 border-l-2 border-slate-200 dark:border-slate-700 mt-1 space-y-2 animate-in slide-in-from-left-2 duration-200">
                                                    <p className="text-[10px] text-slate-500 dark:text-slate-400 uppercase tracking-wider font-bold">改期至（新增一場）</p>
                                                    <div className="flex gap-2">
                                                        <input
                                                            type="date"
                                                            className="flex-1 bg-white dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-900 dark:text-white"
                                                            value={editForm.rescheduleDate || ''}
                                                            onChange={(e) => handleEditChange('rescheduleDate', e.target.value)}
                                                            placeholder="新日期"
                                                        />
                                                        <input
                                                            type="time"
                                                            className="w-20 bg-white dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-900 dark:text-white"
                                                            value={editForm.rescheduleTime || ''}
                                                            onChange={(e) => handleEditChange('rescheduleTime', e.target.value)}
                                                            placeholder="新時間"
                                                        />
                                                    </div>
                                                    <input
                                                        type="text"
                                                        className="w-full bg-white dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-900 dark:text-white"
                                                        value={editForm.rescheduleStadium || ''}
                                                        onChange={(e) => handleEditChange('rescheduleStadium', e.target.value)}
                                                        placeholder="新球場（選填）"
                                                    />
                                                </div>
                                            )}
                                        </div>
                                        <div>
                                            <input
                                                type="text"
                                                className="w-full bg-white dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded px-1 py-1 text-xs text-slate-900 dark:text-white"
                                                value={editForm.stadium}
                                                onChange={(e) => handleEditChange('stadium', e.target.value)}
                                                placeholder="球場"
                                            />
                                        </div>
                                        <div className="flex gap-2 justify-end mt-2">
                                            <button
                                                onClick={cancelEditing}
                                                className="px-2 py-1 text-xs bg-slate-100 dark:bg-slate-700/60 rounded hover:bg-slate-200 dark:hover:bg-slate-600/80"
                                            >
                                                取消
                                            </button>
                                            <button
                                                onClick={saveEdit}
                                                disabled={saving}
                                                className="px-2 py-1 text-xs bg-green-600 rounded hover:bg-green-500 text-white font-bold"
                                            >
                                                {saving ? '…' : '儲存'}
                                            </button>
                                        </div>
                                    </div>
                                ) : (
                                    // VIEW MODE
                                    <>
                                        <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400 mb-1">
                                            <span>#{game.game_no}</span>
                                            <div className="flex gap-2">
                                                <span>{game.date} {game.time ? new Date(game.time).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei' }) : ''}</span>
                                                {/* Edit Button (Visible on Hover) */}
                                                <button
                                                    onClick={() => startEditing(game)}
                                                    className="opacity-0 group-hover:opacity-100 text-cyan-600 dark:text-cyan-400 hover:text-cyan-700 dark:hover:text-cyan-300 transition-opacity"
                                                >
                                                    編輯
                                                </button>
                                            </div>
                                        </div>
                                        <div className="flex justify-between items-center font-medium text-sm">
                                            <span className={`flex-1 text-left ${teamColors[game.away] || 'text-slate-800 dark:text-slate-200'}`}>
                                                {game.away}
                                            </span>
                                            <span className="text-slate-500 text-xs px-2">@</span>
                                            <span className={`flex-1 text-right ${teamColors[game.home] || 'text-slate-800 dark:text-slate-200'}`}>
                                                {game.home}
                                            </span>
                                        </div>
                                        <div className="flex justify-between items-center mt-1">
                                            <div className="text-xs text-slate-500 truncate max-w-[150px]">
                                                {game.stadium}
                                            </div>
                                            {game.major_game === false && (
                                                <span className="text-xs bg-slate-100 dark:bg-slate-700/50 text-slate-700 dark:text-slate-300 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700">
                                                    二軍
                                                </span>
                                            )}
                                            {game.is_postponed && (
                                                <span className="text-xs bg-red-50 dark:bg-red-900/50 text-red-700 dark:text-red-300 px-1.5 py-0.5 rounded border border-red-800">
                                                    延賽
                                                </span>
                                            )}
                                        </div>
                                    </>
                                )}
                            </div>
                        ))}
                    </div>
                )}
            </div>

        </div>
    );
}
