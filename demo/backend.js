// 체험판 전용 저장 대역. 서버 없이 이 브라우저 안에만 가짜 자료를 둔다. 보안 장치가 아니다.
// 규칙은 supabase/migrations와 같아야 한다 (test/demo.test.js가 대조한다).
import { acceptInvite } from '../supabase/functions/accept-invite/core.js';
import { SEATS, daysOf, fillMonth } from '../src/rules.js';
import { pilots, sampleOrders } from '../dev/sample.js';

const DB = 'workschedule-demo', ME = 'workschedule-demo-me';
const uuid = () => crypto.randomUUID();
const deny = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

/** 관리자, 정-01(예비 관리자), 정-03은 등록한 상태. 1월은 공개, 2월은 공개 전. */
function seed() {
  const s1 = sampleOrders(), jan = fillMonth('2027-01', s1), feb = fillMonth('2027-02', jan.next, { continued: true });
  const month = (m, start, r, published_at) => ({ month: m, start_orders: start, next_orders: r.next, excluded: [], published_at });
  const person = (code, seat, admin_kind) => ({ id: uuid(), code, seat, admin_kind, user_id: ['관리자', '정-01', '정-03'].includes(code) ? uuid() : null });
  return {
    members: [person('관리자', null, 'main'), ...SEATS.flatMap(r => pilots[r].map(p => person(p, r, p === '정-01' ? 'backup' : null)))],
    months: [month('2027-01', s1, jan, new Date().toISOString()), month('2027-02', jan.next, feb, null)],
    duties: [['2027-01', jan], ['2027-02', feb]].flatMap(([m, r]) => r.duties.map(d => ({ ...d, source: m }))),
    users: [], invites: [],
  };
}

