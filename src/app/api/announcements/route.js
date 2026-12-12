'use server';

import supabase from '@/lib/server/supabaseAdmin';
import { friendlyError } from '@/lib/shared/apiError'

// GET - 获取所有活跃公告（公开）
export async function GET(req) {
  try {
    const { data, error } = await supabase
      .from('announcements')
      .select('id, title, content, created_at, updated_at')
      .eq('is_active', true)
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching announcements:', error);
      return Response.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }

    return Response.json({
      success: true,
      announcements: data || []
    });
  } catch (e) {
    console.error('Announcements fetch error:', e);
    return Response.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
  }
}
