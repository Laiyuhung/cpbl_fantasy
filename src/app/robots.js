import { ROBOTS_ALLOW, ROBOTS_DISALLOW } from '@/lib/shared/robotsRules'

// /robots.txt：規則見 lib/shared/robotsRules.js。純靜態，不連資料庫。
export default function robots() {
  return {
    rules: [{ userAgent: '*', allow: ROBOTS_ALLOW, disallow: ROBOTS_DISALLOW }],
  }
}
