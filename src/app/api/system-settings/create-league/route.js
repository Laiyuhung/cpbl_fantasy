import { NextResponse } from 'next/server';
import { requireSiteAdmin } from '@/lib/server/auth'
import { readFlag, setFlag } from '@/lib/server/systemFlags';
import { friendlyError } from '@/lib/shared/apiError'

export async function GET() {
  try {
    const { value, updatedAt, error } = await readFlag('disableCreateLeague');
    if (error) {
      return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }
    return NextResponse.json({ success: true, disabled: value, updatedAt });
  } catch (error) {
    return NextResponse.json({ success: false, error: friendlyError(error, '伺服器發生錯誤') }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const { errorResponse } = await requireSiteAdmin();
    if (errorResponse) return errorResponse;

    const body = await request.json();
    const disabled = body?.disabled;

    if (typeof disabled !== 'boolean') {
      return NextResponse.json({ success: false, error: 'disabled 必須是 true 或 false' }, { status: 400 });
    }

    const { error } = await setFlag('disableCreateLeague', disabled);

    if (error) {
      return NextResponse.json({ success: false, error: friendlyError(error) }, { status: 500 });
    }

    const { value, updatedAt } = await readFlag('disableCreateLeague');
    return NextResponse.json({
      success: true,
      disabled: value,
      updatedAt,
      message: disabled ? '已關閉建立聯盟' : '已開放建立聯盟',
    });
  } catch (error) {
    return NextResponse.json({ success: false, error: friendlyError(error, '伺服器發生錯誤') }, { status: 500 });
  }
}
