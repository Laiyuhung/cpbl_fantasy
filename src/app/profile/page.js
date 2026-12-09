'use client'
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import PageLoader from '@/components/PageLoader';
import { Chip, INPUT, PRIMARY_BTN, GHOST_BTN, Notice } from '@/components/leagueForm/ui';

// 這三個小元件必須放在頁面元件外面：放在裡面的話，每次輸入文字重新渲染都會被當成新元件重新掛載，輸入框會失去焦點。
const Spinner = () => (
    <svg className="h-4 w-4 animate-spin" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
    </svg>
);
const Card = ({ icon, title, aside, children }) => (
    <section className="rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/70 shadow-sm">
        <header className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-white/10 px-5 py-4">
            <h3 className="flex items-center gap-2.5 text-base font-black text-slate-900 dark:text-white">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-600 dark:text-cyan-300">{icon}</span>
                {title}
            </h3>
            {aside}
        </header>
        <div className="p-5">{children}</div>
    </section>
);
const Label = ({ htmlFor, children }) => <label htmlFor={htmlFor} className="mb-1.5 block text-sm font-semibold text-slate-700 dark:text-slate-200">{children}</label>;

export default function ProfilePage() {
    const router = useRouter();
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);

    // Separate loading states
    const [nameSaving, setNameSaving] = useState(false);
    const [emailSaving, setEmailSaving] = useState(false);
    const [passwordSaving, setPasswordSaving] = useState(false);

    // Profile State
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [emailVerified, setEmailVerified] = useState(false);

    // Resend State
    const [isResending, setIsResending] = useState(false);

    // Password State
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');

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
            const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
            const uid = cookie?.split('=')[1];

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

        const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
        const uid = cookie?.split('=')[1];

        try {
            const res = await fetch('/api/user/profile', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ user_id: uid, ...payload })
            });
            const data = await res.json();

            if (data.success) {
                setMessage({ type: 'success', text: data.message || '已更新！' });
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

        const cookie = document.cookie.split('; ').find(row => row.startsWith('user_id='));
        const uid = cookie?.split('=')[1];

        try {
            const res = await fetch('/api/user/password', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ user_id: uid, currentPassword, newPassword })
            });
            const data = await res.json();

            if (data.success) {
                setMessage({ type: 'success', text: data.message });
                setTimeout(async () => {
                    await fetch('/api/logout', { method: 'POST' });
                    localStorage.removeItem('user_id');
                    window.dispatchEvent(new Event('auth-changed'));
                    router.push('/login');
                }, 2000);
            } else {
                setMessage({ type: 'error', text: data.error || '密碼更新失敗。' });
            }
        } catch (error) {
            setMessage({ type: 'error', text: '發生未預期的錯誤，請稍後再試。' });
        } finally {
            setPasswordSaving(false);
        }
    };

    if (loading) {
        return <PageLoader text="載入個人資料中…" />;
    }

    const iconCls = 'h-4 w-4';

    return (
        <div className="mx-auto max-w-2xl px-4 py-6 sm:py-8">
            {/* 提示訊息 */}
            {message.text && (
                <div className="fixed inset-x-0 top-4 z-[9999] flex justify-center px-4 pointer-events-none">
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

            {/* 頁首 */}
            <div className="relative overflow-hidden rounded-3xl border border-slate-800 bg-slate-950 p-5 sm:p-7 text-white shadow-xl">
                <div className="pointer-events-none absolute -top-24 -right-16 h-64 w-64 rounded-full bg-cyan-500/20 blur-3xl" />
                <div className="relative flex items-center gap-4">
                    <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-cyan-400 to-sky-600 text-2xl font-black shadow-lg">
                        {(name || '?').charAt(0).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                        <div className="text-[11px] font-bold tracking-[0.2em] text-cyan-300">個人資料設定</div>
                        <h1 className="truncate text-2xl sm:text-3xl font-black">{user?.name || name}</h1>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                            <span className="truncate text-sm text-slate-300">{user?.email_address || email}</span>
                            <Chip tone={emailVerified ? 'cyan' : 'amber'}>{emailVerified ? '信箱已驗證' : '信箱未驗證'}</Chip>
                        </div>
                    </div>
                </div>
            </div>

            <div className="mt-6 space-y-5">
                {/* 顯示名稱 */}
                <Card
                    title="顯示名稱"
                    icon={<svg className={iconCls} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /></svg>}
                >
                    <form onSubmit={(e) => { e.preventDefault(); handleProfileUpdate('name', { name }); }} className="space-y-4">
                        <div>
                            <Label htmlFor="name">名稱</Label>
                            <input id="name" name="name" type="text" required value={name} onChange={(e) => setName(e.target.value)} className={INPUT} />
                        </div>
                        <button type="submit" disabled={nameSaving} className={`${PRIMARY_BTN} w-full`}>
                            {nameSaving ? <><Spinner />儲存中…</> : '更新名稱'}
                        </button>
                    </form>
                </Card>

                {/* 電子信箱 */}
                <Card
                    title="電子信箱"
                    icon={<svg className={iconCls} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>}
                    aside={<span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${emailVerified ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300'}`}>{emailVerified ? '已驗證' : '未驗證'}</span>}
                >
                    <form onSubmit={(e) => { e.preventDefault(); handleProfileUpdate('email', { email }); }} className="space-y-4">
                        <div>
                            <Label htmlFor="email">電子信箱</Label>
                            <input id="email" name="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={INPUT} />
                            <Notice tone="info" className="mt-2 !py-2 text-xs">更換信箱後需要重新驗證；每個帳號每天最多寄 5 封系統信（驗證信與密碼重設信合計）。</Notice>
                        </div>
                        <button type="submit" disabled={emailSaving} className={`${PRIMARY_BTN} w-full`}>
                            {emailSaving ? <><Spinner />儲存中…</> : '更新信箱'}
                        </button>
                    </form>

                    {!emailVerified && (
                        <div className="mt-4 border-t border-slate-200 dark:border-white/10 pt-4">
                            <button type="button" onClick={handleResendVerification} disabled={isResending} className={`${GHOST_BTN} w-full`}>
                                {isResending ? '寄送中…' : '重新寄送驗證信'}
                            </button>
                        </div>
                    )}
                </Card>

                {/* 變更密碼 */}
                <Card
                    title="變更密碼"
                    icon={<svg className={iconCls} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>}
                >
                    <form onSubmit={handlePasswordChange} className="space-y-4">
                        <div>
                            <Label htmlFor="current-password">目前的密碼</Label>
                            <input id="current-password" name="current-password" type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className={INPUT} />
                        </div>
                        <div>
                            <Label htmlFor="new-password">新密碼</Label>
                            <input id="new-password" name="new-password" type="password" required minLength={6} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={INPUT} />
                            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">至少 6 個字元</p>
                        </div>
                        <div>
                            <Label htmlFor="confirm-password">再輸入一次新密碼</Label>
                            <input id="confirm-password" name="confirm-password" type="password" required minLength={6} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className={INPUT} />
                        </div>
                        <div>
                            <button type="submit" disabled={passwordSaving} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-6 py-2.5 text-sm font-bold text-white transition-colors hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-50">
                                {passwordSaving ? <><Spinner />更新中…</> : '變更密碼'}
                            </button>
                            <p className="mt-2 text-center text-xs text-slate-500 dark:text-slate-400">變更密碼後，這個裝置會登出，請用新密碼重新登入（其他裝置已登入的狀態也會一併登出）。</p>
                        </div>
                    </form>
                </Card>
            </div>
        </div>
    );
}
