// 관리자 혼자 쓰는 근무표 작성 도구의 화면. 자료는 이 브라우저에만 저장하고 어디로도 보내지 않는다.
// 한 달씩 쓴다: 확정 → 다음 달 인원 변동 저장 → 새로 작성.
import { QUEUES, SEATS, add, addMonth, daysOf, iso, monday, toDate } from '../src/rules.js';
import { build, compare, fmt, newPlan } from './planner.js';

const KEY = 'workschedule-tool';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const clone = x => JSON.parse(JSON.stringify(x));
const today = () => iso(new Date());
const mname = m => `${+m.slice(0, 4)}년 ${+m.slice(5)}월`;
const mo = m => `${+m.slice(5)}월`;
const KIND = { wd: '평일', pre: '휴일 전 평일', hol: '휴일', fest: '명절' };
const iosTab = /iPhone|iPad/.test(navigator.userAgent) && !navigator.standalone;
const FAKE = r => Array.from({ length: 9 }, (_, i) => `${r}-0${i + 1}`).join('\n');

let st = null, P = null;                 // 자료와, 자료로 계산한 표
const hist = [];                         // 되돌리기용 이전 자료 (앱을 닫으면 사라진다)
const U = { tab: 'cal', sub: '', m: null, q: 'em-hol', r: '정', next: null, err: '', file: null, setup: {} };
const nm = id => id ? esc(P.name(id)) : '<b style="color:var(--red)">빈자리</b>';
const last = () => st.months.at(-1);

// ---- 저장 ----
function read(raw) { // 저장된 자료나 백업 파일을 읽는다. 표가 계산되지 않으면 쓰지 않는다.
  const x = JSON.parse(raw);
  if (x?.v !== 1 || !Array.isArray(x.people) || !Array.isArray(x.months) || !x.months.length) throw new Error('이 도구의 백업 파일이 아닙니다.');
  return [x, build(x)];
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(st)); }
  catch { throw new Error('이 브라우저에 저장하지 못했습니다. 저장 공간이나 개인정보 보호 모드를 확인해 주세요.'); }
}
/** 자료를 바꾸는 유일한 길. 표가 계산되지 않으면 아무것도 바꾸지 않는다. keep: 확정한 달이 바뀌면 거절한다. */
function change(txt, fn, { keep = false } = {}) {
  const n = clone(st); fn(n);
  const np = build(n);
  if (keep) { const d = compare(st, P, np).days.filter(P.isOk); if (d.length) throw new Error(`확정한 달의 근무가 바뀌어 그대로 두었습니다(${fmt(d[0])} 등 ${d.length}일). ${d[0].startsWith(last().m) ? "바꾸려면 달력에서 확정을 먼저 푸세요." : "이미 다음 달을 작성했으니, 그 달은 달력에서 날짜를 눌러 직접 바꿔 주세요."}`); }
  if (txt) { n.log.unshift({ t: new Date().toISOString(), txt }); n.log.length = Math.min(n.log.length, 300); }
  const was = [st, P]; [st, P] = [n, np];
  try { save(); } catch (e) { [st, P] = was; throw e; }
  hist.push(was[0]); if (hist.length > 30) hist.shift();
}
function open(x, p) { st = x; P = p; U.m = last().m; U.tab = 'cal'; U.sub = ''; }

// ---- 처음 시작 ----
const firstMonday = m => { let s = m + '-01'; while (toDate(s).getDay() !== 1) s = add(s, 1); return s; };
function setup() {
  const now = today().slice(0, 7), s = U.setup; s.m ??= addMonth(now, 1); s.w ??= 'em'; s.정 ??= FAKE('정'); s.부 ??= FAKE('부');
  return `<header><b>대기 근무표 작성</b></header><main><h1>처음 한 번만 정합니다</h1>${err()}
  ${iosTab ? '<div class="pend"><b>먼저 홈 화면에 추가해 주세요.</b><br>공유 단추 → 「홈 화면에 추가」 후 그 아이콘으로 여세요. Safari에서 바로 쓰면 며칠 안 열었을 때 자료가 지워질 수 있고, 나중에 옮기려면 백업 파일이 필요합니다.</div>' : ''}
  <p class="sm">자료는 이 기기에만 저장됩니다. 로그인도, 다른 사람의 등록도 필요 없습니다.</p>
  <label class="who">시작하는 달 <select id="s-m" data-c="setup">${[0, 1, 2, 3].map(i => opt(addMonth(now, i), mname(addMonth(now, i)), addMonth(now, i) === s.m)).join('')}</select></label>
  <label class="who">${fmt(firstMonday(s.m))} 주는 <select id="s-w" data-c="setup">${opt('em', '긴급대기 주', s.w === 'em')}${opt('fo', '후속대기 주', s.w === 'fo')}</select></label>
  ${SEATS.map(r => `<label for="s-${r}">${r}조종사 (한 줄에 한 명)</label><textarea id="s-${r}" rows="9" data-c="setup">${esc(s[r])}</textarea>`).join('')}
  <button class="btn" data-a="begin">시작하기</button><button class="btn sec" data-a="restore">백업 파일로 이어서 하기</button></main>`;
}
const err = () => U.err ? `<p class="err" role="alert">${esc(U.err)}</p>` : '';
const opt = (v, t, sel) => `<option value="${esc(v)}"${sel ? ' selected' : ''}>${esc(t)}</option>`;
const fld = (l, id, o) => `<label class="who">${l} <select id="${id}">${o}</select></label>`;

