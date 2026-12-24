// Creates logins and sets passwords for an owner. Both need the server key, which must never reach the app.
// Everything else about a user (name, role, access) the app changes itself, under the database's own rules.
import { type SupabaseContext, withSupabase } from 'npm:@supabase/server@1.10.0'

type Request_ =
  | { action: 'create'; email: string; password: string; full_name: string; role: string; person_id: string | null }
  | { action: 'reset_password'; user_id: string; password: string }
type Answer = { status?: number; user_id?: string; error?: string }

const refuse = (error: string, status = 400): Answer => ({ status, error })

async function manage(ctx: SupabaseContext, body: Request_ | null): Promise<Answer> {
  const { data: role } = await ctx.supabase.rpc('my_role')
  if (role !== 'owner') return refuse('Only the owner can manage users', 403)

  const auth = ctx.supabaseAdmin.auth.admin
  if (typeof body?.password !== 'string' || body.password.length < 10) {
    return refuse('The password needs at least 10 characters')
  }
  // The person replaces this password at their first login.
  const secret = { password: body.password, user_metadata: { must_change_password: true } }

  if (body.action === 'create') {
    const created = await auth.createUser({ email: body.email, email_confirm: true, ...secret })
    if (created.error) return refuse(created.error.message)
    const user_id = created.data.user.id
    // Saved as the owner, so the database checks the role again and the history shows who did it.
    const profile = await ctx.supabase.from('profiles')
      .insert({ user_id, full_name: body.full_name, role: body.role, person_id: body.person_id })
    if (profile.error) {
      await auth.deleteUser(user_id) // no login without a profile
      return refuse(profile.error.message)
    }
    return { user_id }
  }

  if (body.action === 'reset_password') {
    const logged = await ctx.supabase.rpc('log_password_reset', { p_user_id: body.user_id })
    if (logged.error) return refuse(logged.error.message)
    const updated = await auth.updateUserById(body.user_id, secret)
    if (updated.error) return refuse(updated.error.message)
    return { user_id: body.user_id }
  }

  return refuse('Unknown action')
}

/** The app waits 20 seconds, so nothing in here may take longer than a few. */
const withTimeLimit: typeof fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(6_000) })

export default {
  fetch: withSupabase({ auth: 'user', supabaseOptions: { global: { fetch: withTimeLimit } } }, async (req, ctx) => {
    const started = Date.now()
    const body: Request_ | null = await req.json().catch(() => null)
    const { status = 200, ...answer } = await manage(ctx, body).catch((e): Answer => refuse(String(e), 500))
    // One line per request, in Supabase under Edge Functions > manage-users > Logs. Never a password or an address.
    console.log(JSON.stringify({
      event: 'manage-users', action: body?.action, by: ctx.userClaims?.id, status, ms: Date.now() - started, ...answer,
    }))
    return Response.json(answer, { status })
  }),
}
