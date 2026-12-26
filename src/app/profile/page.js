'use client'
import { useState, useEffect } from 'react';
import useConfirm from '@/lib/client/useConfirm';
import { getMyManagerId } from '@/lib/client/currentUser';
import Link from 'next/link';
import { useRouter } from '@/lib/client/navigation';
import PageLoader from '@/components/PageLoader';
import { Chip, INPUT, INPUT_INVALID, PRIMARY_BTN, GHOST_BTN, Notice } from '@/components/leagueForm/ui';

// 這三個小元件必須放在頁面元件外面：放在裡面的話，每次輸入文字重新渲染都會被當成新元件重新掛載，輸入框會失去焦點。
const Spinner = () => (
    <svg className="h-4 w-4 animate-spin" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
    </svg>
);
const Icon = ({ d }) => (
    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={d} /></svg>
);
const ICONS = {
    user: 'M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z',
    mail: 'M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z',
    lock: 'M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z',
    bell: 'M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 10-12 0v3.2a2 2 0 01-.6 1.4L4 17h5m6 0a3 3 0 11-6 0m6 0H9',
    chevron: 'M9 5l7 7-7 7',
};
const Panel = ({ children }) => (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900/70">{children}</section>
);
const Label = ({ htmlFor, children }) => <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">{children}</label>;

// 一列資訊：平常只顯示值，按「編輯」才展開表單
const InfoRow = ({ icon, label, value, badge, editing, onEdit, onCancel, children }) => (
    <div className="px-4 py-4 sm:px-6">
        <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-300"><Icon d={ICONS[icon]} /></span>
            <div className="min-w-0 flex-1">
                <div className="text-xs font-bold tracking-wider text-slate-500 dark:text-slate-400">{label}</div>
                <div className="mt-0.5 flex min-w-0 items-center gap-2">
                    <span className="truncate text-sm font-bold text-slate-900 dark:text-white sm:text-base">{value}</span>
                    {badge}
                </div>
            </div>
            <button type="button" onClick={editing ? onCancel : onEdit} className="shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold text-cyan-700 hover:bg-cyan-500/10 dark:text-cyan-300">
                {editing ? '取消' : '編輯'}
            </button>
        </div>
        {editing && <div className="mt-4 rounded-xl bg-slate-50 p-4 dark:bg-white/5">{children}</div>}
    </div>
);

// 密碼強度（只是提示，不影響送出）
function strengthOf(pw) {
    let n = 0;
    if (pw.length >= 6) n++;
    if (pw.length >= 10) n++;
    if (/[A-Za-z]/.test(pw) && /\d/.test(pw)) n++;
    if (/[^A-Za-z0-9]/.test(pw)) n++;
    return pw ? Math.max(1, n) : 0;
}
const STRENGTH = [null, ['弱', 'bg-red-500', 'text-red-500'], ['普通', 'bg-amber-500', 'text-amber-500'], ['不錯', 'bg-cyan-500', 'text-cyan-500'], ['很強', 'bg-emerald-500', 'text-emerald-500']];

