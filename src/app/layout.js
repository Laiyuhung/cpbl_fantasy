import './globals.css'
import GuardLayout from './guard'
import NoticeHost from '@/components/NoticeHost'
import ServiceWorkerRegister from '@/components/ServiceWorkerRegister'
import ScrollToTop from '@/components/ScrollToTop'
import NavProgress from '@/components/NavProgress'

export const metadata = {
  title: 'CPBL Fantasy',
  description: 'Fantasy baseball game for CPBL',
  manifest: '/manifest.webmanifest',
  applicationName: 'CPBL Fantasy',
  appleWebApp: { capable: true, title: 'CPBL Fantasy', statusBarStyle: 'black-translucent' },
  icons: { icon: [{ url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }], apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180' }] },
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
