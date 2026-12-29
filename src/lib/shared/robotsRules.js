// /robots.txt 的規則：公開頁（賽事公告、公開聯盟）可以被搜尋；後台、API 與登入後才有內容的路徑不要抓。
// 比較具體的 Allow 會贏過較短的 Disallow：/notifications 不給抓，但公開的教學 /notifications/guide 要給抓。
// 使用教學 /guide（#418）是公開頁，也要給抓。
export const ROBOTS_ALLOW = ['/', '/public_league', '/announcements', '/notifications/guide', '/guide']
export const ROBOTS_DISALLOW = [
  '/admin', '/api', '/league', '/home', '/profile', '/create_league', '/change-password',
  '/history', '/rating', '/invite', '/transfer', '/feedback', '/notifications',
  // 網址的 query 帶一次性 token 的頁面，以及維護頁
  '/reset-password', '/verify-email', '/unlock-login', '/maintenance',
]
