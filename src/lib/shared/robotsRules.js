// /robots.txt 的規則：公開頁（賽事公告、公開聯盟）可以被搜尋；後台、API 與登入後才有內容的路徑不要抓。
export const ROBOTS_ALLOW = ['/', '/public_league', '/announcements']
export const ROBOTS_DISALLOW = [
  '/admin', '/api', '/league', '/home', '/profile', '/create_league', '/change-password',
  '/history', '/invite', '/transfer', '/feedback', '/notifications',
]
