// staff-admin: lets ACE supervisors add people, reset passwords and remove accounts.
// Creating and deleting sign-in accounts needs the service-role key, which must never be in the page,
// so the page calls this function instead. Every request is checked: the caller must be a supervisor.
//
// Deploy:  supabase functions deploy staff-admin --project-ref vdabtckwmvdhxxafrgpe
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided to Edge Functions automatically.

import { createClient } from 'npm:@supabase/supabase-js@2';

const FOUNDERS = ['alana.haupert@usu.edu', 'jonathan.young@usu.edu'];
const ROLES = ['caller', 'lead', 'supervisor'];
const ORIGINS = ['https://alana-haupert.github.io', 'http://localhost:8000', 'http://127.0.0.1:8000'];

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function cors(req: Request) {
  const origin = req.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': ORIGINS.includes(origin) ? origin : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

function tempPassword() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, b => chars[b % chars.length]).join('');
}

// The shared starting password supervisors set in People. Falls back to a random one if none is set.
async function startingPassword() {
  const { data } = await admin.from('ace_settings').select('value').eq('key', 'starting_password').maybeSingle();
  const shared = (data?.value || '').trim();
  return shared.length >= 8 ? { password: shared, shared: true } : { password: tempPassword(), shared: false };
}

async function isSupervisor(userId: string, email: string) {
  if (FOUNDERS.includes(email)) return true;
  const { data: st } = await admin.from('ace_staff').select('role').eq('user_id', userId).maybeSingle();
  if (st?.role === 'supervisor') return true;
  const { data: legacy } = await admin.from('supervisors').select('user_id').eq('user_id', userId).maybeSingle();
  return !!legacy;
}

async function findUserByEmail(email: string) {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const hit = data.users.find(u => (u.email || '').toLowerCase() === email);
    if (hit) return hit;
    if (data.users.length < 200) return null;
  }
  return null;
}

Deno.serve(async req => {
  const headers = { ...cors(req), 'Content-Type': 'application/json' };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  if (req.method !== 'POST') return reply(405, { error: 'Use POST.' });

  try {
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: { user }, error: authErr } = await admin.auth.getUser(token);
    if (authErr || !user) return reply(401, { error: 'Please sign in again.' });
    const myEmail = (user.email || '').toLowerCase();
    if (!user.email_confirmed_at || !(await isSupervisor(user.id, myEmail))) {
      return reply(403, { error: 'Only supervisors can manage people.' });
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || '');

    if (action === 'create') {
      const email = String(body.email || '').trim().toLowerCase();
      const name = String(body.name || '').trim().slice(0, 80);
      const role = String(body.role || '');
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return reply(400, { error: 'Enter a valid email address.' });
      if (!ROLES.includes(role)) return reply(400, { error: 'Choose caller, lead or supervisor.' });
      const { password, shared } = await startingPassword();
      let userId: string;
      const { data: made, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (made?.user) userId = made.user.id;
      else {
        // Already has a sign-in account (for example an existing supervisor): give it a new temporary password.
        const existing = await findUserByEmail(email);
        if (!existing) return reply(400, { error: error?.message || 'Could not create the account.' });
        userId = existing.id;
        const { error: upErr } = await admin.auth.admin.updateUserById(userId, { password, email_confirm: true });
        if (upErr) return reply(400, { error: upErr.message });
      }
      const { error: rowErr } = await admin.from('ace_staff')
        .upsert({ user_id: userId, email, name, role, must_change_password: true }, { onConflict: 'user_id' });
      if (rowErr) return reply(400, { error: rowErr.message });
      return reply(200, { ok: true, email, password, shared });
    }

    if (action === 'reset' || action === 'remove') {
      const userId = String(body.user_id || '');
      const { data: st } = await admin.from('ace_staff').select('email').eq('user_id', userId).maybeSingle();
      if (!st) return reply(404, { error: 'That person is not on the staff list.' });

      if (action === 'reset') {
        const { password, shared } = await startingPassword();
        const { error } = await admin.auth.admin.updateUserById(userId, { password });
        if (error) return reply(400, { error: error.message });
        await admin.from('ace_staff').update({ must_change_password: true }).eq('user_id', userId);
        return reply(200, { ok: true, email: st.email, password, shared });
      }

      if (FOUNDERS.includes(st.email.toLowerCase())) return reply(400, { error: 'Founding supervisors cannot be removed.' });
      if (userId === user.id) return reply(400, { error: 'You cannot remove yourself.' });
      const { error } = await admin.auth.admin.deleteUser(userId);   // also deletes their ace_staff row
      if (error) return reply(400, { error: error.message });
      return reply(200, { ok: true });
    }

    return reply(400, { error: 'Unknown action.' });
  } catch (e) {
    console.error(e);
    return reply(500, { error: 'Something went wrong. Please try again.' });
  }
});
