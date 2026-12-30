import { createClient } from '@supabase/supabase-js';
import { HOLIDAYS_READY, QUEUES, SEATS, SPECIAL, add, addMonth, daysOf, emWeek, fillMonth, iso, isOff, monday, queueOf, toDate } from './rules.js';

const env = import.meta.env;
const DEMO = import.meta.env.MODE === 'demo', TRY = import.meta.env.DEV || DEMO; // DEMO: 서버 없는 공개 체험판 (demo/)
const db = createClient(env.VITE_SUPABASE_URL || (env.DEV ? location.origin : ''), env.VITE_SUPABASE_KEY || (env.DEV ? 'dev' : ''));

const S = { view: 'load', me: null, tab: 'cal', month: null, data: {}, people: [], q: 'em-hol', r: '정', plan: null, invite: null, err: '' };
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const today = () => iso(new Date());
const fmt = s => { const d = toDate(s); return `${d.getMonth() + 1}월 ${d.getDate()}일(${'일월화수목금토'[d.getDay()]})`; };
const mname = m => `${+m.slice(0, 4)}년 ${+m.slice(5)}월`;
const hex = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('');
const tokenIn = s => s.match(/(?:^|[#&?])invite=([0-9a-f]{64})(?![0-9a-f])/)?.[1] ?? null;
// 메신저 안에서 열린 화면은 저장 공간이 따로라서, 거기서 등록하면 링크만 쓰고 만다.
const inApp = /KAKAOTALK|NAVER\(|Line\/|Instagram|FBAN|FBAV/i.test(navigator.userAgent);
const iosTab = /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone;

async function rpc(fn, args) {
  const { data, error, status } = await db.rpc(fn, args);
  if (!error) return data;
  const e = new Error(/[가-힣]/.test(error.message) ? error.message : '서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
  e.status = status; throw e;
}

// ---- 불러오기 ----
async function load() {
  const { data: { session } } = await db.auth.getSession();
  if (!session) { S.view = S.invite ? 'invite' : 'start'; return; }
  try { S.me = await rpc('home'); }
  catch (e) {
    if (e.status !== 403 && e.status !== 401) throw e;
    await db.auth.signOut({ scope: 'local' }); reset(); S.view = S.invite ? 'invite' : 'start';
    if (!S.invite) S.err = '이 휴대폰의 접속이 끊겼습니다. 관리자에게 새 링크를 부탁하세요.';
    return;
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
const startView = () => `<header><b>대기 근무표</b></header><main><h1>휴대폰 등록</h1>${errBox()}
  <p>관리자에게 받은 링크를 열거나, 아래에 붙여 넣으세요. 한 번 등록하면 다음부터는 바로 열립니다.</p>
  <form data-f="paste"><label for="link">받은 링크</label><input id="link" autocomplete="off" required><button class="btn">이 휴대폰 등록하기</button></form>
  ${TRY ? '<h3>시험용: 바로 들어가기</h3>' + ['관리자', '정-01', '정-03'].map(c => `<button class="btn sec" data-a="dev" data-v="${c}">${c}</button>`).join('') : ''}</main>`;
function inviteView() {
  const copy = `<button class="btn" data-a="copy" data-v="${esc(location.origin + location.pathname + '#invite=' + S.invite)}">링크 복사</button>`;
  const reg = (cls, t) => `<button class="btn ${cls}" data-a="register">${t}</button>`;
  const body = inApp ? `<p><b>메신저 안에서 열렸습니다.</b> 여기서는 등록이 이어지지 않습니다. 링크를 복사해 Safari나 Chrome 주소창에 붙여 넣어 주세요.</p>${copy}`
    : iosTab ? `<p>아이폰은 <b>홈 화면에 추가한 뒤</b> 등록해야 오래 유지됩니다.</p><p>1. 아래 단추로 링크를 복사합니다.<br>2. 공유 단추를 누르고 「홈 화면에 추가」를 고릅니다.<br>3. 새로 생긴 아이콘으로 열어 등록합니다. 링크를 묻는 화면이 나오면 붙여 넣으세요.</p>${copy}${reg('sec', '여기서 그냥 등록하기')}${DEMO ? '<p><b>체험판에서는 「여기서 그냥 등록하기」를 누르세요.</b> 홈 화면 아이콘으로 열면 체험 자료가 이어지지 않습니다.</p>' : ''}`
    : `<p>이 휴대폰을 등록하면 다음부터 비밀번호 없이 바로 열립니다. 링크는 한 번만 쓸 수 있으니 <b>본인 휴대폰</b>에서 눌러 주세요.</p>${reg('', '이 휴대폰 등록하기')}`;
  return `<header><b>대기 근무표</b></header><main><h1>휴대폰 등록</h1>${errBox()}${body}<p class="sm">휴대폰 잠금을 꼭 켜 두세요. 잠금이 풀려 있으면 누구나 근무표를 볼 수 있습니다.</p></main>`;
}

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
const STATE = { joined: '등록함', invited: '링크 보냄', none: '등록 전' };
const ROLE = { main: '관리자', backup: '예비 관리자' };
function people() {
  return '<h1>사람</h1><p class="sm">등록 링크는 한 번만 쓰이고 3일 뒤에 끝납니다. 한 사람이 휴대폰 한 대를 씁니다. 휴대폰을 잃어버리면 접속을 끊고 새 링크를 보내세요.</p>' + S.people.map(p => {
    const self = p.code === S.me.code, locked = p.admin_kind === 'main' && S.me.admin_kind !== 'main';
    const role = ROLE[p.admin_kind] && ROLE[p.admin_kind] !== p.code ? ` <span class="tag">${ROLE[p.admin_kind]}</span>` : '';
    return `<div class="row"><span class="g"><b>${esc(p.code)}</b>${role}<br><span class="sm">${STATE[p.state]}</span></span>${locked ? '' : self ? `<button class="mini" data-a="invite" data-v="${p.id}">새 휴대폰으로 옮기기</button>` : p.state === 'joined'
      ? `<button class="mini" data-a="revokeAsk" data-v="${p.id}">접속 끊기</button>` : `<button class="mini" data-a="invite" data-v="${p.id}">${p.state === 'invited' ? '새 링크' : '등록 링크'}</button>`}</div>`;
  }).join('');
}

// ---- 그리기 ----
function openSheet(h) { $('sheet').innerHTML = h + '<button class="btn sec" data-a="close">닫기</button>'; $('shade').hidden = false; $('sheet').scrollTop = 0; }
function closeSheet() { $('shade').hidden = true; $('sheet').innerHTML = ''; }
function draw() {
  if (S.view !== 'app') { $('app').innerHTML = { load: () => `<main>${errBox() || '<p>불러오는 중입니다.</p>'}${S.err ? '<button class="btn" data-a="reload">다시 시도</button>' : ''}</main>`, start: startView, invite: inviteView }[S.view](); return; }
  const tabs = [['cal', '달력'], ['ord', '순번'], ['ppl', '사람']];
  $('app').innerHTML = `<header><b>대기 근무표</b><button data-a="logoutAsk">${esc(S.me.code)} 등록 해제</button></header><main>${errBox()}${{ cal, ord, ppl: people }[S.tab]()}</main>`
    + (S.me.admin_kind ? `<nav>${tabs.map(([k, v]) => `<button class="${S.tab === k ? 'on' : ''}" data-a="tab" data-v="${k}">${v}</button>`).join('')}</nav>` : '');
}

let copyMsg = '';
const copied = t => { copyMsg = t; };
let busy = false;
async function run(fn) {
  if (busy) return;
  busy = true; $('app').classList.add('busy'); S.err = '';
  try { await fn(); } catch (e) { S.err = e.message; closeSheet(); scrollTo(0, 0); }
  busy = false; $('app').classList.remove('busy'); draw();
  if (copyMsg) { document.querySelectorAll('[data-a=copy]').forEach(b => { b.textContent = copyMsg; }); copyMsg = ''; }
}
const person = id => S.people.find(p => p.id === id);
const act = {
  reload: load, close: closeSheet,
  register: () => register(S.invite),
  async dev(code) { if (!TRY) return; const { data, error } = await db.functions.invoke('dev-link', { body: { code } }); if (error) throw error; await register(data.token); },
  logoutAsk() { openSheet(`<h2>이 휴대폰의 등록을 해제할까요?</h2><p>다시 쓰려면 새 링크가 필요합니다.${S.me.admin_kind === 'main' ? ' <b>관리자의 새 링크는 이 앱에서 받을 수 없고, Supabase에 들어가 직접 만들어야 합니다.</b> 휴대폰을 바꾸는 거라면 「사람」의 「새 휴대폰으로 옮기기」를 쓰세요.' : ''}</p><button class="btn red" data-a="logout">등록 해제</button>`); },
  async logout() { await db.auth.signOut({ scope: 'local' }); reset(); S.view = 'start'; },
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
    openSheet(`<h2>${esc(person(id).code)} 등록 링크</h2><p>${person(id).code === S.me.code ? '새 휴대폰에서 여세요. 등록이 끝나면 지금 휴대폰은 끊깁니다.' : '본인에게만 보내세요.'} <b>링크를 먼저 연 사람이 등록됩니다.</b> 닫으면 다시 볼 수 없고, 새로 만들면 이 링크는 못 씁니다.</p><div class="link">${esc(link)}</div><button class="btn" data-a="copy" data-v="${esc(link)}">링크 복사</button>${DEMO ? `<a class="btn sec" href="${esc(link)}" target="_blank" rel="noopener">받은 사람 휴대폰인 척 새 탭에서 열기</a><p class="sm">체험판 링크는 이 브라우저에서만 열립니다. 다른 사람에게 보내도 등록되지 않습니다.</p>` : ''}`);
  },
  async copy(v) { try { await navigator.clipboard.writeText(v); copied('복사했습니다'); } catch { copied('복사하지 못했습니다'); } },
  revokeAsk(id) { openSheet(`<h2>${esc(person(id).code)}의 접속을 끊을까요?</h2><p>로그인된 휴대폰에서 바로 근무표를 볼 수 없게 됩니다. 다시 쓰려면 새로 초대해야 합니다. 근무 배정은 바뀌지 않습니다.</p><button class="btn red" data-a="revoke" data-v="${id}">접속 끊기</button>`); },
  async revoke(id) { closeSheet(); await rpc('revoke_member', { p_member: id }); S.people = await rpc('admin_members'); },
};
const forms = {
  async paste() {
    const t = tokenIn($('link').value.trim());
    if (!t) throw new Error('등록 링크가 아닙니다. 받은 링크 전체를 붙여 넣어 주세요.');
    await register(t);
  },
};
// 응답이 끊겨도 다시 누르면 이어지도록, 끝날 때까지 이번 등록에 쓴 값을 휴대폰에 남겨 둔다.
async function register(token) {
  let p = JSON.parse(localStorage.getItem('pending') ?? 'null');
  if (p?.token !== token) { p = { token, id: hex(16), secret: hex(32) }; localStorage.setItem('pending', JSON.stringify(p)); }
  const r = await db.functions.invoke('accept-invite', { body: p });
  const { error } = await db.auth.signInWithPassword({ email: `u${p.id}@workschedule.invalid`, password: p.secret });
  if (error) throw new Error((await r.error?.context?.json?.().catch(() => null))?.error ?? '서버에 연결하지 못했습니다. 다시 눌러 주세요.');
  localStorage.removeItem('pending'); history.replaceState(null, '', location.pathname);
  reset(); S.invite = null; await load();
}

document.addEventListener('click', e => {
  if (e.target.id === 'shade') return closeSheet();
  const b = e.target.closest('[data-a]'); if (b) run(() => act[b.dataset.a](b.dataset.v));
});
document.addEventListener('submit', e => { e.preventDefault(); const f = forms[e.target.dataset.f]; if (f) run(f); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
// 다시 화면을 켜면 새 내용을 불러온다. 관리자가 순번을 손보는 중이면 그대로 둔다.
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.view === 'app' && S.tab === 'cal' && $('shade').hidden) run(load); });

// 이미 등록된 휴대폰이면 링크를 무시하고 바로 연다.
function start() { S.invite = tokenIn(location.hash); run(load); }
addEventListener('hashchange', start);
draw(); start();
