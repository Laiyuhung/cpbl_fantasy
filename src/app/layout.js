import './globals.css'
import GuardLayout from './guard'
import NoticeHost from '@/components/NoticeHost'
import ServiceWorkerRegister from '@/components/ServiceWorkerRegister'
import ScrollToTop from '@/components/ScrollToTop'
import NavProgress from '@/components/NavProgress'
import { SITE_URL } from '@/lib/shared/siteUrl'

export const metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: 'CPBL Fantasy｜中華職棒 Fantasy 棒球', template: '%s｜CPBL Fantasy' },
  description: 'CPBL Fantasy 是中華職棒（CPBL）Fantasy 棒球遊戲：建立或加入聯盟、選秀、每週對戰，用真實中職球員的表現比輸贏。',
  openGraph: { title: 'CPBL Fantasy｜中華職棒 Fantasy 棒球', description: '用真實中職球員的表現，和朋友一起打 Fantasy 棒球聯盟。', siteName: 'CPBL Fantasy', locale: 'zh_TW', type: 'website' },
  manifest: '/manifest.webmanifest',
  applicationName: 'CPBL Fantasy',
  appleWebApp: { capable: true, title: 'CPBL Fantasy', statusBarStyle: 'black-translucent' },
  icons: { icon: [{ url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }], apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180' }] },
  // Google Search Console 網站擁有權驗證（HTML 標記法）：Next.js 會輸出 <meta name="google-site-verification">
  verification: { google: 'XzgmWt771XAUAkrRoGgtU-Du2Zsnc-VUaGlhCI-dP7k' },
}

export const viewport = { themeColor: '#0f172a' }

export default function RootLayout({ children }) {
  return (
    // 預設深色；使用者選淺色時由 useTheme 在瀏覽器端移除 dark class，
    // 所以這個屬性會跟伺服器輸出不同，需要 suppressHydrationWarning
    <html lang="zh-Hant" className="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: "try{if(localStorage.getItem('sidebar')==='collapsed')document.documentElement.dataset.sidebar='collapsed'}catch(e){}" }} />
      </head>
      <body className="antialiased">
        <GuardLayout>
          {children}
        </GuardLayout>
        <NoticeHost />
        <ScrollToTop />
        <NavProgress />
        <ServiceWorkerRegister />
      </body>
    </html>
  )
}
