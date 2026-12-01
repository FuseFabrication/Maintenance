// Fuse Asset Maintenance – manage-login
// Lets an admin create sign-ins and reset passwords from Admin > People,
// without opening the Supabase dashboard. It runs on Supabase's servers,
// so the secret service key never reaches the browser.
//
// Every call must come from a signed-in user whose profile role is 'admin'.
// Actions (POST JSON):
//   { action: 'list' }                                        -> { logins: [{ login_id, role, has_profile }] }
//   { action: 'create', employee_number, password, role, name } -> { ok, existed }
//   { action: 'reset',  employee_number, password }           -> { ok }
import { createClient } from 'npm:@supabase/supabase-js@2';

const LOGIN_DOMAIN = Deno.env.get('LOGIN_DOMAIN') ?? 'fuse.example.com';
const ROLES = ['tablet', 'supervisor', 'admin'];
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function allUsers() {
  const out = [];
  for (let page = 1; page < 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    out.push(...data.users);
    if (data.users.length < 1000) break;
  }
  return out;
}
const loginOf = (email?: string) => String(email || '').split('@')[0].toLowerCase();

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return reply('ok');
  try {
    // Who is calling? Must be a signed-in admin.
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: who, error: whoErr } = await admin.auth.getUser(token);
    if (whoErr || !who?.user) return reply({ error: 'Please sign in again.' }, 401);
    const { data: me } = await admin.from('profiles').select('role').eq('user_id', who.user.id).maybeSingle();
    if (!me || me.role !== 'admin') return reply({ error: 'Only admins can manage logins.' }, 403);

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || '');

    if (action === 'list') {
      const users = await allUsers();
      const { data: profs } = await admin.from('profiles').select('user_id,role');
      const roleOf = new Map((profs || []).map((p) => [p.user_id, p.role]));
      return reply({ logins: users.map((u) => ({ login_id: loginOf(u.email), role: roleOf.get(u.id) || null, has_profile: roleOf.has(u.id) })) });
    }

    const num = String(body.employee_number || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{1,40}$/.test(num)) return reply({ error: 'Employee number can only use letters, numbers, dots, dashes and underscores.' }, 400);
    const password = String(body.password || '');
    if (password.length < 6) return reply({ error: 'The password needs at least 6 characters.' }, 400);
    const email = `${num}@${LOGIN_DOMAIN}`;
    const existing = (await allUsers()).find((u) => String(u.email || '').toLowerCase() === email);

    if (action === 'reset') {
      if (!existing) return reply({ error: `No login exists for ${num}. Use Create login instead.` }, 404);
      const { error } = await admin.auth.admin.updateUserById(existing.id, { password });
      if (error) throw error;
      return reply({ ok: true });
    }

    if (action === 'create') {
      const role = ROLES.includes(body.role) ? body.role : 'tablet';
      let uid = existing?.id;
      if (existing) {
        // The login was made earlier (for example in the Supabase dashboard). Set the new password.
        const { error } = await admin.auth.admin.updateUserById(existing.id, { password });
        if (error) throw error;
      } else {
        const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
        if (error) throw error;
        uid = data.user.id;
      }
      // Give it a profile now, so the role applies from the first sign-in.
      const { data: prof } = await admin.from('profiles').select('user_id').eq('user_id', uid).maybeSingle();
      if (prof) {
        const { error } = await admin.from('profiles').update({ role, login_id: num }).eq('user_id', uid);
        if (error) throw error;
      } else {
        const { error } = await admin.from('profiles').insert({ user_id: uid, role, login_id: num, display_name: String(body.name || '') });
        if (error) throw error;
      }
      return reply({ ok: true, existed: !!existing });
    }

    return reply({ error: 'Unknown action.' }, 400);
  } catch (e) {
    return reply({ error: (e as Error).message || String(e) }, 500);
  }
});
