// 이 컴퓨터에서만 쓰는 시험용 서버. 저장과 권한은 진짜 Postgres(PGlite)에서 실제 SQL로 돌고,
// 로그인 서버만 흉내 낸다. 인터넷에 올리지 않는다.
import { PGlite } from '@electric-sql/pglite';
import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { acceptInvite } from '../supabase/functions/accept-invite/core.js';
import { QUEUES, SEATS, fillMonth } from '../src/rules.js';

const MIGRATIONS = new URL('../supabase/migrations/', import.meta.url);

// Supabase에 이미 있는 것들의 최소 대역. 새 함수가 기본으로 모두에게 열리는 것까지 똑같이 둔다.
const STUB = `
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique not null, pw text not null);
create function auth.uid() returns uuid language sql stable as
  $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
grant usage on schema public, auth to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`;

const hashPw = pw => { const s = randomBytes(16).toString('hex'); return s + ':' + scryptSync(pw, s, 32).toString('hex'); };
const checkPw = (pw, h) => { const [s, k] = h.split(':'); return timingSafeEqual(scryptSync(pw, s, 32), Buffer.from(k, 'hex')); };

export async function createBackend(dataDir) {
  const db = new PGlite(dataDir);
  const fresh = !(await db.query("select 1 from pg_namespace where nspname = 'auth'")).rows.length;
  if (fresh) {
    await db.exec(STUB);
    for (const f of readdirSync(MIGRATIONS).sort()) await db.exec(readFileSync(new URL(f, MIGRATIONS), 'utf8'));
  }

  /** Supabase처럼 역할과 로그인 정보를 걸고 함수를 부른다. */
  const rpc = (role, uid, fn, args = {}) => db.transaction(async tx => {
    if (!/^[a-z_]+$/.test(fn) || !Object.keys(args).every(k => /^[a-z_]+$/.test(k))) throw new Error('잘못된 이름');
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(uid ? { sub: uid, role } : { role })]);
    await tx.exec(`set local role ${role}`);
    const names = Object.keys(args);
    const r = await tx.query(`select public.${fn}(${names.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as v`, Object.values(args));
    return r.rows[0].v;
  });

  const createUser = async (email, pw) => (await db.query('insert into auth.users (email, pw) values ($1, $2) returning id', [email, hashPw(pw)])).rows[0].id;
  const accept = body => acceptInvite({
    lookup: t => rpc('service_role', null, 'invite_lookup', { p_token: t }),
    createUser,
    deleteUser: id => db.query('delete from auth.users where id = $1', [id]),
    claim: (t, id) => rpc('service_role', null, 'claim_invite', { p_token: t, p_user: id }),
  }, body);

  // ---- 로그인 대역 ----
  const secret = randomBytes(32), refresh = new Map();
  const b64 = x => Buffer.from(JSON.stringify(x)).toString('base64url');
  const sign = p => { const h = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64(p); return h + '.' + createHmac('sha256', secret).update(h).digest('base64url'); };
  const verify = t => {
    const [h, p, s] = (t || '').split('.'); if (!s) return null;
    const good = createHmac('sha256', secret).update(h + '.' + p).digest(), got = Buffer.from(s, 'base64url');
    if (good.length !== got.length || !timingSafeEqual(good, got)) return null;
    const c = JSON.parse(Buffer.from(p, 'base64url')); return c.exp > Date.now() / 1000 ? c : null;
  };
  const session = u => {
    const now = Math.floor(Date.now() / 1000), r = randomUUID(); refresh.set(r, u);
    return { access_token: sign({ sub: u.id, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600 }), token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: r,
      user: { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } };
  };

  /** 화면이 부르는 Supabase 주소들. 모르는 주소면 null. */
  async function handle(method, url, headers, body) {
    const u = new URL(url, 'http://local'), claims = verify((headers.authorization || '').replace(/^Bearer /, ''));
    if (u.pathname === '/auth/v1/token') {
      if (u.searchParams.get('grant_type') === 'refresh_token') {
        const x = refresh.get(body.refresh_token); refresh.delete(body.refresh_token);
        const live = x && (await db.query('select 1 from auth.users where id = $1', [x.id])).rows.length;
        return live ? { status: 200, body: session(x) } : { status: 400, body: { error_code: 'refresh_token_not_found', message: 'Invalid Refresh Token' } };
      }
      const x = (await db.query('select * from auth.users where email = $1', [body.email])).rows[0];
      return x && checkPw(String(body.password), x.pw) ? { status: 200, body: session(x) } : { status: 400, body: { error_code: 'invalid_credentials', message: 'Invalid login credentials' } };
    }
    if (u.pathname === '/auth/v1/logout') return { status: 204 };
    if (u.pathname === '/functions/v1/accept-invite') return accept(body);
    // 시험용 지름길: 누구로든 들어가 볼 수 있게 등록 링크를 바로 준다. 실제 서비스에는 없다.
    if (u.pathname === '/functions/v1/dev-link') return { status: 200, body: { token: (await db.query('select public.owner_invite($1) as t', [body.code])).rows[0].t } };
    const fn = u.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/);
    if (fn && method === 'POST') {
      try { return { status: 200, body: await rpc(claims ? 'authenticated' : 'anon', claims?.sub, fn[1], body) }; }
      catch (e) { return { status: e.code === '42501' ? 403 : 400, body: { code: e.code, message: e.message } }; }
    }
    return null;
  }
  return { db, rpc, accept, createUser, handle, fresh, close: () => db.close() };
}

// ---- 가짜 자료: 시안과 같은 이름과 1월 순번 ----
export const pilots = Object.fromEntries(SEATS.map(r => [r, Array.from({ length: 9 }, (_, i) => `${r}-0${i + 1}`)]));
export const sampleOrders = () => Object.fromEntries(Object.keys(QUEUES).map((q, k) => [q, Object.fromEntries(SEATS.map(r => {
  const s = (k * 2 + (r === '부' ? 3 : 0)) % 9; return [r, [...pilots[r].slice(s), ...pilots[r].slice(0, s)]];
}))]));

/** 관리자, 예비 관리자(정-01이 겸함), 정-03은 등록한 상태. 나머지는 초대 전. 1월은 공개, 2월은 공개 전. */
export async function seed(b) {
  await b.db.query("insert into public.members (code, admin_kind) values ('관리자', 'main')");
  for (const r of SEATS) for (const p of pilots[r]) await b.db.query('insert into public.members (code, seat, admin_kind) values ($1, $2, $3)', [p, r, p === '정-01' ? 'backup' : null]);
  const uid = {};
  for (const c of ['관리자', '정-01', '정-03']) {
    uid[c] = await b.createUser(randomUUID() + '@workschedule.invalid', randomUUID());
    await b.db.query('update public.members set user_id = $1 where code = $2', [uid[c], c]);
  }
  const save = (m, start, r) => b.rpc('authenticated', uid.관리자, 'save_month', { p_month: m, p_start: start, p_next: r.next, p_excluded: [], p_duties: r.duties });
  const s1 = sampleOrders(), jan = fillMonth('2027-01', s1);
  await save('2027-01', s1, jan);
  await b.rpc('authenticated', uid.관리자, 'publish_month', { p_month: '2027-01' });
  await save('2027-02', jan.next, fillMonth('2027-02', jan.next, { continued: true }));
  return uid;
}
