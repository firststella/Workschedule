import test from 'node:test';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { createBackend, seed, sampleOrders } from '../dev/backend.js';
import { fillMonth } from '../src/rules.js';

const b = await createBackend();
const uid = await seed(b);
test.after(() => b.close());
const as = (who, fn, args) => b.rpc('authenticated', uid[who], fn, args);
const members = async () => Object.fromEntries((await as('관리자', 'admin_members')).map(m => [m.code, m]));
const h = n => randomBytes(n).toString('hex');
const phone = token => ({ token, id: h(16), secret: h(32) }); // 휴대폰 한 대가 등록하려고 만드는 값
const login = p => b.handle('POST', '/auth/v1/token?grant_type=password', {}, { email: `u${p.id}@workschedule.invalid`, password: p.secret });
const open = async p => { const s = (await login(p)).body, a = { authorization: 'Bearer ' + s.access_token }; return () => b.handle('POST', '/rest/v1/rpc/home', a, {}); };
const link = async (who, code) => as(who, 'create_invite', { p_member: (await members())[code].id });

test('조종사는 공개된 달만 본다', async () => {
  assert.deepEqual((await as('정-03', 'home')).months, [{ month: '2027-01', published: true }]);
  assert.equal((await as('정-03', 'get_month', { p_month: '2027-01' })).duties.length, 31 * 4);
  assert.equal(await as('정-03', 'get_month', { p_month: '2027-02' }), null);
  assert.equal((await as('관리자', 'get_month', { p_month: '2027-02' })).duties.length, 28 * 4);
});

test('조종사는 관리자 기능을 하나도 못 쓴다', async () => {
  const id = (await members())['정-05'].id;
  const calls = { admin_members: {}, create_invite: { p_member: id }, revoke_member: { p_member: id }, admin_month: { p_month: '2027-02' },
    publish_month: { p_month: '2027-02' }, save_month: { p_month: '2027-03', p_start: {}, p_next: {}, p_excluded: [], p_duties: [] } };
  for (const [fn, a] of Object.entries(calls)) await assert.rejects(as('정-03', fn, a), /관리자만/, fn);
});

test('로그인하지 않았거나 명단에 없으면 아무것도 못 본다', async () => {
  await assert.rejects(b.rpc('anon', null, 'home'), /permission denied/);
  await assert.rejects(b.rpc('anon', null, 'get_month', { p_month: '2027-01' }), /permission denied/);
  await assert.rejects(b.rpc('authenticated', '00000000-0000-0000-0000-000000000001', 'home'), /접속 권한/);
});

test('표를 직접 읽거나, 내부 함수를 부를 수 없다', async () => {
  for (const role of ['anon', 'authenticated']) {
    for (const t of ['members', 'invites', 'months', 'duties', 'logs'])
      await assert.rejects(b.db.transaction(async tx => { await tx.exec(`set local role ${role}`); await tx.query(`select * from public.${t}`); }), /permission denied/, t);
    for (const [fn, a] of [['invite_lookup', { p_token: 'x' }], ['claim_invite', { p_token: 'x', p_user: uid['정-03'] }], ['manage_target', { p_member: uid['정-03'] }],
      ['new_invite', { p_member: uid['정-03'] }], ['owner_invite', { p_code: '관리자' }]])
      await assert.rejects(b.rpc(role, uid.관리자, fn, a), /permission denied/, fn);
  }
});

test('링크를 열면 비밀번호 없이 등록되고, 링크는 한 번만 쓰인다', async () => {
  const p = phone(await link('관리자', '부-02'));
  assert.equal((await b.accept({ ...p, secret: 'short' })).status, 400);
  assert.equal((await b.accept(p)).status, 200);
  assert.equal((await (await open(p))()).body.code, '부-02');
  const other = phone(p.token);
  assert.equal((await b.accept(other)).status, 410);
  assert.equal((await login(other)).status, 400);
  assert.equal((await login(p)).status, 200, '응답이 끊겼다가 다시 눌러도 같은 휴대폰은 이어진다');
});

