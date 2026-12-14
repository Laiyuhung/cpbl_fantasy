/** @type {import('next').NextConfig} */
const nextConfig = {
  // 開發模式的 Strict Mode 會讓每個 useEffect 跑兩次，同一個 API 會被呼叫兩次；正式版本來就只跑一次
  reactStrictMode: false,
  // 開發模式的 Next.js 圖示預設在左下角，會蓋住側邊欄的使用者頭像；正式版不會顯示
  devIndicators: { position: 'bottom-right' },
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