// ---- 달력 ----
const vacs = () => Object.keys(P.vac).filter(v => { const [s, k, r] = v.split('|'); return P.isOk(s) && !P.duty[s][k][r]; }).sort();
const cnt = (p, m) => daysOf(m).filter(s => P.find(s, p) >= 0).length;
const weekOf = (s, ds) => {
  const wd = [0, 1, 2, 3, 4, 5, 6].map(i => add(s, i)).filter(x => ds.includes(x)), ty = [...new Set(wd.map(x => P.dep(x) ? 'dep' : P.emWeek(x) ? 'em' : 'fo'))];
  const txt = ty.length > 1 ? '주중에 바뀌는 주: 날짜를 눌러 확인' : { dep: '파견 중: 부대는 후속대기만', em: '긴급대기 주: 위 긴급, 아래 후속', fo: '후속대기 주: 위 후속1, 아래 후속2' }[ty[0]];
  const crews = [...new Set(wd.map(P.crew).filter(Boolean))].map(c => `긴급대기(파견): ${P.name(c.정)}, ${P.name(c.부)}${c.from > s ? ` (${toDate(c.from).getDate()}일부터)` : ''}`);
  return { cls: ty[0] === 'em' ? 'em' : 'fo', txt: txt + (wd.some(x => P.flips(x) % 2) ? ' (뒤바뀜)' : ''), crews };
};
function cal() {
  const m = U.m, i = st.months.findIndex(x => x.m === m), ok = st.months[i].ok, isLast = i === st.months.length - 1, ds = daysOf(m);
  const v = vacs().filter(x => x.startsWith(m)), old = !st.backupAt || Date.now() - Date.parse(st.backupAt) > 7 * 864e5;
  const odd = ds.filter(s => P.duty[s].some(x => SEATS.some(r => x[r] && P.monthEx(m).includes(x[r]))));
  let h = v.length ? `<div class="pend"><b>비어 있는 근무 ${v.length}건</b><br>${v.map(x => fmt(x.slice(0, 10))).join(', ')}<br>날짜를 눌러 대신 설 사람을 넣으세요.</div>` : '';
  if (odd.length) h += `<div class="pend no-print"><b>빠진 사람이 들어 있는 날</b><br>${odd.map(fmt).join(', ')}<br>앞 달에서 이어진 휴일 묶음입니다. 날짜를 눌러 바꿔 주세요.</div>`;
  h += `<div class="month"><button class="no-print" data-a="go" data-v="${st.months[i - 1]?.m ?? ''}" aria-label="이전 달" ${i ? '' : 'disabled'}>‹</button><h1>${mname(m)} <span class="tag">${ok ? '확정' : '작성 중'}</span></h1><button class="no-print" data-a="go" data-v="${st.months[i + 1]?.m ?? ''}" aria-label="다음 달" ${isLast ? 'disabled' : ''}>›</button></div>`;
  h += '<div class="dow">' + [...'월화수목금토일'].map(x => `<span>${x}</span>`).join('') + '</div>';
  for (let w = monday(ds[0]); w <= ds.at(-1); w = add(w, 7)) {
    const k = weekOf(w, ds);
    h += `<div class="wl ${k.cls}">${[k.txt, ...k.crews].map(esc).join('<br>')}</div><div class="wk">`;
    for (let j = 0; j < 7; j++) {
      const s = add(w, j); if (!ds.includes(s)) { h += '<span></span>'; continue; }
      h += `<button class="day ${P.isOff(s) ? 'hol' : ''} ${s === today() ? 'today' : ''}" data-a="day" data-v="${s}"><span class="d">${toDate(s).getDate()}</span>`
        + P.duty[s].map((x, n) => SEATS.map((r, z) => `<span class="p s${n} ${P.emWeek(s) ? 'em' : ''} ${n && !z ? 'mid' : ''} ${x[r] ? '' : 'vac'} ${x[r] && x[r] !== P.orig[s][n][r] ? 'chg' : ''}">${x[r] ? esc(P.name(x[r])) : '빈자리'}</span>`).join('')).join('') + '</button>';
    }
    h += '</div>';
  }
  h += '<p class="sm">밑줄은 순번대로 짠 사람에서 바뀐 근무입니다.</p><div class="no-print">';
  h += ok ? '<button class="btn" data-a="image">이미지로 내보내기</button>' + (isLast ? `<button class="btn sec" data-a="tab" data-v="write">${mo(P.next)} 근무표 작성하기</button><button class="btn sec" data-a="unlock">확정 풀기</button>` : '')
    : '<button class="btn" data-a="lockAsk">이대로 확정하기</button><button class="btn sec" data-a="image">이미지로 내보내기</button>';
  h += '<div class="two"><button class="btn sec" data-a="print">인쇄</button><button class="btn sec" data-a="csv">엑셀 파일</button></div>';
  if (old) h += `<p class="sm">${st.backupAt ? '백업한 지 7일이 넘었습니다.' : '아직 백업하지 않았습니다.'} 이 기기를 잃어버리면 자료도 사라집니다.</p><button class="btn sec" data-a="backup">백업 파일 만들기</button>`;
  return h + '</div>';
}
function openSheet(h) { $('sheet').innerHTML = h + '<button class="btn sec" data-a="close">닫기</button>'; $('shade').hidden = false; $('sheet').scrollTop = 0; }
function closeSheet() { $('shade').hidden = true; $('sheet').innerHTML = ''; }

function day(s) {
  const c = P.crew(s);
  let h = `<h2>${fmt(s)}</h2><span class="tag">${QUEUES[P.qkey(s)]} 순번</span> ${esc(st.hol[s]?.[1] ?? '')}`;
  if (c) h += `<h3>긴급대기(파견)</h3><div class="row"><b>${nm(c.정)}, ${nm(c.부)}</b></div>`;
  P.duty[s].forEach((x, k) => { h += `<h3>${P.slots(s)[k]}</h3>` + SEATS.map(r => `<div class="row"><span class="g">${r}조종사 <b>${nm(x[r])}</b>${x[r] !== P.orig[s][k][r] ? `<br><span class="sm">순번대로면 ${nm(P.orig[s][k][r])}</span>` : ''}</span><button class="mini" data-a="pick" data-v="${s}|${k}|${r}">바꾸기</button></div>`).join(''); });
  openSheet(h);
}
function pick(v) {
  const [s, k, r] = v.split('|'), m = s.slice(0, 7), cur = P.duty[s][k][r], ex = P.monthEx(m);
  const c = st.people.filter(p => p.seat === r && P.free(s, p.id) && !ex.includes(p.id)).map(p => [p.id, cnt(p.id, m)]).sort((a, b) => a[1] - b[1]);
  openSheet(`<h2>${P.at(s, k)}</h2>${cur ? `<button class="btn sec" data-a="swapWho" data-v="${s}|${esc(cur)}">다른 날 근무와 맞바꾸기</button>` : ''}<h3>${nm(cur || P.vac[v])} 대신 설 사람 (이달 근무가 적은 순서)</h3>`
    + (c.map(([p, n]) => `<button class="row" data-a="set" data-v="${v}|${esc(p)}"><b class="g">${nm(p)}</b><span class="sm">이달 ${n}회</span></button>`).join('') || '<p>넣을 수 있는 사람이 없습니다.</p>'));
}
const swaps = (s, p, o) => P.offers(p, s, o).filter(x => x.b.startsWith(s.slice(0, 7)));
function swapWho(v) {
  const [s, p] = v.split('|'), l = st.people.filter(o => o.id !== p).map(o => [o.id, swaps(s, p, o.id).length]).filter(x => x[1]);
  openSheet(`<h2>누구와 맞바꿀까요?</h2><p>${nm(p)}: ${P.at(s, P.find(s, p))}</p>` + (l.map(([o, n]) => `<button class="row" data-a="swapDay" data-v="${s}|${esc(p)}|${esc(o)}"><b class="g">${nm(o)}</b><span class="sm">바꿀 수 있는 날 ${n}일</span></button>`).join('') || '<p>맞바꿀 수 있는 사람이 없습니다.</p>'));
}
function swapDay(v) {
  const [s, p, o] = v.split('|');
  openSheet(`<h2>${nm(o)}의 어느 근무와 바꿀까요?</h2><p>${nm(p)}: ${P.at(s, P.find(s, p))} (${KIND[P.kind(s)]})</p>` + swaps(s, p, o).map(x => `<button class="row" data-a="swapGo" data-v="${v}|${x.b}"><b class="g">${P.at(x.b, x.j)}</b><span class="sm">${KIND[P.kind(x.b)]}</span></button>`).join(''));
}