/** disk: 휴대폰 전체의 저장 공간, tab: 이 탭만의 저장 공간. 탭 하나가 휴대폰 한 대 노릇을 한다. */
export function createDemo(disk, tab) {
  // 도중에 실패하면 저장하지 않으므로 원래 자료가 남는다.
  const tx = fn => { const s = JSON.parse(disk.getItem(DB) ?? 'null') ?? seed(), r = fn(s); disk.setItem(DB, JSON.stringify(s)); return r; };

  const member = (s, uid) => s.members.find(m => uid && m.user_id === uid) ?? deny('접속 권한이 없습니다.', 403);
  const admin = (s, uid) => { const m = member(s, uid); return m.admin_kind ? m : deny('관리자만 할 수 있습니다.', 403); };
  const target = (s, uid, id) => {
    const a = admin(s, uid), t = s.members.find(m => m.id === id) ?? deny('없는 사람입니다.');
    if (t.admin_kind === 'main' && a.admin_kind !== 'main') deny('관리자의 접속은 관리자 본인만 바꿀 수 있습니다.', 403);
    return t;
  };
  const drop = (s, id) => { s.invites = s.invites.filter(i => i.member_id !== id); };
  const newInvite = (s, id) => { drop(s, id); const token = (uuid() + uuid()).replaceAll('-', ''); s.invites.push({ token, member_id: id, expires: Date.now() + 3 * 864e5 }); return token; };
  const live = (s, token) => s.invites.find(i => i.token === token && i.expires > Date.now());

  const fns = {
    home(s, uid) {
      const m = member(s, uid);
      return { code: m.code, seat: m.seat, admin_kind: m.admin_kind, months: s.months.filter(x => x.published_at || m.admin_kind).map(x => ({ month: x.month, published: !!x.published_at })) };
    },
    get_month(s, uid, { p_month }) {
      const m = member(s, uid), mo = s.months.find(x => x.month === p_month);
      if (!mo || (!mo.published_at && !m.admin_kind)) return null;
      const key = d => d.day + d.slot + SEATS.indexOf(d.seat);
      return { month: mo.month, published: !!mo.published_at, duties: s.duties.filter(d => d.day.startsWith(p_month))
        .sort((a, b) => key(a) < key(b) ? -1 : 1).map(({ day, slot, seat, label, code }) => ({ day, slot, seat, label, code })) };
    },
    admin_members(s, uid) {
      admin(s, uid);
      return s.members.map(({ id, code, seat, admin_kind, user_id }) => ({ id, code, seat, admin_kind, state: user_id ? 'joined' : s.invites.some(i => i.member_id === id && live(s, i.token)) ? 'invited' : 'none' }));
    },
    create_invite(s, uid, { p_member }) {
      const t = target(s, uid, p_member);
      if (t.user_id && t.user_id !== uid) deny('이미 등록했습니다. 접속을 끊은 뒤 다시 초대하세요.');
      return newInvite(s, t.id);
    },
    revoke_member(s, uid, { p_member }) {
      const t = target(s, uid, p_member);
      if (t.user_id === uid) deny('자기 접속은 끊을 수 없습니다.');
      drop(s, t.id); t.user_id = null; return null;
    },
    admin_month(s, uid, { p_month }) { admin(s, uid); return s.months.find(x => x.month === p_month) ?? null; },
    save_month(s, uid, { p_month, p_start, p_next, p_excluded, p_duties }) {
      admin(s, uid);
      if (s.months.some(x => x.month >= p_month && x.published_at)) deny('이미 공개한 달은 다시 채울 수 없습니다.');
      s.months = s.months.filter(x => x.month < p_month); s.duties = s.duties.filter(d => d.source < p_month);
      if (!p_duties.every(d => s.members.some(m => m.code === d.code && m.seat === d.seat))) deny('명단에 없는 사람이 근무표에 있습니다.');
      s.months.push({ month: p_month, start_orders: p_start, next_orders: p_next, excluded: p_excluded, published_at: null });
      s.duties.push(...p_duties.map(d => ({ ...d, source: p_month })));
      if (daysOf(p_month).some(day => s.duties.filter(d => d.day === day).length !== 4)) deny('하루 4명이 채워지지 않은 날이 있습니다.');
      return null;
    },
    publish_month(s, uid, { p_month }) {
      admin(s, uid);
      if (s.months.some(x => x.month < p_month && !x.published_at)) deny('앞선 달부터 공개해 주세요.');
      const mo = s.months.find(x => x.month === p_month && !x.published_at) ?? deny('공개할 근무표가 없습니다.');
      mo.published_at = new Date().toISOString(); return null;
    },
  };

  const call = (uid, fn, args = {}) => tx(s => fns[fn](s, uid, args));
  const ownerInvite = code => tx(s => { const m = s.members.find(x => x.code === code) ?? deny('없는 사람입니다.'); m.user_id = null; return newInvite(s, m.id); });
  const accept = body => acceptInvite({
    lookup: t => tx(s => s.members.find(m => m.id === live(s, t)?.member_id)?.code),
    createUser: (email, pw) => tx(s => { const id = uuid(); s.users.push({ id, email, pw }); return id; }),
    deleteUser: id => tx(s => { s.users = s.users.filter(u => u.id !== id); }),
    claim: (t, id) => tx(s => { const i = live(s, t); if (!i) return false; drop(s, i.member_id); s.members.find(m => m.id === i.member_id).user_id = id; return true; }),
  }, body);
  const signIn = (email, pw) => tx(s => s.users.find(u => u.email === email && u.pw === pw)?.id ?? null);

  // 화면(src/main.js)이 쓰는 만큼만 Supabase 연결과 같은 모양으로 답한다.
  const client = {
    async rpc(fn, args) { try { return { data: call(tab.getItem(ME), fn, args), error: null, status: 200 }; } catch (e) { return { data: null, error: e, status: e.status ?? 500 }; } },
    auth: {
      async getSession() { return { data: { session: tab.getItem(ME) ? {} : null } }; },
      async signOut() { tab.removeItem(ME); return { error: null }; },
      async signInWithPassword({ email, password }) { const id = signIn(email, password); if (id) tab.setItem(ME, id); return { error: id ? null : new Error('Invalid login credentials') }; },
    },
    functions: {
      async invoke(name, { body }) {
        if (name === 'dev-link') return { data: { token: ownerInvite(body.code) }, error: null };
        const r = await accept(body);
        return r.status === 200 ? { data: r.body, error: null } : { data: null, error: { context: { json: async () => r.body } } };
      },
    },
  };
  return { call, accept, signIn, ownerInvite, client, reset() { disk.removeItem(DB); disk.removeItem('pending'); tab.removeItem(ME); } };
}

export const createClient = () => createDemo(localStorage, sessionStorage).client;
