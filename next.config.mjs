import { GUIDE_SLUGS } from './src/lib/shared/guideSlugs.mjs'

/** @type {import('next').NextConfig} */
const nextConfig = {
  // 開發模式的 Strict Mode 會讓每個 useEffect 跑兩次，同一個 API 會被呼叫兩次；正式版本來就只跑一次
  reactStrictMode: false,
  // 開發模式的 Next.js 圖示預設在左下角，會蓋住側邊欄的使用者頭像；正式版不會顯示
  devIndicators: { position: 'bottom-right' },
  // 使用教學 /guide/[slug]：不存在的章節在「路由層」就回真正的 404。
  // 章節頁是請求時渲染（不預先產生，原因見 src/app/guide/[slug]/page.js 開頭），而根目錄的 loading.js 會讓回應在頁面執行
  // notFound() 之前就以 200 送出（soft 404），所以不能只靠頁面裡的 notFound()。章節清單在 src/lib/shared/guideSlugs.mjs。
  async rewrites() {
    const known = GUIDE_SLUGS.join('|')
    return { afterFiles: [{ source: `/guide/:slug((?!(?:${known})$)[^/]+)`, destination: '/_not-found' }] }
  },
  // 基本安全標頭：不能被嵌進別人的網頁（點擊劫持）、禁止猜測檔案類型、不把完整網址（含重設連結的 token）送給外站、強制 HTTPS。
  // CSP 先只設 frame-ancestors，不影響現有的腳本與圖片載入。
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
      ],
    }]
  },
};

export default nextConfig;