// ---- 작성: 인원 변동과 순번 ----
// 초안(st.draft)은 고칠 때마다 저장되지만, 「작성하기」를 누르기 전에는 표가 바뀌지 않는다.
const target = () => last().ok ? P.next : last().m;
const active = (p, m) => (!p.join || p.join <= m) && (!p.leave || m < p.leave);
function draft() {
  const m = target();
  if (st.draft?.m === m) return st.draft;
  return { m, people: clone(st.people), off: last().ok ? [] : [...last().off], orders: null };
}
/** 순번을 직접 옮기지 않았으면 지금 표에서 이어받는다. 새로 온 사람은 맨 뒤. */
function ordersOf(d) {
  const o = clone(d.orders ?? (last().ok ? P.end : P.starts[d.m]));
  for (const p of d.people) for (const q in o) if (!o[q][p.seat].includes(p.id)) o[q][p.seat].push(p.id);
  for (const q in o) for (const r of SEATS) o[q][r] = o[q][r].filter(id => d.people.some(p => p.id === id));
  return o;
}
function edit(fn) { const d = clone(draft()); fn(d); change('', n => { n.draft = d; }); }
function write() {
  const d = draft(), here = d.people.filter(p => active(p, d.m) || p.leave === d.m), fresh = last().ok, o = ordersOf(d);
  const nIn = here.filter(p => p.join === d.m && !fresh0(p)).map(p => esc(p.name)), nOut = here.filter(p => p.leave === d.m).map(p => esc(p.name)), nOff = here.filter(p => d.off.includes(p.id) && p.leave !== d.m).map(p => esc(p.name));
  let h = `<h1>${mname(d.m)} ${fresh ? '새로 작성' : '다시 작성'}</h1><h3>1. 인원 변동</h3><p class="sm">바꾼 내용은 바로 저장되고, 맨 아래 단추를 눌러야 표에 반영됩니다.</p><p>${[['들어옴', nIn], ['나감', nOut], ['이달 제외', nOff]].filter(x => x[1].length).map(([t, l]) => `<b>${t}</b> ${l.join(', ')}`).join('<br>') || '변동 없음'}</p>`;
  for (const r of SEATS) {
    const l = here.filter(p => p.seat === r);
    h += `<h3>${r}조종사 ${l.filter(p => p.leave !== d.m && !d.off.includes(p.id)).length}명 투입</h3>` + l.map(p => {
      const out = p.leave === d.m, off = d.off.includes(p.id);
      return `<div class="row ${out ? 'gone' : ''}"><b class="g">${esc(p.name)}</b>${out ? `<button class="mini" data-a="stay" data-v="${esc(p.id)}">나감 취소</button>` : `<button class="mini ${off ? 'off' : ''}" data-a="off" data-v="${esc(p.id)}" aria-pressed="${off}">${off ? '이달 제외' : '투입'}</button><button class="mini" data-a="man" data-v="${esc(p.id)}" aria-label="${esc(p.name)} 고치기">고치기</button>`}</div>`;
    }).join('');
  }
  h += `<button class="btn sec" data-a="addMan">새 인원 추가</button><h3>2. 시작 순번</h3><p class="sm">${fresh ? '지난달 끝 순번에서 이어집니다.' : '이 달의 시작 순번입니다.'} 새 인원은 맨 뒤에 섭니다. 1번이 앞자리, 2번이 뒷자리입니다.${d.orders ? ' <b>직접 고친 순번입니다.</b>' : ''}</p>`;
  h += chips() + '<div class="chips">' + SEATS.map(r => `<button class="${U.r === r ? 'on' : ''}" data-a="r" data-v="${r}">${r}조종사</button>`).join('') + '</div>';
  const seen = o[U.q][U.r].filter(id => active(d.people.find(p => p.id === id), d.m));
  h += seen.map((id, i) => { const n = esc(d.people.find(p => p.id === id).name); return `<div class="row"><b>${i + 1}</b><span class="g">${n}${d.off.includes(id) ? ' <span class="tag">이달 제외</span>' : ''}</span><button class="mini" data-a="mv" data-v="${i},-1" aria-label="${n} 위로" ${i ? '' : 'disabled'}>▲</button><button class="mini" data-a="mv" data-v="${i},1" aria-label="${n} 아래로" ${i < seen.length - 1 ? '' : 'disabled'}>▼</button></div>`; }).join('');
  if (d.orders) h += '<button class="btn sec" data-a="resetOrd">순번 고친 것 취소</button>';
  if (!Object.keys(st.hol).some(x => x.startsWith(d.m.slice(0, 4)))) h += `<p class="err">${d.m.slice(0, 4)}년 공휴일이 들어 있지 않습니다. 「더보기 → 공휴일」에서 먼저 넣어 주세요.</p>`;
  return h + `<button class="btn" data-a="${fresh ? 'make' : 'makeAsk'}">${mname(d.m)} 근무표 ${fresh ? '작성하기' : '다시 작성하기'}</button>`;
}
const fresh0 = p => !p.join; // 처음 시작할 때 있던 사람
const chips = () => '<div class="chips">' + Object.entries(QUEUES).map(([k, v]) => `<button class="${U.q === k ? 'on' : ''}" data-a="q" data-v="${k}">${v}</button>`).join('') + '</div>';
function checkName(d, name, self) {
  if (!name || name.length > 12) throw new Error('이름은 1자에서 12자까지 적어 주세요.');
  if (d.people.some(p => p.id !== self && p.name === name && (active(p, d.m)))) throw new Error(`「${name}」은 이미 있는 이름입니다.`);
}

