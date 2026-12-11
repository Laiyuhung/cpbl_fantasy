'use server';

import { createClient } from '@supabase/supabase-js';
import { requireSelf } from '@/lib/auth';
import { friendlyError } from '@/lib/apiError'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY
);

// Check if user is admin
async function checkAdmin(userId) {
  try {
    const { data, error } = await supabase
      .from('admin')
      .select('manager_id')
      .eq('manager_id', userId)
      .single();

    return !error && !!data;
  } catch (e) {
    console.error('Admin check error:', e);
    return false;
  }
}

const MAX_TITLE = 80;
const MAX_CONTENT = 5000;

// 標題／內容檢查（前端也有同樣的限制；這裡才是真正擋的人）
function validateText(title, content) {
  if (typeof title !== 'string' || typeof content !== 'string' || !title.trim() || !content.trim()) return '請提供標題與內容';
  if (title.trim().length > MAX_TITLE) return `標題最多 ${MAX_TITLE} 字`;
  if (content.trim().length > MAX_CONTENT) return `內容最多 ${MAX_CONTENT} 字`;
  return '';
}

// 公告發佈時資料庫會發通知給所有人（20270109）；回報實際發出幾則（SQL 還沒執行或通知總開關關閉時是 0）
async function countNotified(announcementId) {
  const { count, error } = await supabase
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('dedupe_key', `announce:${announcementId}`);
  return error ? 0 : (count || 0);
}

// GET - 获取所有公告（仅限 Admin，包括非活跃的）
export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId');
    const { errorResponse: authError } = await requireSelf(userId);
    if (authError) return authError;

    if (!userId) {
      return Response.json({ success: false, error: '缺少使用者編號' }, { status: 400 });
    }

    const isAdmin = await checkAdmin(userId);
    if (!isAdmin) {
      return Response.json({ success: false, error: '沒有權限或尚未登入' }, { status: 403 });
    }

    const { data, error } = await supabase
      .from('announcements')
      .select('id, title, content, is_active, created_at, updated_at, created_by')
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Error fetching announcements:', error);
      return Response.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 });
    }

    return Response.json({
      success: true,
      announcements: data || []
    });
  } catch (e) {
    console.error('Admin announcements fetch error:', e);
    return Response.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
  }
}

// POST - 创建新公告
export async function POST(req) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId');
    const { errorResponse: authError2 } = await requireSelf(userId);
    if (authError2) return authError2;

    if (!userId) {
      return Response.json({ success: false, error: '缺少使用者編號' }, { status: 400 });
    }

    const isAdmin = await checkAdmin(userId);
    if (!isAdmin) {
      return Response.json({ success: false, error: '沒有權限或尚未登入' }, { status: 403 });
    }

    const body = await req.json();
    const { title, content, is_active } = body;

    const invalid = validateText(title, content);
    if (invalid) {
      return Response.json({ success: false, error: invalid }, { status: 400 });
    }

    const { data, error } = await supabase
      .from('announcements')
      .insert({
        title: title.trim(),
        content: content.trim(),
        is_active: is_active !== undefined ? is_active : true,
        created_by: userId
      })
      .select();

    if (error) {
      console.error('Error creating announcement:', error);
      return Response.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 });
    }

    const notified = data[0].is_active ? await countNotified(data[0].id) : 0;
    return Response.json({
      success: true,
      announcement: data[0],
      notified,
      message: !data[0].is_active ? '公告已儲存為草稿（不會通知）' : notified > 0 ? `公告已發佈，並已通知 ${notified} 位使用者` : '公告已發佈（沒有發出通知：通知總開關關閉，或資料庫尚未更新）'
    });
  } catch (e) {
    console.error('Create announcement error:', e);
    return Response.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
  }
}

// PUT - 更新公告
export async function PUT(req) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId');
    const { errorResponse: authError3 } = await requireSelf(userId);
    if (authError3) return authError3;
    const announcementId = searchParams.get('id');

    if (!userId || !announcementId) {
      return Response.json({ success: false, error: '缺少必要參數' }, { status: 400 });
    }

    const isAdmin = await checkAdmin(userId);
    if (!isAdmin) {
      return Response.json({ success: false, error: '沒有權限或尚未登入' }, { status: 403 });
    }

    const body = await req.json();
    const { title, content, is_active } = body;

    const invalid = validateText(title, content);
    if (invalid) {
      return Response.json({ success: false, error: invalid }, { status: 400 });
    }

    const { data: before } = await supabase.from('announcements').select('is_active').eq('id', announcementId).maybeSingle();
    const { data, error } = await supabase
      .from('announcements')
      .update({
        title: title.trim(),
        content: content.trim(),
        is_active: is_active !== undefined ? is_active : true
      })
      .eq('id', announcementId)
      .select();

    if (error) {
      console.error('Error updating announcement:', error);
      return Response.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 });
    }

    if (!data || data.length === 0) {
      return Response.json({ success: false, error: '找不到這則公告' }, { status: 404 });
    }

    const justPublished = data[0].is_active && before && before.is_active === false;
    const notified = justPublished ? await countNotified(data[0].id) : 0;
    return Response.json({
      success: true,
      announcement: data[0],
      notified,
      message: justPublished
        ? (notified > 0 ? `公告已發佈，並已通知 ${notified} 位使用者` : '公告已發佈（沒有發出通知：通知總開關關閉，或資料庫尚未更新）')
        : '公告已更新（已發佈的公告修改後不會再次通知）'
    });
  } catch (e) {
    console.error('Update announcement error:', e);
    return Response.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
  }
}

// DELETE - 删除公告
export async function DELETE(req) {
  try {
    const { searchParams } = new URL(req.url);
    const userId = searchParams.get('userId');
    const { errorResponse: authError4 } = await requireSelf(userId);
    if (authError4) return authError4;
    const announcementId = searchParams.get('id');

    if (!userId || !announcementId) {
      return Response.json({ success: false, error: '缺少必要參數' }, { status: 400 });
    }

    const isAdmin = await checkAdmin(userId);
    if (!isAdmin) {
      return Response.json({ success: false, error: '沒有權限或尚未登入' }, { status: 403 });
    }

    const { error } = await supabase
      .from('announcements')
      .delete()
      .eq('id', announcementId);

    if (error) {
      console.error('Error deleting announcement:', error);
      return Response.json({ success: false, error: friendlyError(error, undefined, true) }, { status: 500 });
    }

    return Response.json({
      success: true,
      message: '公告已刪除'
    });
  } catch (e) {
    console.error('Delete announcement error:', e);
    return Response.json({ success: false, error: '伺服器發生錯誤' }, { status: 500 });
  }
}
