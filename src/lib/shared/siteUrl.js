// 網站的正式網址（給 sitemap、canonical、社群預覽用）。換網域時只要改環境變數 NEXT_PUBLIC_BASE_URL。
export const SITE_URL = (process.env.NEXT_PUBLIC_BASE_URL || 'https://cpbl-fantasy.cpblfantasy.workers.dev').replace(/\/+$/, '')