// ---- 상황 조치 ----
const ahead = from => P.horizon.filter(s => s >= from);
const start = () => { const t = today(); return t < P.horizon[0] ? P.horizon[0] : t; }; // 지난 날짜는 상황 조치로 바꾸지 않는다
const dayOpts = l => l.map(s => opt(s, fmt(s))).join('');
const trips = p => st.evs.filter(e => e.t === 'dep').reduce((n, e) => n + e.segs.filter(g => g.정 === p || g.부 === p).length, 0);
const crewOpts = r => st.people.filter(p => p.seat === r && P.active(p.id, last().m) && !P.outEv(p.id, start())).map(p => [p.id, trips(p.id)]).sort((a, b) => a[1] - b[1]).map(([p, n]) => opt(p, `${P.name(p)} (파견 ${n}회)`)).join('');
const evTxt = e => e.t === 'flip' ? `${fmt(e.wk)} 주 뒤바뀜: ${e.all ? '이후 격주도 계속 밀림' : '다음 주와 맞바꿈'}, ${e.mode === 'redo' ? '순번대로 다시 편성' : '사람은 그대로'}`
  : e.t === 'out' ? `${P.name(e.p)} 빠짐: ${fmt(e.from)}부터, 복귀 ${e.end ? fmt(e.end) : '미정'}` : `파견: ${fmt(e.from)}부터, 종료 ${e.end ? fmt(e.end) : '미정'}`;
const trial = evs => { const p = build({ ...st, evs }), c = compare(st, P, p); return { ...c, p, empty: Object.keys(p.vac).filter(v => { const [s, k, r] = v.split('|'); return p.isOk(s) && !p.duty[s][k][r]; }).length }; };
const sumTxt = t => `바뀌는 날 ${t.days.length}일, 확정한 근무가 바뀌는 사람 ${Object.keys(t.people).length}명, 취소되는 변경 ${t.broken.length}건`;
const shown = e => !e.end || e.end > P.horizon[0];
function sit() {
  if (!ahead(start()).length) return '<h1>우발상황 조치</h1><p>앞으로 남은 날짜의 근무표가 없습니다. 「작성」에서 다음 달을 먼저 만들어 주세요.</p>';
  let h = '<h1>우발상황 조치</h1><button class="btn" data-a="flipWk">긴급대기 주와 후속대기 주가 뒤바뀜</button><button class="btn" data-a="outForm">인원이 갑자기 빠짐</button><button class="btn" data-a="depForm">긴급대기 파견 전개</button><p class="sm">확정하기 전에 바뀌는 근무를 먼저 보여 줍니다. 오늘보다 앞선 날짜는 바뀌지 않습니다.</p>';
  if (st.evs.length) h += '<h3>적용한 상황</h3>' + st.evs.map((e, i) => shown(e) ? `<div class="pend"><b>${esc(evTxt(e))}</b>${e.t === 'dep' ? e.segs.map(g => `<br>${fmt(g.from)}부터 ${nm(g.정)}, ${nm(g.부)}`).join('') + `<button class="btn" data-a="segForm" data-v="${i}">교대 추가</button>` : ''}${e.t === 'flip' ? '' : `<button class="btn sec" data-a="endForm" data-v="${i}">${e.t === 'dep' ? '파견 종료일' : '복귀일'} 정하기</button>`}<button class="btn sec" data-a="evUndo" data-v="${i}">이 조치 취소</button></div>` : '').reverse().join('');
  return h;
}
function preview(evs, title) {
  const t = trial(evs), line = (p, s) => p.lines(s).map(x => `${x[0]} ${nm(x[1])}, ${nm(x[2])}`).join('<br>');
  const tell = Object.entries(t.people).map(([p, l]) => `${P.name(p)}\n${l.map(x => '  ' + x).join('\n')}`).join('\n');
  U.next = { evs, title, sum: sumTxt(t), tell };
  openSheet(`<h2>미리보기</h2><p><b>${esc(title)}</b></p><p>${sumTxt(t)}${t.empty ? `, 채워야 할 빈자리 ${t.empty}개` : ''}</p>` + (t.broken.length ? '<h3>취소되는 변경</h3>' + t.broken.map(o => `<div class="row sm">${esc(o.txt)}</div>`).join('') : '')
    + '<button class="btn" data-a="commit">이대로 반영하기</button>' + (tell ? '<button class="btn sec" data-a="tell">바뀌는 사람에게 알릴 글 복사</button>' : '') + '<h3>날짜별 변경</h3>'
    + (t.days.map(s => `<div class="row"><div class="g"><b>${fmt(s)}</b><br><span class="sm">전<br>${line(P, s)}</span><br><span class="sm">후</span><br>${line(t.p, s)}</div></div>`).join('') || '<p>바뀌는 근무가 없습니다.</p>'));
}
const flipEv = (wk, all, mode) => ({ t: 'flip', wk, from: wk < start() ? start() : wk, all, mode });
const evAt = (i, e) => st.evs.map((x, j) => j === +i ? e : x);

