import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackend, seed, emailOf, sampleOrders } from '../dev/backend.js';
import { fillMonth } from '../src/rules.js';

const b = await createBackend();
const uid = await seed(b);
test.after(() => b.close());
const as = (who, fn, args) => b.rpc('authenticated', uid[who], fn, args);
const members = async () => Object.fromEntries((await as('관리자', 'admin_members')).map(m => [m.code, m]));
const login = async (code, password) => b.handle('POST', '/auth/v1/token?grant_type=password', {}, { email: emailOf(code), password });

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
    for (const [fn, a] of [['invite_lookup', { p_token: 'x' }], ['claim_invite', { p_token: 'x', p_user: uid['정-03'] }], ['manage_target', { p_member: uid['정-03'] }]])
      await assert.rejects(b.rpc(role, uid.관리자, fn, a), /permission denied/, fn);
  }
});

test('초대 링크는 한 번만 쓰이고, 비밀번호로 로그인된다', async () => {
  const tok = await as('관리자', 'create_invite', { p_member: (await members())['부-02'].id });
  assert.equal((await b.accept({ token: tok, password: 'short' })).status, 400);
  assert.deepEqual(await b.accept({ token: tok, password: 'my-pass-88' }), { status: 200, body: { code: '부-02' } });
  assert.equal((await b.accept({ token: tok, password: 'other-pass' })).status, 410);
  assert.equal((await login('부-02', 'my-pass-88')).status, 200);
  assert.equal((await login('부-02', 'other-pass')).status, 400);
  assert.equal((await members())['부-02'].state, 'joined');
});

test('같은 링크를 동시에 눌러도 한 명만 가입된다', async () => {
  const tok = await as('관리자', 'create_invite', { p_member: (await members())['부-03'].id });
  const r = await Promise.allSettled(['pass-aaaa', 'pass-bbbb'].map(password => b.accept({ token: tok, password })));
  assert.equal(r.filter(x => x.value?.status === 200).length, 1);
});

test('기한이 지난 링크와 새로 만들어 밀려난 링크는 못 쓴다', async () => {
  const id = (await members())['부-04'].id;
  const old = await as('관리자', 'create_invite', { p_member: id }), tok = await as('관리자', 'create_invite', { p_member: id });
  assert.equal((await b.accept({ token: old, password: 'pass-1234' })).status, 410);
  await b.db.query("update public.invites set expires_at = now() - interval '1 minute' where member_id = $1", [id]);
  assert.equal((await b.accept({ token: tok, password: 'pass-1234' })).status, 410);
});

test('접속을 끊으면 이미 로그인된 휴대폰도 바로 막히고, 다시 초대하면 들어온다', async () => {
  const id = (await members())['부-02'].id, s = (await login('부-02', 'my-pass-88')).body;
  const h = { authorization: 'Bearer ' + s.access_token };
  assert.equal((await b.handle('POST', '/rest/v1/rpc/home', h, {})).status, 200);
  await assert.rejects(as('관리자', 'create_invite', { p_member: id }), /이미 가입/);
  await as('관리자', 'revoke_member', { p_member: id });
  assert.equal((await b.handle('POST', '/rest/v1/rpc/home', h, {})).status, 403);
  const tok = await as('관리자', 'create_invite', { p_member: id });
  assert.equal((await b.accept({ token: tok, password: 'new-pass-1' })).status, 200);
  assert.equal((await login('부-02', 'my-pass-88')).status, 400);
  assert.equal((await b.handle('POST', '/rest/v1/rpc/home', h, {})).status, 403, '옛 휴대폰은 계속 막힌다');
});

test('예비 관리자는 근무표를 다루지만 관리자의 접속은 못 끊는다', async () => {
  const m = await members();
  assert.equal((await as('정-01', 'get_month', { p_month: '2027-02' })).published, false);
  await assert.rejects(as('정-01', 'revoke_member', { p_member: m.관리자.id }), /본인만/);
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