test('같은 링크를 두 휴대폰이 동시에 눌러도 한 대만 등록된다', async () => {
  const tok = await link('관리자', '부-03'), r = await Promise.all([phone(tok), phone(tok)].map(b.accept));
  assert.deepEqual(r.map(x => x.status).sort(), [200, 410]);
});

test('기한이 지난 링크와 새로 만들어 밀려난 링크는 못 쓴다', async () => {
  const old = await link('관리자', '부-04'), tok = await link('관리자', '부-04');
  assert.equal((await b.accept(phone(old))).status, 410);
  await b.db.query("update public.invites set expires_at = now() - interval '1 minute'");
  assert.equal((await b.accept(phone(tok))).status, 410);
});

test('접속을 끊으면 등록된 휴대폰도 바로 막히고, 새 링크로 다시 들어온다', async () => {
  const id = (await members())['부-05'].id, p = phone(await link('관리자', '부-05'));
  await b.accept(p); const home = await open(p);
  assert.equal((await home()).status, 200);
  await assert.rejects(link('관리자', '부-05'), /이미 등록/);
  await as('관리자', 'revoke_member', { p_member: id });
  assert.equal((await home()).status, 403);
  const p2 = phone(await link('관리자', '부-05')); await b.accept(p2);
  assert.equal((await (await open(p2))()).status, 200);
  assert.equal((await home()).status, 403, '옛 휴대폰은 계속 막힌다');
});

test('관리자가 새 휴대폰으로 옮기면 옛 휴대폰이 끊긴다', async () => {
  const p = phone(await link('정-01', '정-01'));
  assert.equal((await as('정-01', 'home')).code, '정-01', '새 휴대폰이 등록되기 전까지는 그대로 쓴다');
  await b.accept(p);
  await assert.rejects(as('정-01', 'home'), /접속 권한/);
  const home = await open(p); assert.equal((await home()).body.admin_kind, 'backup');
  uid['정-01'] = (await b.db.query("select user_id from public.members where code = '정-01'")).rows[0].user_id;
});

test('관리자가 휴대폰을 잃어버리면 서버 주인이 링크를 만들어 복구한다', async () => {
  const tok = (await b.db.query("select public.owner_invite('관리자') as t")).rows[0].t;
  await assert.rejects(as('관리자', 'home'), /접속 권한/);
  const p = phone(tok); await b.accept(p);
  assert.equal((await (await open(p))()).body.admin_kind, 'main');
  uid.관리자 = (await b.db.query("select user_id from public.members where code = '관리자'")).rows[0].user_id;
});

test('예비 관리자는 근무표를 다루지만 관리자의 접속은 못 끊는다', async () => {
  const m = await members();
  assert.equal((await as('정-01', 'get_month', { p_month: '2027-02' })).published, false);
  await assert.rejects(as('정-01', 'revoke_member', { p_member: m.관리자.id }), /본인만/);
  await assert.rejects(link('정-01', '관리자'), /본인만/);
  await assert.rejects(as('관리자', 'revoke_member', { p_member: m.관리자.id }), /자기 접속/);
});

test('공개한 달은 다시 채울 수 없고, 명단에 없는 사람이나 빈 날은 저장되지 않는다', async () => {
  const s = sampleOrders(), save = (m, duties) => as('관리자', 'save_month', { p_month: m, p_start: s, p_next: s, p_excluded: [], p_duties: duties });
  const jan = fillMonth('2027-01', s).duties, feb = fillMonth('2027-02', s).duties;
  await assert.rejects(save('2027-01', jan), /이미 공개한/);
  await assert.rejects(save('2027-02', feb.map((d, i) => i ? d : { ...d, code: '없는사람' })), /명단에 없는/);
  await assert.rejects(save('2027-02', feb.slice(4)), /채워지지 않은/);
  assert.equal((await as('관리자', 'get_month', { p_month: '2027-02' })).duties.length, 28 * 4, '실패하면 원래 표가 남는다');
});

test('공개하면 조종사에게 보인다', async () => {
  await as('정-01', 'publish_month', { p_month: '2027-02' });
  assert.equal((await as('정-03', 'get_month', { p_month: '2027-02' })).duties.length, 28 * 4);
});
