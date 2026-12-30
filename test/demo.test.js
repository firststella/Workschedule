// 체험판의 저장 대역이 진짜 저장 규칙(SQL)과 같은 답을 하는지 같은 순서로 불러 대조한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createBackend, seed, sampleOrders } from '../dev/backend.js';
import { createDemo } from '../demo/backend.js';
import { fillMonth } from '../src/rules.js';

const store = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };
const h = n => randomBytes(n).toString('hex');

test('체험판은 진짜 저장 규칙과 같은 답을 한다', async t => {
  const b = await createBackend(); t.after(() => b.close()); await seed(b);
  const d = createDemo(store(), store());
  // 두 쪽 모두 같은 모양: 사람으로 부르기, 주인 링크, 등록
  const real = { call: (u, f, a) => b.rpc('authenticated', u, f, a), owner: async c => (await b.db.query('select public.owner_invite($1) as t', [c])).rows[0].t, accept: b.accept,
    login: async p => (await b.db.query('select id from auth.users where email = $1', [`u${p.id}@workschedule.invalid`])).rows[0]?.id };
  const demo = { call: async (u, f, a) => d.call(u, f, a), owner: async c => d.ownerInvite(c), accept: d.accept, login: async p => d.signIn(`u${p.id}@workschedule.invalid`, p.secret) };

  const play = async x => {
    const out = [], uid = {}, ids = {};
    const clean = v => JSON.parse(JSON.stringify(v === '' ? null : v ?? null, // 돌려줄 값이 없는 함수
      (k, y) => k === 'id' ? undefined : k === 'published_at' ? !!y : y));
    const say = async (who, fn, a) => { try { const v = await x.call(uid[who], fn, a); out.push([who, fn, fn === 'create_invite' ? v.length : clean(v)]); return v; } catch (e) { out.push([who, fn, e.message]); } };
    const reg = async (who, token) => { const p = { token, id: h(16), secret: h(32) }, r = await x.accept(p); out.push([who, r]); if (r.status === 200) uid[who] = await x.login(p); };
    const look = async () => { for (const w of ['관리자', '정-01', '정-03', '부-02']) { await say(w, 'home'); await say(w, 'admin_members'); for (const m of ['2027-01', '2027-02', '2027-03']) { await say(w, 'get_month', { p_month: m }); await say(w, 'admin_month', { p_month: m }); } } };

    for (const w of ['관리자', '정-01', '정-03']) await reg(w, await x.owner(w));
    for (const m of await x.call(uid.관리자, 'admin_members')) ids[m.code] = m.id;
    const inv = (w, c) => say(w, 'create_invite', { p_member: ids[c] }), rev = (w, c) => say(w, 'revoke_member', { p_member: ids[c] });
    await look();
    const old = await inv('관리자', '부-02'), tok = await inv('정-01', '부-02');
    await say('관리자', 'admin_members');
    await reg('부-02', old); await reg('부-02', tok); await reg('다른 휴대폰', tok);
    await reg('이상한 링크', 'x');
    await look();
    await inv('관리자', '부-02'); await inv('정-03', '부-03'); await inv('정-01', '관리자');
    await rev('정-01', '관리자'); await rev('관리자', '관리자'); await rev('정-03', '부-02'); await rev('관리자', '부-02');
    await look();
    const before = uid['정-01']; await reg('정-01', await inv('정-01', '정-01'));
    uid.옛휴대폰 = before; await say('옛휴대폰', 'home');
    const s = sampleOrders(), save = (w, m, r) => say(w, 'save_month', { p_month: m, p_start: s, p_next: r.next, p_excluded: ['정-05'], p_duties: r.duties });
    const jan = fillMonth('2027-01', s), feb = fillMonth('2027-02', s, { excluded: ['정-05'], continued: true });
    await save('관리자', '2027-01', jan); await save('정-03', '2027-02', feb);
    await save('관리자', '2027-02', { ...feb, duties: feb.duties.map((y, i) => i ? y : { ...y, code: '없는사람' }) });
    await save('관리자', '2027-02', { ...feb, duties: feb.duties.slice(4) });
    await look();
    await save('정-01', '2027-02', feb); await look();
    await say('정-03', 'publish_month', { p_month: '2027-02' }); await say('관리자', 'publish_month', { p_month: '2027-03' });
    await say('관리자', 'publish_month', { p_month: '2027-02' }); await say('관리자', 'publish_month', { p_month: '2027-02' });
    await look();
    return out;
  };
  const [r, m] = await Promise.all([play(real), play(demo)]);
  assert.ok(r.length > 100);
  r.forEach((x, i) => assert.deepEqual(m[i], x, `${i}번째: ${x[0]} ${x[1]}`));
});