export default function ProfilePage() {
    const { askConfirm, dialog } = useConfirm();
    const router = useRouter();
    const [user, setUser] = useState(null);
    const [myId, setMyId] = useState('');
    const [loading, setLoading] = useState(true);

    // Separate loading states
    const [nameSaving, setNameSaving] = useState(false);
    const [emailSaving, setEmailSaving] = useState(false);
    const [passwordSaving, setPasswordSaving] = useState(false);
    const [loggingOutOthers, setLoggingOutOthers] = useState(false);

    // Profile State
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [emailVerified, setEmailVerified] = useState(false);
    const [emailPassword, setEmailPassword] = useState(''); // 換信箱要再輸入一次目前的密碼

    // Resend State
    const [isResending, setIsResending] = useState(false);

    // Password State
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');

    // UI
    const [tab, setTab] = useState('info'); // info | security
    const [editing, setEditing] = useState(null); // null | 'name' | 'email'
    const [showPw, setShowPw] = useState(false);

    // Messages
    const [message, setMessage] = useState({ type: '', text: '' });

    // Auto-dismiss all messages
    useEffect(() => {
        if (message.text) {
            const timer = setTimeout(() => {
                setMessage({ type: '', text: '' });
            }, 3000);
            return () => clearTimeout(timer);
        }
    }, [message]);

    useEffect(() => {
        const fetchUser = async () => {
            const uid = getMyManagerId() || undefined;

            if (!uid) {
                router.push('/login');
                return;
            }

            try {
                const response = await fetch(`/api/user/profile?user_id=${uid}`, {
                    method: 'GET'
                });
                const data = await response.json();

                if (data.success) {
                    setMyId(uid);
                    setUser(data.user);
                    setName(data.user.name);
                    setEmail(data.user.email_address);
                    setEmailVerified(data.user.email_verified);
                } else {
                    setMessage({ type: 'error', text: '無法載入使用者資料。' });
                }
            } catch (error) {
                console.error('Error loading profile:', error);
                setMessage({ type: 'error', text: '載入個人資料時發生錯誤。' });
            } finally {
                setLoading(false);
            }
        };

        fetchUser();
    }, [router]);

    const handleProfileUpdate = async (type, payload) => {
        if (type === 'name') setNameSaving(true);
        if (type === 'email') setEmailSaving(true);

        setMessage({ type: '', text: '' });

        const uid = getMyManagerId() || undefined;

        try {
            const res = await fetch('/api/user/profile', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ user_id: uid, ...payload })
            });
            const data = await res.json();

            if (data.success) {
                setMessage({ type: 'success', text: data.message || '已更新！' });
                setEditing(null);
                setEmailPassword('');
                setUser((u) => (u ? { ...u, ...(type === 'name' ? { name: payload.name } : { email_address: payload.email }) } : u));
                window.dispatchEvent(new Event('auth-changed'));

                // Reload profile data to get latest status (e.g. if email changed, verified might be false now)
                // Simple refetch or manual update:
                if (type === 'email' && payload.email !== user.email_address) {
                    setEmailVerified(false);
                }
            } else {
                setMessage({ type: 'error', text: data.error || '更新失敗。' });
            }
        } catch (error) {
            setMessage({ type: 'error', text: '發生未預期的錯誤，請稍後再試。' });
        } finally {
            if (type === 'name') setNameSaving(false);
            if (type === 'email') setEmailSaving(false);
        }
    };

    const handleResendVerification = async () => {
        setIsResending(true);
        setMessage({ type: '', text: '' });

        try {
            const res = await fetch('/api/resend-verification', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email })
            });
            const data = await res.json();

            if (res.ok && data.success) {
                setMessage({ type: 'success', text: '驗證信已寄出，請到信箱查看（也看一下垃圾郵件匣）。' });
            } else {
                setMessage({ type: 'error', text: data.error || '寄送失敗。' });
            }
        } catch (error) {
            setMessage({ type: 'error', text: '寄送驗證信時發生錯誤。' });
        } finally {
            setIsResending(false);
        }
    };

    const handlePasswordChange = async (e) => {
        e.preventDefault();
        setPasswordSaving(true);
        setMessage({ type: '', text: '' });

        if (newPassword !== confirmPassword) {
            setMessage({ type: 'error', text: '兩次輸入的新密碼不一致。' });
            setPasswordSaving(false);
            return;
        }

        const uid = getMyManagerId() || undefined;

        try {
            const res = await fetch('/api/user/password', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ user_id: uid, currentPassword, newPassword })
            });
            const data = await res.json();

            if (data.success) {
                setMessage({ type: 'success', text: data.message });
                setCurrentPassword('');
                setNewPassword('');
                setConfirmPassword('');
            } else {
                setMessage({ type: 'error', text: data.error || '密碼更新失敗。' });
            }
        } catch (error) {
            setMessage({ type: 'error', text: '發生未預期的錯誤，請稍後再試。' });
        } finally {
            setPasswordSaving(false);
        }
    };

    // 登出其他所有裝置（#132）：這個裝置維持登入，其他裝置（包含被複製出去的 cookie）立刻失效
    const handleLogoutOthers = async () => {
        if (!(await askConfirm({ title: '登出其他所有裝置', message: '確定要登出其他所有裝置嗎？這個裝置會維持登入，其他裝置需要重新登入。', confirmText: '登出其他裝置', tone: 'danger' }))) return;
        setLoggingOutOthers(true);
        setMessage({ type: '', text: '' });
        try {
            const res = await fetch('/api/logout-all', { method: 'POST' });
            const data = await res.json();
            setMessage(data.success
                ? { type: 'success', text: data.message || '已登出其他所有裝置。' }
                : { type: 'error', text: data.error || '操作失敗，請稍後再試。' });
        } catch (error) {
            setMessage({ type: 'error', text: '發生未預期的錯誤，請稍後再試。' });
        } finally {
            setLoggingOutOthers(false);
        }
    };

    if (loading) {
        return <PageLoader text="載入個人資料中…" />;
    }

    const displayName = user?.name || name;
    const displayEmail = user?.email_address || email;
    const st = strengthOf(newPassword);
    const mismatch = confirmPassword && newPassword !== confirmPassword;
    const pwType = showPw ? 'text' : 'password';
    const verifiedBadge = (
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${emailVerified ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300'}`}>{emailVerified ? '已驗證' : '未驗證'}</span>
    );

    return (
        <div className="mx-auto max-w-2xl px-4 py-6 sm:py-8">
            {dialog}
            {/* 提示訊息 */}
            {message.text && (
                <div className="pointer-events-none fixed inset-x-0 top-4 z-[9999] flex justify-center px-4">
                    <div
                        className={`pointer-events-auto flex max-w-md items-start gap-3 rounded-2xl border px-4 py-3 shadow-2xl backdrop-blur ${message.type === 'success'
                            ? 'border-emerald-400/40 bg-emerald-600/95 text-white'
                            : 'border-red-400/40 bg-red-600/95 text-white'}`}
                        onClick={() => setMessage({ type: '', text: '' })}
                    >
                        <span className="mt-0.5 text-lg leading-none">{message.type === 'success' ? '✓' : '✕'}</span>
                        <div>
                            <div className="text-sm font-black">{message.type === 'success' ? '成功' : '發生問題'}</div>
                            <div className="break-words text-sm opacity-95">{message.text}</div>
                        </div>
                    </div>
                </div>
            )}

            {/* 頁首：頭像＋名字＋信箱 */}
            <div className="relative overflow-hidden rounded-3xl border border-beige-300 bg-gradient-to-br from-beige-100 via-beige-100 to-amber-100 p-5 shadow-sm dark:border-slate-800 dark:from-slate-900 dark:via-slate-900 dark:to-cyan-950 dark:shadow-xl sm:p-7">
                <div className="pointer-events-none absolute -top-24 -right-16 h-64 w-64 rounded-full bg-amber-400/25 blur-3xl dark:bg-cyan-500/20" />
                <div className="relative flex items-center gap-4">
                    <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-cyan-400 to-sky-600 text-2xl font-black text-white shadow-lg ring-4 ring-white/60 dark:ring-white/10 sm:h-20 sm:w-20 sm:text-3xl">
                        {(displayName || '?').charAt(0).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-bold tracking-[0.2em] text-cyan-700 dark:text-cyan-300">個人資料</div>
                        <h1 className="truncate text-2xl font-black text-slate-900 dark:text-white sm:text-3xl">{displayName}</h1>
                        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="min-w-0 max-w-full truncate text-sm text-slate-600 dark:text-slate-300">{displayEmail}</span>
                            <Chip tone={emailVerified ? 'cyan' : 'amber'}>{emailVerified ? '信箱已驗證' : '信箱未驗證'}</Chip>
                        </div>
                    </div>
                </div>
            </div>

            {/* 分頁 */}
            <div className="mt-5 grid grid-cols-2 gap-1 rounded-xl bg-slate-200/70 p-1 dark:bg-white/5" role="tablist">
                {[['info', '基本資料'], ['security', '帳號安全']].map(([id, label]) => (
                    <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                        className={`rounded-lg py-2 text-sm font-bold transition-colors ${tab === id ? 'bg-white text-slate-900 shadow dark:bg-slate-800 dark:text-white' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white'}`}>
                        {label}
                    </button>
                ))}
            </div>

            {tab === 'info' && (
                <div className="mt-5 space-y-5">
                    <Panel>
                        <div className="divide-y divide-slate-200 dark:divide-white/10">
                            <InfoRow icon="user" label="顯示名稱" value={displayName} editing={editing === 'name'}
                                onEdit={() => { setName(displayName); setEditing('name'); }} onCancel={() => { setName(displayName); setEditing(null); }}>
                                <form onSubmit={(e) => { e.preventDefault(); handleProfileUpdate('name', { name }); }} className="space-y-3">
                                    <div>
                                        <Label htmlFor="name">名稱</Label>
                                        <input id="name" name="name" type="text" required autoFocus value={name} onChange={(e) => setName(e.target.value)} className={INPUT} />
                                    </div>
                                    <button type="submit" disabled={nameSaving || !name.trim() || name === displayName} className={`${PRIMARY_BTN} w-full`}>
                                        {nameSaving ? <><Spinner />儲存中…</> : '儲存名稱'}
                                    </button>
                                </form>
                            </InfoRow>

                            <InfoRow icon="mail" label="電子信箱" value={displayEmail} badge={verifiedBadge} editing={editing === 'email'}
                                onEdit={() => { setEmail(displayEmail); setEmailPassword(''); setEditing('email'); }} onCancel={() => { setEmail(displayEmail); setEmailPassword(''); setEditing(null); }}>
                                <form onSubmit={(e) => { e.preventDefault(); handleProfileUpdate('email', { email, currentPassword: emailPassword }); }} className="space-y-3">
                                    <div>
                                        <Label htmlFor="email">新的電子信箱</Label>
                                        <input id="email" name="email" type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} className={INPUT} />
                                        <Notice tone="info" className="mt-2 !py-2 text-xs">更換信箱後需要重新驗證；每個帳號每天最多寄 5 封系統信（驗證信與密碼重設信合計）。我們也會寄一封通知到舊信箱。</Notice>
                                    </div>
                                    <div>
                                        <Label htmlFor="email-current-password">目前的密碼</Label>
                                        <input id="email-current-password" name="current-password" type="password" required autoComplete="current-password" value={emailPassword} onChange={(e) => setEmailPassword(e.target.value)} className={INPUT} />
                                    </div>
                                    <button type="submit" disabled={emailSaving || !email.trim() || email === displayEmail || !emailPassword} className={`${PRIMARY_BTN} w-full`}>
                                        {emailSaving ? <><Spinner />儲存中…</> : '儲存信箱'}
                                    </button>
                                </form>
                            </InfoRow>

                            <div className="px-4 py-4 sm:px-6" data-testid="my-user-id">
                                <div className="flex items-center gap-3">
                                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-300"><Icon d={ICONS.user} /></span>
                                    <div className="min-w-0 flex-1">
                                        <div className="text-xs font-bold tracking-wider text-slate-500 dark:text-slate-400">使用者 ID</div>
                                        <div className="mt-0.5 truncate font-mono text-xs font-bold text-slate-900 dark:text-white sm:text-sm">{myId}</div>
                                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">聯盟管理員要邀請你加入時，可以把這串 ID 或你的註冊信箱給對方。</div>
                                    </div>
                                    <button type="button" onClick={() => { navigator.clipboard?.writeText(myId).then(() => setMessage({ type: 'success', text: '已複製使用者 ID' })).catch(() => setMessage({ type: 'error', text: '複製失敗，請手動選取' })); }} className="shrink-0 rounded-lg px-3 py-1.5 text-xs font-bold text-cyan-700 hover:bg-cyan-500/10 dark:text-cyan-300">複製</button>
                                </div>
                            </div>
                        </div>

                        {!emailVerified && (
                            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-amber-300/60 bg-amber-50 px-4 py-3 dark:border-amber-400/20 dark:bg-amber-500/10 sm:px-6">
                                <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">信箱還沒驗證，部分功能（例如忘記密碼）可能無法使用。</p>
                                <button type="button" onClick={handleResendVerification} disabled={isResending} className={`${GHOST_BTN} !px-4 !py-1.5 text-xs`}>
                                    {isResending ? '寄送中…' : '重新寄送驗證信'}
                                </button>
                            </div>
                        )}
                    </Panel>

                    {/* 捷徑 */}
                    <Panel>
                        <Link href="/notifications" className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-slate-50 dark:hover:bg-white/5 sm:px-6">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-600 dark:text-cyan-300"><Icon d={ICONS.bell} /></span>
                            <span className="min-w-0 flex-1">
                                <span className="block text-sm font-bold text-slate-900 dark:text-white">通知設定</span>
                                <span className="block truncate text-xs text-slate-500 dark:text-slate-400">選擇要收哪些通知、開啟手機推播</span>
                            </span>
                            <span className="text-slate-400"><Icon d={ICONS.chevron} /></span>
                        </Link>
                    </Panel>
                </div>
            )}

            {tab === 'security' && (
                <div className="mt-5">
                    <Panel>
                        <header className="flex items-center gap-3 border-b border-slate-200 px-4 py-4 dark:border-white/10 sm:px-6">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-500/15 text-red-600 dark:text-red-300"><Icon d={ICONS.lock} /></span>
                            <div>
                                <h2 className="text-base font-black text-slate-900 dark:text-white">變更密碼</h2>
                                <p className="text-xs text-slate-500 dark:text-slate-400">變更後所有裝置都會登出</p>
                            </div>
                        </header>
                        <form onSubmit={handlePasswordChange} className="space-y-4 p-4 sm:p-6">
                            <div>
                                <Label htmlFor="current-password">目前的密碼</Label>
                                <input id="current-password" name="current-password" type={pwType} required autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className={INPUT} />
                            </div>
                            <div>
                                <Label htmlFor="new-password">新密碼</Label>
                                <input id="new-password" name="new-password" type={pwType} required minLength={6} autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={INPUT} />
                                {newPassword ? (
                                    <div className="mt-2 flex items-center gap-2">
                                        <div className="flex flex-1 gap-1">
                                            {[1, 2, 3, 4].map((n) => <span key={n} className={`h-1.5 flex-1 rounded-full ${n <= st ? STRENGTH[st][1] : 'bg-slate-200 dark:bg-white/10'}`} />)}
                                        </div>
                                        <span className={`text-xs font-bold ${STRENGTH[st][2]}`}>{STRENGTH[st][0]}</span>
                                    </div>
                                ) : <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">至少 6 個字元，英文加數字更安全</p>}
                            </div>
                            <div>
                                <Label htmlFor="confirm-password">再輸入一次新密碼</Label>
                                <input id="confirm-password" name="confirm-password" type={pwType} required minLength={6} autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className={`${INPUT} ${mismatch ? INPUT_INVALID : ''}`} />
                                {mismatch && <p className="mt-1 text-xs font-semibold text-red-600 dark:text-red-400">兩次輸入的新密碼不一致</p>}
                            </div>
                            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
                                <input type="checkbox" checked={showPw} onChange={(e) => setShowPw(e.target.checked)} className="h-4 w-4 rounded accent-cyan-500" />
                                顯示密碼
                            </label>
                            <button type="submit" disabled={passwordSaving || !!mismatch} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-6 py-2.5 text-sm font-bold text-white transition-colors hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50">
                                {passwordSaving ? <><Spinner />更新中…</> : '變更密碼'}
                            </button>
                            <p className="text-center text-xs text-slate-500 dark:text-slate-400">變更密碼後，這個裝置會登出，請用新密碼重新登入（其他裝置已登入的狀態也會一併登出）。</p>
                        </form>
                    </Panel>
                    <div className="mt-5">
                    <Panel>
                        <header className="flex items-center gap-3 border-b border-slate-200 px-4 py-4 dark:border-white/10 sm:px-6">
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-500/15 text-slate-600 dark:text-slate-300"><Icon d={ICONS.lock} /></span>
                            <div>
                                <h2 className="text-base font-black text-slate-900 dark:text-white">登出其他所有裝置</h2>
                                <p className="text-xs text-slate-500 dark:text-slate-400">懷疑帳號被別人登入，或在別人的電腦上忘了登出時使用</p>
                            </div>
                        </header>
                        <div className="space-y-3 p-4 sm:p-6">
                            <p className="text-xs text-slate-500 dark:text-slate-400">登入狀態最多保留 180 天；閒置超過就需要重新登入。按下後，這個裝置維持登入，其他裝置的登入立刻失效。</p>
                            <button type="button" onClick={handleLogoutOthers} disabled={loggingOutOthers} className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 px-6 py-2.5 text-sm font-bold text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/20 dark:text-slate-200 dark:hover:bg-white/10">
                                {loggingOutOthers ? <><Spinner />處理中…</> : '登出其他所有裝置'}
                            </button>
                        </div>
                    </Panel>
                    </div>
                </div>
            )}
        </div>
    );
}
