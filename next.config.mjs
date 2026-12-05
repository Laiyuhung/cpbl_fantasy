/** @type {import('next').NextConfig} */
const nextConfig = {
  // 開發模式的 Strict Mode 會讓每個 useEffect 跑兩次，同一個 API 會被呼叫兩次；正式版本來就只跑一次
  reactStrictMode: false,
  // 開發模式的 Next.js 圖示預設在左下角，會蓋住側邊欄的使用者頭像；正式版不會顯示
  devIndicators: { position: 'bottom-right' },
};

export default nextConfig;
