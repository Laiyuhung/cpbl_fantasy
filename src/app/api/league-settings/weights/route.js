import supabase from '@/lib/server/supabaseAdmin';
import { requireLeagueRole, requireLeagueReadable } from '@/lib/server/auth';
import { friendlyError } from '@/lib/shared/apiError'

// GET: 獲取聯盟的統計類別權重
export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const leagueId = searchParams.get('league_id');

    if (!leagueId) {
      return Response.json(
        { success: false, error: '缺少聯盟 ID' },
        { status: 400 }
      );
    }

    const { errorResponse: readError } = await requireLeagueReadable(leagueId, { allowInvited: true, inviteCode: searchParams.get('code') || '' });
    if (readError) return readError;

    const { data, error } = await supabase
      .from('league_stat_category_weights')
      .select('*')
      .eq('league_id', leagueId)
      .order('category_type', { ascending: true })
      .order('category_name', { ascending: true });

    if (error) {
      console.error('Error fetching weights:', error);
      return Response.json(
        { success: false, error: '讀取項目權重失敗' },
        { status: 500 }
      );
    }

    return Response.json({ success: true, data: data || [] });
  } catch (err) {
    console.error('GET weights error:', err);
    return Response.json(
      { success: false, error: friendlyError(err) },
      { status: 500 }
    );
  }
}

// POST/PUT: 保存統計類別權重
export async function POST(request) {
  try {
    const body = await request.json();
    const { league_id, categoryWeights } = body;

    if (!league_id) {
      return Response.json(
        { success: false, error: '缺少聯盟 ID' },
        { status: 400 }
      );
    }

    // 只有該聯盟的主委／副主委可以修改權重
    const { errorResponse: roleError } = await requireLeagueRole(league_id);
    if (roleError) return roleError;

    if (!categoryWeights || typeof categoryWeights !== 'object') {
      return Response.json(
        { success: false, error: '項目權重格式不正確' },
        { status: 400 }
      );
    }

    // 首先刪除該聯盟的所有舊權重記錄
    const { error: deleteError } = await supabase
      .from('league_stat_category_weights')
      .delete()
      .eq('league_id', league_id);

    if (deleteError) {
      console.error('Error deleting old weights:', deleteError);
      return Response.json(
        { success: false, error: '刪除舊的項目權重失敗' },
        { status: 500 }
      );
    }

    // 準備新的權重記錄
    const weightsToInsert = [];

    // 處理 batter 權重
    if (categoryWeights.batter && typeof categoryWeights.batter === 'object') {
      Object.entries(categoryWeights.batter).forEach(([categoryName, weight]) => {
        weightsToInsert.push({
          league_id: league_id,
          category_type: 'batter',
          category_name: categoryName,
          weight: parseFloat(weight) || 1.0,
        });
      });
    }

    // 處理 pitcher 權重
    if (categoryWeights.pitcher && typeof categoryWeights.pitcher === 'object') {
      Object.entries(categoryWeights.pitcher).forEach(([categoryName, weight]) => {
        weightsToInsert.push({
          league_id: league_id,
          category_type: 'pitcher',
          category_name: categoryName,
          weight: parseFloat(weight) || 1.0,
        });
      });
    }

    // 如果有權重需要插入，則插入
    if (weightsToInsert.length > 0) {
      const { error: insertError } = await supabase
        .from('league_stat_category_weights')
        .insert(weightsToInsert);

      if (insertError) {
        console.error('Error inserting weights:', insertError);
        return Response.json(
          { success: false, error: '儲存項目權重失敗' },
          { status: 500 }
        );
      }
    }

    return Response.json({ 
      success: true, 
      message: '權重已儲存',
      count: weightsToInsert.length 
    });
  } catch (err) {
    console.error('POST weights error:', err);
    return Response.json(
      { success: false, error: friendlyError(err) },
      { status: 500 }
    );
  }
}

// DELETE: 刪除聯盟的所有權重（當 Scoring Type 改變時）
export async function DELETE(request) {
  try {
    const { searchParams } = new URL(request.url);
    const leagueId = searchParams.get('league_id');

    if (!leagueId) {
      return Response.json(
        { success: false, error: '缺少聯盟 ID' },
        { status: 400 }
      );
    }

    // 只有該聯盟的主委／副主委可以刪除權重
    const { errorResponse: roleError } = await requireLeagueRole(leagueId);
    if (roleError) return roleError;

    const { error } = await supabase
      .from('league_stat_category_weights')
      .delete()
      .eq('league_id', leagueId);

    if (error) {
      console.error('Error deleting weights:', error);
      return Response.json(
        { success: false, error: '刪除項目權重失敗' },
        { status: 500 }
      );
    }

    return Response.json({ 
      success: true, 
      message: '權重已刪除' 
    });
  } catch (err) {
    console.error('DELETE weights error:', err);
    return Response.json(
      { success: false, error: friendlyError(err) },
      { status: 500 }
    );
  }
}
