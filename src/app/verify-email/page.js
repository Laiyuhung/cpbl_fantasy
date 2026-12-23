'use client';

import { useEffect, useState, Suspense } from 'react';
import { isLoggedIn } from '@/lib/client/currentUser';
import { useSearchParams } from 'next/navigation';
import { useRouter } from '@/lib/client/navigation';
import Link from 'next/link';
import AuthShell, { authPrimaryButtonClass, authSecondaryButtonClass } from '@/components/AuthShell';
import ResendVerification from '@/components/ResendVerification';

function Spinner() {
  return (
    <div className="flex flex-col items-center py-6">
      <svg className="w-10 h-10 animate-spin text-cyan-500 dark:text-cyan-400" fill="none" viewBox="0 0 24 24">
        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
      </svg>
      <p className="text-slate-500 dark:text-slate-400 mt-4 text-sm">請稍候…</p>
    </div>
  );
}

const pendingVerifications = new Map();

function VerifyEmailContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [status, setStatus] = useState('verifying'); // verifying, success, error
  const [message, setMessage] = useState('');
  const [userName, setUserName] = useState('');

  useEffect(() => {
    const token = searchParams.get('token');

    if (!token) {
      setStatus('error');
      setMessage('驗證連結無效');
      return;
    }

    let redirectTimer;

    const verifyEmail = async () => {
      try {
        // 同一個 token 只送一次請求（開發模式的 StrictMode 會讓這個 effect 跑兩次，第二次會因為 token 已用掉而蓋掉成功畫面）
        let pending = pendingVerifications.get(token);
        if (!pending) {
          pending = fetch(`/api/verify-email?token=${encodeURIComponent(token)}`).then(async (r) => ({ ok: r.ok, data: await r.json() }));
          pendingVerifications.set(token, pending);
        }
        const { ok: responseOk, data } = await pending;

        if (responseOk && data.success) {
          setStatus('success');
          setMessage(data.message);
          setUserName(data.userName || '');

          // Update auth state across tabs/components
          window.dispatchEvent(new Event('auth-changed'));
          try { localStorage.setItem('auth-event', Date.now()); } catch (e) { }

          // 已登入者 3 秒後回首頁；未登入者留在本頁，自行點「前往登入」
          if (isLoggedIn()) {
            redirectTimer = setTimeout(() => router.push('/home'), 3000);
          }
        } else {
          setStatus('error');
          setMessage(data.error || '信箱驗證失敗');
        }
      } catch (err) {
        console.error('Verification error:', err);
        setStatus('error');
        setMessage('驗證過程發生錯誤，請稍後再試');
      }
    };

    verifyEmail();
    return () => clearTimeout(redirectTimer);
  }, [searchParams, router]);

  if (status === 'verifying') {
    return (
      <AuthShell title="正在驗證信箱">
        <Spinner />
      </AuthShell>
    );
  }

  if (status === 'success') {
    return (
      <AuthShell title="信箱驗證成功！">
        <div className="text-center space-y-4">
          <div className="w-16 h-16 mx-auto bg-emerald-500/15 rounded-full flex items-center justify-center">
            <svg className="w-9 h-9 text-emerald-500 dark:text-emerald-400" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
          </div>
          {userName && (
            <p className="text-lg font-semibold text-slate-900 dark:text-white">歡迎加入，{userName}！</p>
          )}
          <p className="text-sm text-slate-500 dark:text-slate-400">{message}</p>
          <Link href="/login" className={authPrimaryButtonClass}>
            前往登入
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="信箱驗證失敗">
      <div className="text-center space-y-4">
        <div className="w-16 h-16 mx-auto bg-red-500/15 rounded-full flex items-center justify-center">
          <svg className="w-9 h-9 text-red-500 dark:text-red-400" fill="none" stroke="currentColor" strokeWidth={2.5} viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </div>
        <p className="text-sm text-red-600 dark:text-red-300">{message}</p>
        <div className="bg-slate-50 border-slate-200 dark:bg-slate-800/40 dark:border-slate-700/60 border rounded-lg p-4">
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-2 text-left">重新取得驗證連結：</p>
          <ResendVerification />
        </div>
        <Link href="/login" className={authSecondaryButtonClass}>
          返回登入
        </Link>
      </div>
    </AuthShell>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={<AuthShell title="載入中"><Spinner /></AuthShell>}>
      <VerifyEmailContent />
    </Suspense>
  );
}