// ---- 더보기 ----
const SUBS = { count: '사람별 근무 횟수', seq: '순번별로 확인', hol: '공휴일', keep: '백업과 불러오기', log: '변경 기록' };
const back = '<button class="mini" data-a="sub" data-v="">‹ 더보기</button>';
const more = () => U.sub ? back + { count, seq, hol, keep, log }[U.sub]() : '<h1>더보기</h1>' + Object.entries(SUBS).map(([k, v]) => `<button class="row" data-a="sub" data-v="${k}"><b class="g">${v}</b>›</button>`).join('');
const monthSel = () => `<label class="who">달 <select id="mm" data-c="month">${st.months.map(x => opt(x.m, mname(x.m), x.m === U.m)).join('')}</select></label>`;
function count() {
  const ds = daysOf(U.m), row = p => { const c = { wd: 0, pre: 0, hol: 0, fest: 0, em: 0, all: 0, dep: 0 }; for (const s of ds) { if (P.inCrew(s, p.id)) c.dep++; const k = P.find(s, p.id); if (k < 0) continue; c[P.kind(s)]++; c.all++; if (P.slots(s)[k] === '긴급대기') c.em++; } return c; };
  return `<h1>사람별 근무 횟수</h1>${monthSel()}` + SEATS.map(r => `<h3>${r}조종사</h3><table class="num"><thead><tr><th>이름</th><th>평일</th><th>휴일 전</th><th>휴일</th><th>명절</th><th>합계</th><th>긴급</th><th>파견일</th></tr></thead><tbody>` + st.people.filter(p => p.seat === r && P.active(p.id, U.m)).map(p => { const c = row(p); return `<tr><td>${esc(p.name)}</td><td>${c.wd}</td><td>${c.pre}</td><td>${c.hol}</td><td>${c.fest}</td><td><b>${c.all}</b></td><td>${c.em}</td><td>${c.dep}</td></tr>`; }).join('') + '</tbody></table>').join('') + '<p class="sm">바꾼 근무까지 반영한 횟수입니다. 「긴급」은 합계 안에서 긴급대기를 선 횟수입니다.</p>';
}
function seq() {
  const ds = daysOf(U.m).filter(s => P.qkey(s) === U.q), run = /hol|fest/.test(U.q);
  return `<h1>순번별로 확인</h1>${monthSel()}${chips()}<p class="sm">순번대로 짠 결과입니다. 직접 바꾼 근무는 달력에서 보입니다.</p>` + (ds.length ? '<table><thead><tr><th>날짜</th><th>앞자리</th><th>뒷자리</th></tr></thead><tbody>' + ds.map((s, i) => `<tr${i && run && P.runKey(ds[i - 1]) !== P.runKey(s) ? ' class="gap"' : ''}><td>${fmt(s)}</td>${[0, 1].map(k => P.orig[s][k] ? `<td>${nm(P.orig[s][k].정)}, ${nm(P.orig[s][k].부)}</td>` : '<td class="sm">파견 중 없음</td>').join('')}</tr>`).join('') + '</tbody></table>' : '<p>이 달에는 해당하는 날이 없습니다.</p>');
}
function hol() {
  const y = target().slice(0, 4), l = Object.keys(st.hol).filter(s => s.startsWith(y)).sort();
  return `<h1>${y}년 공휴일</h1><p class="sm">토요일과 일요일은 넣지 않아도 휴일입니다. 임시공휴일이나 부대 휴무일을 추가하세요. 「명절」은 명절 순번을 씁니다.</p>` + (l.map(s => `<div class="row"><span class="g">${fmt(s)} <b>${esc(st.hol[s][1])}</b>${st.hol[s][0] === 'fest' ? ' <span class="tag">명절</span>' : ''}</span><button class="mini" data-a="holDel" data-v="${s}">지우기</button></div>`).join('') || '<p>아직 없습니다.</p>')
    + `<h3>추가</h3><label for="h-d">날짜</label><input type="date" id="h-d"><label for="h-n">이름</label><input id="h-n" maxlength="20" autocomplete="off">${fld('종류', 'h-k', opt('hol', '휴일') + opt('fest', '명절'))}<button class="btn" data-a="holAdd">공휴일 추가</button>`;
}
const keep = () => `<h1>백업과 불러오기</h1><p>자료는 이 기기에만 있습니다. 휴대폰을 바꾸거나 잃어버릴 때를 위해 달마다 백업 파일을 남겨 두세요. <b>백업 파일에는 이름과 근무가 모두 들어 있으니</b> 아무에게나 보내지 마세요.</p><p class="sm">마지막 백업: ${st.backupAt ? new Date(st.backupAt).toLocaleString('ko-KR') : '없음'}</p><button class="btn" data-a="backup">백업 파일 만들기</button><button class="btn sec" data-a="restore">백업 파일 불러오기</button><button class="btn red" data-a="wipeAsk">모두 지우고 처음부터</button>`;
const log = () => '<h1>변경 기록</h1>' + (st.log.map(l => `<div class="row"><div class="g"><span class="sm">${new Date(l.t).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span><br>${esc(l.txt)}</div></div>`).join('') || '<p>아직 없습니다.</p>');

// ---- 내보내기 ----
function picture(m) {
  const W = 1080, pad = 24, cw = (W - pad * 2) / 7, ds = daysOf(m), F = 'system-ui,"Apple SD Gothic Neo","Malgun Gothic",sans-serif', weeks = [];
  for (let w = monday(ds[0]); w <= ds.at(-1); w = add(w, 7)) weeks.push([w, weekOf(w, ds)]);
  const wh = k => 40 + k.crews.length * 32, rh = 178, c = document.createElement('canvas'), g = c.getContext('2d');
  c.width = W; c.height = 150 + weeks.reduce((n, [, k]) => n + wh(k) + rh + 10, 0) + 20;
  const text = (t, x, y, size, color, bold, max, align = 'left') => { g.font = `${bold ? 700 : 400} ${size}px ${F}`; g.fillStyle = color; g.textAlign = align; g.fillText(t, x, y, max); };
  const box = (x, y, w, h, fill, line) => { if (fill) { g.fillStyle = fill; g.fillRect(x, y, w, h); } if (line) { g.strokeStyle = line; g.strokeRect(x + .5, y + .5, w, h); } };
  box(0, 0, W, c.height, '#fff');
  text(`${mname(m)} 대기 근무표${st.months.find(x => x.m === m).ok ? '' : ' (작성 중)'}`, pad, 62, 42, '#17212b', true);
  [...'월화수목금토일'].forEach((x, i) => text(x, pad + cw * (i + .5), 122, 26, i > 4 ? '#c22f2f' : '#5b6875', true, cw, 'center'));
  let y = 138;
  for (const [w, k] of weeks) {
    const em = k.cls === 'em'; box(pad, y, W - pad * 2, wh(k), em ? '#fbe9e3' : '#e4f0f7');
    [k.txt, ...k.crews].forEach((t, i) => text(t, pad + 10, y + 29 + i * 32, 24, em ? '#b3401f' : '#1f6288', true, W - pad * 2 - 20)); y += wh(k);
    for (let i = 0; i < 7; i++) {
      const s = add(w, i), x = pad + cw * i; if (!ds.includes(s)) continue;
      box(x, y, cw, rh, null, '#c5ced6'); text(String(toDate(s).getDate()), x + cw / 2, y + 30, 26, P.isOff(s) ? '#c22f2f' : '#17212b', true, cw, 'center');
      P.duty[s].forEach((d, n) => SEATS.forEach((r, z) => { const yy = y + 62 + n * 64 + z * 30; if (!d[r]) box(x + 6, yy - 24, cw - 12, 29, '#c22f2f'); text(d[r] ? P.name(d[r]) : '빈자리', x + cw / 2, yy, 25, !d[r] ? '#fff' : !n && P.emWeek(s) ? '#b3401f' : '#1f6288', !d[r], cw - 10, 'center'); }));
      if (P.duty[s][1]) { g.strokeStyle = '#dde3e8'; g.beginPath(); g.moveTo(x + 8, y + 100.5); g.lineTo(x + cw - 8, y + 100.5); g.stroke(); }
    }
    y += rh + 10;
  }
  return new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('이미지를 만들지 못했습니다.')), 'image/png'));
}
/** 휴대폰에서는 공유 화면을, 아니면 내려받기를 쓴다. 취소하면 false. */
async function deliver(file) {
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 6e4); return true;
}
const cell = s => `"${(/^[=+\-@\t]/.test(s) ? "'" : '') + String(s).replaceAll('"', '""')}"`;
const csvOf = m => '\ufeff' + [['날짜', '요일', '구분', '근무', '정조종사', '부조종사'], ...daysOf(m).flatMap(s => P.lines(s).map(([l, a, b]) => [s, '일월화수목금토'[toDate(s).getDay()], st.hol[s]?.[1] ?? KIND[P.kind(s)], l, a ? P.name(a) : '빈자리', b ? P.name(b) : '빈자리']))].map(r => r.map(cell).join(',')).join('\r\n');

