import { probeHandler } from './handler'
// 診斷（Vercel 預設機房）。說明見 handler.js
export const maxDuration = 30
export async function GET(request) { return probeHandler(request) }
