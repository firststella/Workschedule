import { createClient } from '@supabase/supabase-js';
import { HOLIDAYS_READY, QUEUES, SEATS, SPECIAL, add, addMonth, daysOf, emWeek, fillMonth, iso, isOff, monday, queueOf, toDate } from './rules.js';

const env = import.meta.env;
const db = createClient(env.VITE_SUPABASE_URL || (env.DEV ? location.origin : ''), env.VITE_SUPABASE_KEY || (env.DEV ? 'dev' : ''));

const S = { view: 'load', me: null, tab: 'cal', month: null, data: {}, people: [], q: 'em-hol', r: '정', plan: null, invite: null, err: '' };
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const today = () => iso(new Date());
const fmt = s => { const d = toDate(s); return `${d.getMonth() + 1}월 ${d.getDate()}일(${'일월화수목금토'[d.getDay()]})`; };
const mname = m => `${+m.slice(0, 4)}년 ${+m.slice(5)}월`;
const loginEmail = code => 'u' + [...new TextEncoder().encode(code)].map(b => b.toString(16).padStart(2, '0')).join('') + '@workschedule.invalid';

async function rpc(fn, args) {
  const { data, error, status } = await db.rpc(fn, args);
  if (!error) return data;
  const e = new Error(/[가-힣]/.test(error.message) ? error.message : '서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
  e.status = status; throw e;
}

// ---- 불러오기 ----
async function load() {
  const { data: { session } } = await db.auth.getSession();
  if (!session) { S.view = 'login'; return; }
  try { S.me = await rpc('home'); }
  catch (e) {
    if (e.status !== 403 && e.status !== 401) throw e;
    await db.auth.signOut({ scope: 'local' }); reset(); S.view = 'login';
    S.err = '접속이 끊겼습니다. 관리자에게 새 초대 링크를 부탁하세요.'; return;
  }
  const now = today().slice(0, 7), ms = S.me.months.map(m => m.month);
  if (!ms.includes(S.month)) S.month = ms.find(m => m >= now) ?? ms.at(-1) ?? null;
  const data = {};
  await Promise.all(ms.filter(m => m >= now || m === S.month).map(async m => { data[m] = await rpc('get_month', { p_month: m }); }));
  S.data = data;
  if (S.me.admin_kind) S.people = await rpc('admin_members'); else S.tab = 'cal';
  S.view = 'app';
}
function reset() { Object.assign(S, { me: null, data: {}, people: [], plan: null, month: null, tab: 'cal' }); closeSheet(); }
const byDay = m => { const t = {}; for (const d of S.data[m]?.duties ?? []) ((t[d.day] ??= [])[d.slot] ??= { label: d.label })[d.seat] = d.code; return t; };

// ---- 들어오기 ----
const errBox = () => S.err ? `<p class="err" role="alert">${esc(S.err)}</p>` : '';
const loginView = () => `<header><b>대기 근무표</b></header><main><h1>로그인</h1>${errBox()}
  <form data-f="login"><label for="code">이름</label><input id="code" name="username" autocomplete="username" placeholder="예: 정-03" required>
  <label for="pw">비밀번호</label><input id="pw" type="password" autocomplete="current-password" required>
  <button class="btn">들어가기</button></form>
  <p class="sm">처음이거나 비밀번호를 잊었다면 관리자에게 초대 링크를 부탁하세요.</p></main>`;
const inviteView = () => `<header><b>대기 근무표</b></header><main><h1>비밀번호 정하기</h1>${errBox()}
  <p>앞으로 쓸 비밀번호를 정해 주세요. 관리자도 볼 수 없습니다.</p>
  <form data-f="invite"><label for="pw">비밀번호 (8자 이상)</label><input id="pw" type="password" autocomplete="new-password" minlength="8" required>
  <label for="pw2">한 번 더</label><input id="pw2" type="password" autocomplete="new-password" minlength="8" required>
  <button class="btn">정하고 들어가기</button></form></main>`;

// ---- 달력 ----
function cal() {
  const m = S.month; let h = '';
  if (!m) return S.me.admin_kind ? '<p>아직 근무표가 없습니다.</p>' : '<p>아직 공개된 근무표가 없습니다.</p>';
  if (S.me.seat) {
    const all = Object.keys(S.data).sort().filter(x => S.data[x]?.published).flatMap(x => Object.entries(byDay(x)));
    const n = all.find(([s, x]) => s >= today() && x.some(y => y[S.me.seat] === S.me.code));
    if (n) {
      const x = n[1].find(y => y[S.me.seat] === S.me.code);
      h += `<div class="next ${x.label === '긴급대기' ? '' : 'fo'}"><span class="sm">내 다음 근무 (${esc(S.me.code)})</span><strong>${fmt(n[0])} ${esc(x.label)}</strong>함께: ${esc(x[S.me.seat === '정' ? '부' : '정'])}</div>`;
    }
  }
  const ms = S.me.months.map(x => x.month), i = ms.indexOf(m), pub = S.me.months[i].published;
  h += `<div class="month"><button data-a="go" data-v="${ms[i - 1] ?? ''}" aria-label="이전 달" ${i ? '' : 'disabled'}>‹</button><h1>${mname(m)} ${pub ? '' : '<span class="tag">공개 전</span>'}</h1><button data-a="go" data-v="${ms[i + 1] ?? ''}" aria-label="다음 달" ${i < ms.length - 1 ? '' : 'disabled'}>›</button></div>`;
  if (!pub) h += `<button class="btn" data-a="publishAsk">${mname(m)} 근무표 공개하기</button>`;
  h += '<div class="dow">' + [...'월화수목금토일'].map(x => `<span>${x}</span>`).join('') + '</div>';
  const ds = daysOf(m), t = byDay(m);
  for (let w = monday(ds[0]); w <= ds.at(-1); w = add(w, 7)) {
    const em = emWeek(w);
    h += `<div class="wl ${em ? 'em' : 'fo'}">${em ? '긴급대기 주: 위 긴급, 아래 후속' : '후속대기 주: 위 후속1, 아래 후속2'}</div><div class="wk">`;
    for (let k = 0; k < 7; k++) {
      const s = add(w, k); if (!s.startsWith(m)) { h += '<span></span>'; continue; }
      h += `<button class="day ${isOff(s) ? 'hol' : ''} ${s === today() ? 'today' : ''} ${s < today() ? 'past' : ''}" data-a="day" data-v="${s}"><span class="d">${toDate(s).getDate()}</span>`
        + (t[s] ?? []).map((x, slot) => SEATS.map((r, j) => `<span class="p s${slot} ${em ? 'em' : ''} ${slot && !j ? 'mid' : ''} ${x[r] === S.me.code ? 'me' : ''}">${esc(x[r])}</span>`).join('')).join('') + '</button>';
    }
    h += '</div>';
  }
  return h;
}

// ---- 순번 (관리자) ----
// 손볼 달: 공개 전인 첫 달. 다 공개했으면 그다음 달을 새로 만든다.
async function openPlan() {
  const ms = S.me.months, draft = ms.find(m => !m.published)?.month, last = ms.at(-1)?.month;
  const month = draft ?? (last && addMonth(last, 1));
  if (!month) { S.plan = { none: true }; return; }
  const cur = draft ? await rpc('admin_month', { p_month: draft }) : null;
  const prev = ms.some(m => m.month === addMonth(month, -1)) ? await rpc('admin_month', { p_month: addMonth(month, -1) }) : null;
  S.plan = { month, isNew: !draft, continued: !!prev, orders: structuredClone(cur?.start_orders ?? prev.next_orders), off: cur?.excluded ?? [], dirty: false };
}
function ord() {
  const p = S.plan;
  if (!p) return '<p>불러오는 중입니다.</p>';
  if (p.none) return '<p>시작할 순번이 없습니다.</p>';
  if (!HOLIDAYS_READY.includes(p.month)) return `<h1>${mname(p.month)} 순번</h1><p>${mname(p.month)}의 공휴일이 아직 들어 있지 않아 만들 수 없습니다.</p>`;
  let h = `<h1>${mname(p.month)} 시작 순번</h1><div class="chips">` + Object.entries(QUEUES).map(([k, v]) => `<button class="${S.q === k ? 'on' : ''}" data-a="q" data-v="${k}">${v}</button>`).join('')
    + '</div><div class="chips">' + SEATS.map(r => `<button class="${S.r === r ? 'on' : ''}" data-a="r" data-v="${r}">${r}조종사</button>`).join('')
    + '</div><p class="sm">첫 날짜에 1번이 앞자리, 2번이 뒷자리를 섭니다. 바꾼 뒤 맨 아래 단추를 눌러야 저장됩니다.</p>';
  p.orders[S.q][S.r].forEach((c, i) => {
    const off = p.off.includes(c);
    h += `<div class="row"><b>${i + 1}</b><span class="g">${esc(c)}</span><button class="mini ${off ? 'off' : ''}" data-a="off" data-v="${esc(c)}">${off ? '이달 제외' : '투입'}</button><button class="mini" data-a="mv" data-v="${i},-1" aria-label="${esc(c)} 위로">▲</button><button class="mini" data-a="mv" data-v="${i},1" aria-label="${esc(c)} 아래로">▼</button></div>`;
  });
  return h + `<button class="btn" data-a="${p.isNew ? 'fill' : 'fillAsk'}">${mname(p.month)} 순번대로 ${p.isNew ? '채우기' : '다시 채우기'}</button>`;
}

// ---- 사람 (관리자) ----
const STATE = { joined: '가입함', invited: '초대함', none: '초대 전' };
const ROLE = { main: '관리자', backup: '예비 관리자' };
function people() {
  return '<h1>사람</h1><p class="sm">초대 링크는 한 사람에게 한 번만 쓰이고 3일 뒤에 끝납니다. 휴대폰을 잃어버리면 접속을 끊고 다시 초대하세요.</p>' + S.people.map(p => {
    const locked = p.code === S.me.code || (p.admin_kind === 'main' && S.me.admin_kind !== 'main');
    const role = ROLE[p.admin_kind] && ROLE[p.admin_kind] !== p.code ? ` <span class="tag">${ROLE[p.admin_kind]}</span>` : '';
    return `<div class="row"><span class="g"><b>${esc(p.code)}</b>${role}<br><span class="sm">${STATE[p.state]}</span></span>${locked ? '' : p.state === 'joined'
      ? `<button class="mini" data-a="revokeAsk" data-v="${p.id}">접속 끊기</button>` : `<button class="mini" data-a="invite" data-v="${p.id}">${p.state === 'invited' ? '새 링크' : '초대 링크'}</button>`}</div>`;
  }).join('');
}

// ---- 그리기 ----
function openSheet(h) { $('sheet').innerHTML = h + '<button class="btn sec" data-a="close">닫기</button>'; $('shade').hidden = false; $('sheet').scrollTop = 0; }
function closeSheet() { $('shade').hidden = true; $('sheet').innerHTML = ''; }
function draw() {
  if (S.view !== 'app') { $('app').innerHTML = { load: `<main>${errBox() || '<p>불러오는 중입니다.</p>'}${S.err ? '<button class="btn" data-a="reload">다시 시도</button>' : ''}</main>`, login: loginView(), invite: inviteView() }[S.view]; return; }
  const tabs = [['cal', '달력'], ['ord', '순번'], ['ppl', '사람']];
  $('app').innerHTML = `<header><b>대기 근무표</b><button data-a="logout">${esc(S.me.code)} 로그아웃</button></header><main>${errBox()}${{ cal, ord, ppl: people }[S.tab]()}</main>`
    + (S.me.admin_kind ? `<nav>${tabs.map(([k, v]) => `<button class="${S.tab === k ? 'on' : ''}" data-a="tab" data-v="${k}">${v}</button>`).join('')}</nav>` : '');
}

let busy = false;
async function run(fn) {
  if (busy) return;
  busy = true; $('app').classList.add('busy'); S.err = '';
  try { await fn(); } catch (e) { S.err = e.message; closeSheet(); scrollTo(0, 0); }
  busy = false; $('app').classList.remove('busy'); draw();
}
const person = id => S.people.find(p => p.id === id);
const act = {
  reload: load, close: closeSheet,
  async logout() { await db.auth.signOut({ scope: 'local' }); reset(); S.view = 'login'; },
  async go(m) { S.data[m] ??= await rpc('get_month', { p_month: m }); S.month = m; },
  async tab(v) { S.tab = v; scrollTo(0, 0); if (v === 'ord' && !S.plan) await openPlan(); if (v === 'ppl') S.people = await rpc('admin_members'); },
  day(s) {
    openSheet(`<h2>${fmt(s)}</h2><span class="tag">${QUEUES[queueOf(s)]} 순번</span> ${SPECIAL[s]?.[1] ?? ''}` + (byDay(S.month)[s] ?? []).map(x =>
      `<h3>${esc(x.label)}</h3>` + SEATS.map(r => `<div class="row"><span class="g">${r}조종사 <b>${esc(x[r])}</b></span></div>`).join('')).join(''));
  },
  publishAsk() { openSheet(`<h2>${mname(S.month)} 근무표를 공개할까요?</h2><p>모든 조종사가 바로 볼 수 있고, 공개한 뒤에는 순번대로 다시 채울 수 없습니다.</p>${S.plan?.dirty ? '<p class="err">순번 화면에서 바꾸고 저장하지 않은 내용이 있습니다. 공개되는 것은 저장된 표입니다.</p>' : ''}<button class="btn" data-a="publish">공개하기</button>`); },
  async publish() { closeSheet(); await rpc('publish_month', { p_month: S.month }); S.plan = null; await load(); },
  q(v) { S.q = v; }, r(v) { S.r = v; },
  off(c) { const o = S.plan.off; S.plan.off = o.includes(c) ? o.filter(x => x !== c) : [...o, c]; S.plan.dirty = true; },
  mv(v) { const [i, n] = v.split(',').map(Number), o = S.plan.orders[S.q][S.r], j = i + n; if (j < 0 || j >= o.length) return; [o[i], o[j]] = [o[j], o[i]]; S.plan.dirty = true; },
  fillAsk() { openSheet(`<h2>${mname(S.plan.month)}을 다시 채울까요?</h2><p>지금 저장된 ${mname(S.plan.month)} 표가 지워지고, 이 순번대로 새로 채워집니다.</p><button class="btn" data-a="fill">다시 채우기</button>`); },
  async fill() {
    closeSheet();
    const p = S.plan, { next, duties } = fillMonth(p.month, p.orders, { excluded: p.off, continued: p.continued });
    await rpc('save_month', { p_month: p.month, p_start: p.orders, p_next: next, p_excluded: p.off, p_duties: duties });
    S.plan = null; S.month = p.month; S.tab = 'cal'; await load(); S.month = p.month; S.data[p.month] ??= await rpc('get_month', { p_month: p.month });
  },
  async invite(id) {
    const link = `${location.origin}${location.pathname}#invite=${await rpc('create_invite', { p_member: id })}`;
    S.people = await rpc('admin_members');
    openSheet(`<h2>${esc(person(id).code)} 초대 링크</h2><p>이 링크를 본인에게만 보내세요. 링크를 가진 사람이 가입할 수 있습니다. 닫으면 다시 볼 수 없고, 새로 만들면 이 링크는 못 씁니다.</p><div class="link">${esc(link)}</div><button class="btn" data-a="copy" data-v="${esc(link)}">링크 복사</button>`);
  },
  async copy(v) { try { await navigator.clipboard.writeText(v); $('sheet').querySelector('[data-a=copy]').textContent = '복사했습니다'; } catch { $('sheet').querySelector('[data-a=copy]').textContent = '복사하지 못했습니다. 위 글자를 길게 눌러 복사하세요'; } },
  revokeAsk(id) { openSheet(`<h2>${esc(person(id).code)}의 접속을 끊을까요?</h2><p>로그인된 휴대폰에서 바로 근무표를 볼 수 없게 됩니다. 다시 쓰려면 새로 초대해야 합니다. 근무 배정은 바뀌지 않습니다.</p><button class="btn red" data-a="revoke" data-v="${id}">접속 끊기</button>`); },
  async revoke(id) { closeSheet(); await rpc('revoke_member', { p_member: id }); S.people = await rpc('admin_members'); },
};
const forms = {
  async login() {
    const code = $('code').value.trim().normalize('NFC'), password = $('pw').value;
    await enter(code, password);
  },
  async invite() {
    const password = $('pw').value;
    if (password !== $('pw2').value) throw new Error('두 비밀번호가 다릅니다.');
    const { data, error } = await db.functions.invoke('accept-invite', { body: { token: S.invite, password } });
    if (error) throw new Error((await error.context?.json?.().catch(() => null))?.error ?? '서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
    S.invite = null; S.view = 'login';
    await enter(data.code, password);
  },
};
async function enter(code, password) {
  const { error } = await db.auth.signInWithPassword({ email: loginEmail(code), password });
  if (error) throw new Error(error.code === 'invalid_credentials' || error.status === 400 ? '이름 또는 비밀번호가 맞지 않습니다.' : '로그인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
  reset(); await load();
}

document.addEventListener('click', e => {
  if (e.target.id === 'shade') return closeSheet();
  const b = e.target.closest('[data-a]'); if (b) run(() => act[b.dataset.a](b.dataset.v));
});
document.addEventListener('submit', e => { e.preventDefault(); const f = forms[e.target.dataset.f]; if (f) run(f); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
// 다시 화면을 켜면 새 내용을 불러온다. 관리자가 순번을 손보는 중이면 그대로 둔다.
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.view === 'app' && S.tab === 'cal' && $('shade').hidden) run(load); });

function start() {
  const tok = location.hash.match(/^#invite=([0-9a-f]{64})$/)?.[1];
  if (tok) { history.replaceState(null, '', location.pathname); S.invite = tok; S.err = ''; S.view = 'invite'; draw(); } else if (S.view === 'load') run(load);
}
addEventListener('hashchange', start);
draw(); start();
