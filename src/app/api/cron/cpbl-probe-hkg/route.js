import { probeHandler } from '../cpbl-probe/handler'
// 診斷：固定在 hkg1 機房執行（用來比較哪個機房能連上中職官網）。說明見 ../cpbl-probe/handler.js
export const preferredRegion = 'hkg1'
export const maxDuration = 30
export async function GET(request) { return probeHandler(request) }
