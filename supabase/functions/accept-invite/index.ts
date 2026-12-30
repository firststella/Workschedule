// Supabase에 올리는 서버 기능. 아직 실제 Supabase에서 돌려 보지 않았다.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { acceptInvite } from './core.js';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const must = <T>({ data, error }: { data: T; error: unknown }) => { if (error) throw error; return data; };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  let status = 500, body: unknown = { error: '잠시 뒤 다시 시도해 주세요.' };
  try {
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    ({ status, body } = await acceptInvite({
      lookup: async (t: string) => must(await db.rpc('invite_lookup', { p_token: t })),
      createUser: async (email: string, secret: string) => must(await db.auth.admin.createUser({ email, password: secret, email_confirm: true })).user!.id,
      deleteUser: async (id: string) => { must(await db.auth.admin.deleteUser(id)); },
      claim: async (t: string, id: string) => must(await db.rpc('claim_invite', { p_token: t, p_user: id })),
    }, await req.json()));
  } catch (e) {
    console.error('accept-invite', e instanceof Error ? e.message : e);
  }
  return Response.json(body, { status, headers: cors });
});
