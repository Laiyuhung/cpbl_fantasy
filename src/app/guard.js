'use client'

import { useEffect, useState, useRef } from 'react'
import { getMyManagerId, isLoggedIn as hasLoginCookie } from '@/lib/client/currentUser';
import { usePathname } from 'next/navigation'
import { useRouter } from '@/lib/client/navigation'
import Navbar from '@/components/Navbar'
import { getLeagueOverview } from '@/lib/client/api/leagueRead'
import { getCurrentUsername } from '@/lib/client/usernameClient'
import { useTheme } from '@/lib/client/theme'
import { setUnauthorizedHandler } from '@/lib/client/apiFetch'
import { createUnauthorizedHandler, isPublicPath } from '@/lib/client/authRedirect'

export default function GuardLayout({ children }) {
  const pathname = usePathname()
  const router = useRouter()
  const [isReady, setIsReady] = useState(false)
  const [isLoggedIn, setIsLoggedIn] = useState(false)
  // 記下「正在從哪一頁導走」：只用來避免同一頁重複導向。以前是 true／false 旗標，導向過一次就永遠是 true，
  // 之後每次換頁都直接跳過登入判斷，側欄就依舊狀態消失（例如先被導去登入頁、登入後站內換頁，側欄只剩首頁有）。
  const redirectingRef = useRef(null)

  const [emailVerified, setEmailVerified] = useState(true)
  const [isRestricted, setIsRestricted] = useState(false)

  // 每一頁都套用使用者選的深／淺色主題（不只登入頁）
  useTheme()

  // API 回 401（session 失效，例如在別台裝置改了密碼）時集中導去登入頁，登入後回到原頁（規則見 authRedirect.js）
  useEffect(() => {
    setUnauthorizedHandler(createUnauthorizedHandler({ navigate: (url) => router.replace(url) }))
    return () => setUnauthorizedHandler(null)
  }, [router])

  // 登入／登出當下立刻同步「有沒有登入」，側欄才不用等到下一次換頁才出現或消失
  useEffect(() => {
    const sync = () => setIsLoggedIn(hasLoginCookie())
    window.addEventListener('auth-changed', sync)
    return () => window.removeEventListener('auth-changed', sync)
  }, [])

  useEffect(() => {
    // 避免同一頁重複重定向；換到別頁（pathname 變了）就要重新判斷
    if (redirectingRef.current === pathname) return
    redirectingRef.current = null

    const loggedIn = hasLoginCookie()
    setIsLoggedIn(loggedIn)
    setIsReady(true)

    const pathIsProfile = pathname === '/profile'
    const isChangePasswordPage = pathname === '/change-password'
    // 不用登入的頁面（清單在 authRedirect.js）
    const isPublicPage = isPublicPath(pathname)

    if (!loggedIn && !isPublicPage) {
      redirectingRef.current = pathname
      router.push('/login')
      return;
    } else if (loggedIn && pathname === '/login') {
      redirectingRef.current = pathname
      router.push('/home')
      return;
    }

    // Skip verification check for public pages to avoid issues with old/invalid cookies。
    // change-password 也跳過：該頁自己會檢查登入狀態，不需要 guard 再多打一次 API，
    // 避免兩邊的檢查和跳轉互相打架。
    if (isPublicPage || isChangePasswordPage) {
      return;
    }

    const checkVerificationStatus = async () => {
      const uid = getMyManagerId() || undefined;
      if (uid) {
        const leagueMatch = pathname.match(/^\/league\/([^\/]+)$/);

        if (leagueMatch?.[1]) {
          try {
            const overviewData = await getLeagueOverview(leagueMatch[1]);
            const emailVerifiedFromOverview = overviewData?.user?.email_verified;

            if (typeof emailVerifiedFromOverview !== 'undefined') {
              setEmailVerified(Boolean(emailVerifiedFromOverview));
              if (!emailVerifiedFromOverview && !pathIsProfile) {
                setIsRestricted(true);
              } else {
                setIsRestricted(false);
              }
              return;
            }
          } catch {
            // Fall back to username API client below.
          }
        }

        try {
          const currentUser = await getCurrentUsername();
          const verified = currentUser?.raw?.email_verified;
          if (typeof verified !== 'undefined') {
            setEmailVerified(Boolean(verified));
            if (!verified && !pathIsProfile) {
              setIsRestricted(true);
            } else {
              setIsRestricted(false);
            }
          }
        } catch {
          // Ignore transient auth fetch errors.
        }
      }
    };

    if (loggedIn) {
      checkVerificationStatus();

      // Listen for auth changes (e.g. verified in another tab or this tab)
      window.addEventListener('auth-changed', checkVerificationStatus);
      window.addEventListener('storage', checkVerificationStatus);
    } else {
      setIsRestricted(false);
    }

    return () => {
      window.removeEventListener('auth-changed', checkVerificationStatus);
      window.removeEventListener('storage', checkVerificationStatus);
    };
  }, [pathname, router])

  if (!isReady) return null

  const isDraftPage = /^\/league\/[^/]+\/draft(?:\/|$)/.test(pathname)
  const showNavbar = pathname !== '/login' && pathname !== '/change-password' && !isDraftPage && (isLoggedIn || pathname === '/home')

  return (
    <>
      {/* 全站背景：青色光暈＋淡格線（和登入頁相同語彙），固定在內容後面 */}
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
        <div className="absolute -top-40 -left-40 h-[480px] w-[480px] rounded-full bg-amber-300/30 blur-3xl dark:bg-cyan-500/10" />
        <div className="absolute -bottom-40 -right-40 h-[480px] w-[480px] rounded-full bg-orange-300/25 blur-3xl dark:bg-sky-600/10" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#b39f7430_1px,transparent_1px),linear-gradient(to_bottom,#b39f7430_1px,transparent_1px)] bg-[size:40px_40px] dark:bg-[linear-gradient(to_right,#1e293b40_1px,transparent_1px),linear-gradient(to_bottom,#1e293b40_1px,transparent_1px)]" />
      </div>

      {showNavbar && <Navbar />}

      {/* Blurred Overlay for Unverified Users */}
      {isRestricted && (
        <div className="fixed inset-0 z-[100] backdrop-blur-xl bg-slate-950/80 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 dark:bg-slate-900 dark:border-slate-700 p-8 rounded-2xl shadow-2xl max-w-md w-full text-center">
            <div className="mx-auto w-16 h-16 bg-amber-500/15 rounded-full flex items-center justify-center mb-6">
              <svg className="w-8 h-8 text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            </div>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-white mb-2">請先驗證電子信箱</h2>
            <p className="text-slate-600 dark:text-slate-400 mb-8 leading-relaxed">
              完成信箱驗證後才能使用 CPBL Fantasy 的完整功能。請到信箱點擊驗證連結，找不到的話請檢查垃圾郵件匣，也可以到個人資料頁重新寄送。
            </p>
            <button
              onClick={() => router.push('/profile')}
              className="w-full py-3 px-4 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold rounded-xl transition-all shadow-lg shadow-cyan-500/25"
            >
              前往個人資料設定
            </button>
          </div>
        </div>
      )}

      {/* 有側邊欄時，桌面版內容要讓出左側空間（寬度見 globals.css 的 .sidebar-pad，會隨收合狀態改變） */}
      <div className={showNavbar ? 'sidebar-pad' : ''}>
        {children}
      </div>
    </>
  )
}