// ---- 그리기와 단추 ----
function draw() {
  if (!st) { $('app').innerHTML = setup(); return; }
  const tabs = [['cal', '달력'], ['write', '작성'], ['sit', '상황'], ['more', '더보기']];
  $('app').innerHTML = `<header><b>대기 근무표 작성</b><button data-a="undo" ${hist.length ? '' : 'disabled'}>되돌리기</button></header><main>${err()}${{ cal, write, sit, more }[U.tab]()}</main><nav>${tabs.map(([k, v]) => `<button class="${U.tab === k ? 'on' : ''}" data-a="tab" data-v="${k}">${v}</button>`).join('')}</nav>`;
}
const fresh = (n, m) => { n.ops = n.ops.filter(o => !o.legs.some(l => l[0].startsWith(m))); };
const act = {
  close: closeSheet, tab(v) { U.tab = v; U.sub = ''; scrollTo(0, 0); }, sub(v) { U.sub = v; scrollTo(0, 0); }, go(v) { U.m = v; }, q(v) { U.q = v; }, r(v) { U.r = v; },
  undo() { const x = hist.pop(); if (!x) return; const backupAt = st.backupAt; [st, P] = [x, build(x)]; st.backupAt = backupAt; save(); if (!st.months.some(z => z.m === U.m)) U.m = last().m; },
  begin() {
    const s = U.setup, names = Object.fromEntries(SEATS.map(r => [r, s[r].split('\n').map(x => x.trim()).filter(Boolean)])), all = [...names.정, ...names.부], mon = firstMonday(s.m);
    for (const r of SEATS) if (names[r].length < 2) throw new Error(`${r}조종사를 두 명 이상 적어 주세요.`);
    const twice = all.find((x, i) => all.indexOf(x) !== i); if (twice) throw new Error(`「${twice}」이 두 번 있습니다. 구분되게 적어 주세요.`);
    const long = all.find(x => x.length > 12); if (long) throw new Error(`「${long}」이 너무 깁니다. 12자까지 적어 주세요.`);
    const x = newPlan({ start: s.m, em: s.w === 'em' ? mon : add(mon, 7), names }); x.log.push({ t: new Date().toISOString(), txt: `${mname(s.m)} 근무표를 처음 작성함` });
    const p = build(x), was = st; st = x; try { save(); } catch (e) { st = was; throw e; }
    open(x, p); scrollTo(0, 0); navigator.storage?.persist?.();
  },
  day, pick, swapWho, swapDay,
  set(v) { const [s, k, r, p] = v.split('|'), cur = P.duty[s][k][r], from = cur || P.vac[`${s}|${k}|${r}`], txt = `${P.at(s, k)}: ${P.name(from)} → ${P.name(p)}`; closeSheet(); change(txt, n => { n.ops.push({ ...(cur ? { force: true } : { vol: true }), txt, legs: [[s, +k, r, from, p]] }); }); },
  swapGo(v) {
    const [a, p, o, b] = v.split('|'), i = P.find(a, p), j = P.find(b, o), r = st.people.find(x => x.id === p).seat, txt = `맞바꿈. ${P.at(a, i)}: ${P.name(p)} → ${P.name(o)} / ${P.at(b, j)}: ${P.name(o)} → ${P.name(p)}`;
    closeSheet(); change(txt, n => { n.ops.push({ txt, legs: [[a, i, r, p, o], [b, j, r, o, p]] }); });
  },
  lockAsk() { const v = Object.values(P.duty).length && daysOf(U.m).some(s => P.duty[s].some(x => !x.정 || !x.부)); openSheet(`<h2>${mname(U.m)}을 확정할까요?</h2><p>확정하면 다음 달을 작성할 수 있습니다. 확정한 뒤에도 날짜를 눌러 한 명씩 바꾸거나 「상황」을 쓸 수 있습니다.</p>${v ? '<p class="err">아직 빈자리가 있습니다.</p>' : ''}<button class="btn" data-a="lock">확정하기</button>`); },
  lock() { closeSheet(); change(`${mname(U.m)} 확정`, n => { n.months.at(-1).ok = true; delete n.draft; }); scrollTo(0, 0); },
  unlock() { change(`${mname(U.m)} 확정 풀기`, n => { n.months.at(-1).ok = false; delete n.draft; }); scrollTo(0, 0); },
  // 작성
  off(id) { edit(d => { d.off = d.off.includes(id) ? d.off.filter(x => x !== id) : [...d.off, id]; }); },
  man(id) { const d = draft(), p = d.people.find(x => x.id === id); openSheet(`<h2>${esc(p.name)}</h2><label for="p-n">이름</label><input id="p-n" maxlength="12" autocomplete="off" value="${esc(p.name)}"><button class="btn" data-a="rename" data-v="${esc(id)}">이름 저장</button><button class="btn red" data-a="leave" data-v="${esc(id)}">${mo(d.m)}부터 ${st.people.some(x => x.id === id) ? '나감' : '추가 취소'}</button>`); },
  rename(id) { const name = $('p-n').value.trim(); edit(d => { checkName(d, name, id); d.people.find(p => p.id === id).name = name; }); closeSheet(); },
  leave(id) { const known = st.people.some(p => p.id === id); closeSheet(); edit(d => { if (known) d.people.find(p => p.id === id).leave = d.m; else d.people = d.people.filter(p => p.id !== id); d.off = d.off.filter(x => x !== id); }); },
  stay(id) { edit(d => { d.people.find(p => p.id === id).leave = null; }); },
  addMan() { openSheet(`<h2>새 인원</h2><label for="p-n">이름</label><input id="p-n" maxlength="12" autocomplete="off">${fld('자격', 'p-s', SEATS.map(r => opt(r, r + '조종사')).join(''))}<p class="sm">${mname(draft().m)}부터 들어갑니다. 모든 순번의 맨 뒤에 서고, 아래 순번에서 옮길 수 있습니다.</p><button class="btn" data-a="addGo">추가하기</button>`); },
  addGo() { const name = $('p-n').value.trim(), seat = $('p-s').value; edit(d => { checkName(d, name); d.people.push({ id: seat + Date.now().toString(36), name, seat, join: d.m, leave: null }); }); closeSheet(); },
  mv(v) { const [i, n] = v.split(',').map(Number); edit(d => { d.orders = ordersOf(d); const o = d.orders[U.q][U.r], seen = o.filter(id => active(d.people.find(p => p.id === id), d.m)), a = o.indexOf(seen[i]), b = o.indexOf(seen[i + n]); [o[a], o[b]] = [o[b], o[a]]; }); },
  resetOrd() { edit(d => { d.orders = null; }); },
  makeAsk() { const m = target(), n = st.ops.filter(o => o.legs.some(l => l[0].startsWith(m))).length; openSheet(`<h2>${mname(m)}을 다시 작성할까요?</h2><p>${n ? `직접 바꾼 근무 ${n}건이 지워지고, ` : ''}저장한 인원과 순번으로 표가 새로 채워집니다.</p><button class="btn" data-a="make">다시 작성하기</button>`); },
  make() {
    const d = draft(), made = last().ok, orders = ordersOf(d); closeSheet();
    change(`${mname(d.m)} 근무표 ${made ? '작성' : '다시 작성'}`, n => {
      const add0 = o => { for (const p of d.people) for (const q in o) if (!o[q][p.seat].includes(p.id)) o[q][p.seat].push(p.id); };
      n.people = d.people; add0(n.order0); n.months.forEach(x => { if (x.start) add0(x.start); });
      if (made) n.months.push({ m: d.m, ok: false, start: null, off: [] }); else fresh(n, d.m);
      const me = n.months.at(-1); me.off = d.off; if (d.orders || d.people.some(p => p.join === d.m)) me.start = orders; delete n.draft; // 새 인원은 화면에 보인 자리 그대로 선다
    }, { keep: true });
    U.m = d.m; U.tab = 'cal'; scrollTo(0, 0);
  },
  // 상황
  flipWk() { openSheet('<h2>어느 주부터 바뀌었나요?</h2>' + [...new Set(ahead(start()).filter(s => !P.dep(s)).map(monday))].map(w => `<button class="row" data-a="flipOpt" data-v="${w}|0"><b class="g">${fmt(w)} 주</b><span class="sm">${P.emWeek(w < start() ? start() : w) ? '긴급 → 후속' : '후속 → 긴급'}</span></button>`).join('')); },
  flipOpt(v) {
    const [w, al] = v.split('|'), all = al === '1', o = (mode, t, d) => `<button class="row" data-a="flipGo" data-v="${v}|${mode}"><span class="g"><b>${t}</b><br>${d}<br><span class="sm">${sumTxt(trial([...st.evs, flipEv(w, all, mode)]))}</span></span></button>`;
    openSheet(`<h2>${fmt(w)} 주 뒤바뀜</h2><h3>1. 그 뒤의 격주 순서</h3><div class="chips"><button class="${all ? '' : 'on'}" data-a="flipOpt" data-v="${w}|0">이 주와 다음 주만 맞바꿈</button><button class="${all ? 'on' : ''}" data-a="flipOpt" data-v="${w}|1">이후 격주도 계속 밀림</button></div><h3>2. 편성 방법</h3>` + o('keep', '편성된 사람 그대로', '같은 날 같은 사람이 서고 근무 이름만 바뀝니다.') + o('redo', '순번대로 다시 편성', '바뀐 주에 맞는 순번으로 사람을 다시 넣습니다.'));
  },
  flipGo(v) { const [w, al, mode] = v.split('|'), e = flipEv(w, al === '1', mode); preview([...st.evs, e], evTxt(e)); },
  outForm() { openSheet('<h2>인원이 빠짐</h2>' + fld('빠지는 사람', 'f1', st.people.filter(p => P.active(p.id, last().m)).map(p => opt(p.id, p.name)).join('')) + fld('언제부터', 'f2', dayOpts(ahead(start()))) + fld('복귀하는 날', 'f3', opt('', '미정') + dayOpts(ahead(add(start(), 1)))) + '<p class="sm">확정한 달은 빈자리로 두고 대신 설 사람을 넣게 합니다. 작성 중인 달은 이 사람을 빼고 다시 짭니다.</p><button class="btn" data-a="outGo">미리보기</button>'); },
  outGo() { const e = { t: 'out', p: $('f1').value, from: $('f2').value, end: $('f3').value || null, pub: st.months.filter(x => x.ok).map(x => x.m) }; if (e.end && e.end <= e.from) throw new Error('복귀하는 날이 빠지는 날보다 뒤여야 합니다.'); preview([...st.evs, e], evTxt(e)); },
  depForm() {
    if (st.evs.some(e => e.t === 'dep' && !e.end)) return openSheet('<h2>이미 파견 중입니다</h2><p>「적용한 상황」에서 교대를 추가하거나 종료일을 정하세요.</p>');
    openSheet('<h2>긴급대기 파견</h2>' + fld('시작하는 날', 'f1', dayOpts(ahead(start()).filter(s => !P.dep(s)))) + SEATS.map((r, i) => fld(r + '조종사', 'f' + (i + 2), crewOpts(r))).join('') + '<p class="sm">종료일과 다음 편성은 몰라도 됩니다. 정해지는 날에 추가하세요. 남은 인원은 후속대기만 순번대로 섭니다.</p><button class="btn" data-a="depGo">미리보기</button>');
  },
  depGo() { const from = $('f1').value, e = { t: 'dep', from, end: null, segs: [{ from, 정: $('f2').value, 부: $('f3').value }] }; preview([...st.evs, e], `${evTxt(e)}, ${P.name(e.segs[0].정)}, ${P.name(e.segs[0].부)}`); },
  segForm(i) { openSheet('<h2>파견 교대 추가</h2>' + fld('교대하는 날', 'f1', dayOpts(ahead(start()).filter(s => P.inEv(st.evs[i], s)))) + SEATS.map((r, k) => fld(r + '조종사', 'f' + (k + 2), crewOpts(r))).join('') + `<p class="sm">파견 횟수가 적은 순서입니다. 같은 날 교대가 이미 있으면 새 편성으로 바뀝니다.</p><button class="btn" data-a="segGo" data-v="${i}">미리보기</button>`); },
  segGo(i) { const g = { from: $('f1').value, 정: $('f2').value, 부: $('f3').value }; if (!g.from) throw new Error('교대할 날짜가 없습니다.'); const e = clone(st.evs[i]); e.segs = [...e.segs.filter(x => x.from !== g.from), g].sort((a, b) => a.from < b.from ? -1 : 1); preview(evAt(i, e), `파견 교대: ${fmt(g.from)}부터 ${P.name(g.정)}, ${P.name(g.부)}`); },
  endForm(i) { const e = st.evs[i]; openSheet(`<h2>${e.t === 'dep' ? '파견이 끝나고 원래대로 돌아오는 날' : nm(e.p) + ' 복귀하는 날'}</h2>` + fld('날짜', 'f1', opt('', '미정') + dayOpts(ahead(add(e.from < start() ? start() : e.from, 1)))) + `<button class="btn" data-a="endGo" data-v="${i}">미리보기</button>`); },
  endGo(i) { const e = { ...clone(st.evs[i]), end: $('f1').value || null }; preview(evAt(i, e), evTxt(e)); },
  evUndo(i) { preview(st.evs.filter((_, j) => j !== +i), `조치 취소: ${evTxt(st.evs[i])}`); },
  commit() { const { evs, title, sum } = U.next; closeSheet(); change(`${title} (${sum})`, n => { n.evs = evs; }); },
  async tell() { try { await navigator.clipboard.writeText(`[근무 변경] ${U.next.title}\n${U.next.tell}`); U.said = ['tell', '복사했습니다']; } catch { U.said = ['tell', '복사하지 못했습니다']; } },
  // 더보기
  holDel(s) { change(`공휴일 지움: ${fmt(s)}`, n => { delete n.hol[s]; }, { keep: true }); },
  holAdd() { const d = $('h-d').value, name = $('h-n').value.trim(), k = $('h-k').value; if (!/^\d{4}-\d\d-\d\d$/.test(d) || !name) throw new Error('날짜와 이름을 모두 적어 주세요.'); change(`공휴일 추가: ${fmt(d)} ${name}`, n => { n.hol[d] = [k, name]; }, { keep: true }); },
  async image() { const b = await picture(U.m); U.file = new File([b], `근무표-${U.m}.png`, { type: 'image/png' }); const r = new FileReader(); const src = await new Promise(ok => { r.onload = () => ok(r.result); r.readAsDataURL(b); }); openSheet(`<h2>${mname(U.m)} 이미지</h2><img src="${src}" alt="${mname(U.m)} 근무표"><button class="btn" data-a="send">보내기 또는 저장</button>`); },
  send: () => deliver(U.file),
  print() { window.print(); },
  csv: () => deliver(new File([csvOf(U.m)], `근무표-${U.m}.csv`, { type: 'text/csv' })),
  async backup() { if (await deliver(new File([JSON.stringify(st)], `근무표-백업-${today()}.json`, { type: 'application/json' }))) { st.backupAt = new Date().toISOString(); save(); } },
  restore() { $('file').value = ''; $('file').click(); },
  restoreYes() { const [x, p] = U.next, was = st; closeSheet(); st = x; try { save(); } catch (e) { st = was; throw e; } if (was) hist.push(was); open(x, p); },
  wipeAsk() { openSheet('<h2>모두 지울까요?</h2><p>이 기기에 있는 인원, 근무표, 기록이 모두 사라집니다. 백업 파일이 없으면 되살릴 수 없습니다.</p><button class="btn sec" data-a="backup">먼저 백업하기</button><button class="btn red" data-a="wipe">모두 지우기</button>'); },
  wipe() { closeSheet(); localStorage.removeItem(KEY); st = P = null; hist.length = 0; U.setup = {}; },
};
async function run(fn) {
  U.err = '';
  try { await fn(); } catch (e) { U.err = e.message; closeSheet(); scrollTo(0, 0); }
  draw();
  if (U.said) { document.querySelectorAll(`[data-a=${U.said[0]}]`).forEach(b => { b.textContent = U.said[1]; }); U.said = null; }
}
document.addEventListener('click', e => { if (e.target.id === 'shade') return closeSheet(); const b = e.target.closest('[data-a]'); if (b) run(() => act[b.dataset.a](b.dataset.v)); });
document.addEventListener('change', e => {
  const c = e.target.dataset.c;
  if (c === 'setup') { U.setup[e.target.id.slice(2)] = e.target.value; if (e.target.tagName === 'SELECT') draw(); }
  if (c === 'month') { U.m = e.target.value; draw(); }
  if (e.target.id === 'file' && e.target.files[0]) run(async () => {
    try { U.next = read(await e.target.files[0].text()); } catch { throw new Error('이 도구의 백업 파일이 아니거나 파일이 깨졌습니다. 지금 자료는 그대로입니다.'); }
    const x = U.next[0]; openSheet(`<h2>이 백업을 불러올까요?</h2><p>${x.months.map(z => mname(z.m)).slice(-3).join(', ')} 근무표, ${x.people.length}명</p>${st ? '<p><b>지금 이 기기에 있는 자료는 백업 파일 내용으로 바뀝니다.</b></p>' : ''}<button class="btn" data-a="restoreYes">불러오기</button>`);
  });
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeSheet(); });
// 다른 탭에서 고치면 여기도 따라간다. 서로 덮어쓰지 않게 한다.
addEventListener('storage', e => { if (e.key === KEY) { hist.length = 0; boot(); } });
function boot() {
  closeSheet();
  run(() => {
    const raw = localStorage.getItem(KEY); if (!raw) { st = P = null; return; }
    let x; try { x = read(raw); } catch { U.broken = raw; throw new Error('저장된 자료를 읽지 못했습니다. 백업 파일이 있으면 불러와 주세요. 「시작하기」를 누르면 읽지 못한 자료는 지워집니다.'); }
    const { tab, sub, m } = U; open(...x); if (st.months.some(z => z.m === m)) Object.assign(U, { tab, sub, m });
  });
}
boot();
