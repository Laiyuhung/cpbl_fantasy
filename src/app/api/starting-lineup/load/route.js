import { NextResponse } from 'next/server'
import supabase from '@/lib/supabaseServer'
import { friendlyError } from '@/lib/apiError'

export async function GET(req) {
  const { searchParams } = new URL(req.url)
  const date = searchParams.get('date')

  if (!date) {
    return NextResponse.json({ error: '缺少日期參數' }, { status: 400 })
  }

  const { data, error } = await supabase
    .from('starting_lineup')
    .select('*')
    .eq('date', date)

  if (error) {
    console.error('❌ Supabase 錯誤:', error)
    return NextResponse.json({ error: friendlyError(error) }, { status: 500 })
  }

  return NextResponse.json(data)
}
