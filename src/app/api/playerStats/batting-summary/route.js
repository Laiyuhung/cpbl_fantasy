import { statsSummaryResponse } from '@/lib/server/statsSummary';

// 打者統計彙總（v_batting_summary）。實作在 src/lib/server/statsSummary.js（打者與投手共用）。
export async function GET(request) {
  return statsSummaryResponse(request, 'batting');
}
