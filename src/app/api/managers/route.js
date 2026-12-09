import supabase from '@/lib/supabaseServer'
import { requireSiteAdmin } from '@/lib/auth';
import { friendlyError } from '@/lib/apiError'

export async function GET() {
  const { errorResponse: authError } = await requireSiteAdmin()
  if (authError) return authError

  const { data, error } = await supabase
    .from('managers')
    .select('id, team_name')
    .in('id', [1, 2, 3, 4])

  if (error) return Response.json({ error: friendlyError(error) }, { status: 500 })

  return Response.json(data)
}
