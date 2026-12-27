// 404 頁與使用教學頁上方的連結：依「有沒有登入」決定要顯示哪些。純函式，好測試。
// loggedIn 有三種狀態：
//   true       已登入  → 只有「回首頁」（不顯示登入、註冊）
//   false      沒登入  → 顯示「登入」「註冊」，404 頁的主要按鈕是「登入」
//   null／undefined  還不知道（頁面剛渲染、還沒讀 cookie，或伺服器端渲染）→ 先只顯示「回首頁」，
//                     不顯示登入，避免已登入的人看到一閃而過的「登入」。
// 這只決定「畫面上放哪個按鈕」，不是安全判斷（user_id cookie 前端可改），權限一律由伺服器端驗證。
export function authLinks({ loggedIn } = {}) {
  if (loggedIn === false) return { state: 'out', showLogin: true, showRegister: true, primary: 'login' }
  if (loggedIn === true) return { state: 'in', showLogin: false, showRegister: false, primary: 'home' }
  return { state: 'unknown', showLogin: false, showRegister: false, primary: 'home' }
}
