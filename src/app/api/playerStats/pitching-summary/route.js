import { statsSummaryResponse } from '@/lib/statsSummary';

// 投手統計彙總（v_pitching_summary）。實作在 src/lib/statsSummary.js（打者與投手共用）。
export async function GET(request) {
  return statsSummaryResponse(request, 'pitching');
}
