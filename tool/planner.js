// 관리자 혼자 쓰는 도구의 계산 부분. 화면과 저장은 모른다.
// 확정된 시안(mockup/calendar.html)과 같은 결과를 내야 한다 (test/planner.test.js가 대조한다).
// 표는 저장하지 않고 언제나 자료(st)에서 다시 계산한다: 시작 순번 → 우발상황(evs) → 직접 바꾼 근무(ops).
import { QUEUES, SEATS, add, addMonth, daysOf, monday, toDate } from '../src/rules.js';

// 2027년: 우주항공청 월력요항(2026-06-29 발표)과 대조. 명절은 순번이 따로라 fest로 둔다.
export const HOLIDAYS = {
  '2027-01-01': ['hol', '신정'], '2027-02-06': ['fest', '설 연휴'], '2027-02-07': ['fest', '설날'], '2027-02-08': ['fest', '설 연휴'],
  '2027-02-09': ['hol', '대체공휴일'], '2027-03-01': ['hol', '삼일절'], '2027-05-01': ['hol', '노동절'], '2027-05-03': ['hol', '대체공휴일'],
  '2027-05-05': ['hol', '어린이날'], '2027-05-13': ['hol', '부처님 오신 날'], '2027-06-06': ['hol', '현충일'], '2027-07-17': ['hol', '제헌절'],
  '2027-07-19': ['hol', '대체공휴일'], '2027-08-15': ['hol', '광복절'], '2027-08-16': ['hol', '대체공휴일'], '2027-09-14': ['fest', '추석 연휴'],
  '2027-09-15': ['fest', '추석'], '2027-09-16': ['fest', '추석 연휴'], '2027-10-03': ['hol', '개천절'], '2027-10-04': ['hol', '대체공휴일'],
  '2027-10-09': ['hol', '한글날'], '2027-10-11': ['hol', '대체공휴일'], '2027-12-25': ['hol', '성탄절'], '2027-12-27': ['hol', '대체공휴일'],
};
const clone = x => JSON.parse(JSON.stringify(x));
export const fmt = s => { const d = toDate(s); return `${d.getMonth() + 1}월 ${d.getDate()}일(${'일월화수목금토'[d.getDay()]})`; };

/** 처음 자료. 순번마다 시작하는 사람을 엇갈리게 둔다. em: 긴급대기 주인 어느 월요일 */
export function newPlan({ start, em, names }) {
  const people = SEATS.flatMap(seat => names[seat].map((name, i) => ({ id: seat + (i + 1), name, seat, join: null, leave: null })));
  const order0 = Object.fromEntries(Object.keys(QUEUES).map((q, k) => [q, Object.fromEntries(SEATS.map(r => {
    const ids = people.filter(p => p.seat === r).map(p => p.id), s = (k * 2 + (r === '부' ? 3 : 0)) % ids.length;
    return [r, [...ids.slice(s), ...ids.slice(0, s)]];
  }))]));
  return { v: 1, people, em, order0, months: [{ m: start, ok: false, start: null, off: [] }], hol: clone(HOLIDAYS), evs: [], ops: [], log: [], backupAt: null };
}

/**
 * 자료로 표를 계산한다. 사람이 모자라면 이유를 말하고 멈춘다.
 * evs: {t:'flip',wk,from,all,mode} | {t:'out',p,from,end,pub:[확정한 달]} | {t:'dep',from,end,segs:[{from,정,부}]}
 * ops: {legs:[[날짜,자리,자격,원래,새로]], force?, vol?, txt}
 */
export function build(st) {
  const person = Object.fromEntries(st.people.map(p => [p.id, p])), seatOf = id => person[id].seat;
  const month = Object.fromEntries(st.months.map(x => [x.m, x])), isOk = s => !!month[s.slice(0, 7)]?.ok;
  const horizon = st.months.flatMap(x => daysOf(x.m));

  const isOff = s => !!st.hol[s] || [0, 6].includes(toDate(s).getDay());
  const kind = s => st.hol[s] ? st.hol[s][0] : isOff(s) ? 'hol' : isOff(add(s, 1)) ? 'pre' : 'wd';
  const inEv = (e, s) => s >= e.from && (!e.end || s < e.end); // end는 정상으로 돌아오는 첫날, 없으면 미정
  const dep = s => st.evs.find(e => e.t === 'dep' && inEv(e, s));
  const crew = s => { const e = dep(s); return e ? e.segs.filter(g => g.from <= s).sort((a, b) => a.from < b.from ? -1 : 1).at(-1) : null; };
  const outEv = (p, s) => st.evs.find(e => e.t === 'out' && e.p === p && inEv(e, s));
  const baseEm = s => Math.round((toDate(monday(s)) - toDate(st.em)) / 6048e5) % 2 === 0;
  const flips = (s, redo) => st.evs.filter(e => e.t === 'flip' && s >= e.from && (!redo || e.mode === 'redo') && (e.all ? monday(s) >= e.wk : [e.wk, add(e.wk, 7)].includes(monday(s)))).length;
  const emWeek = s => !dep(s) && baseEm(s) !== (flips(s) % 2 === 1);    // 근무 이름을 정한다
  const qEm = s => !dep(s) && baseEm(s) !== (flips(s, true) % 2 === 1); // 어느 순번을 쓸지 정한다
  // 파견 중에는 2명이 파견 긴급대기라서 부대에는 후속대기 한 자리(정·부)만 남는다.
  const slots = s => dep(s) ? ['후속대기'] : emWeek(s) ? ['긴급대기', '후속대기'] : ['후속대기1', '후속대기2'];
  const at = (s, k) => `${fmt(s)} ${slots(s)[k] ?? '(파견으로 없어진 자리)'}`;
  const qkey = s => kind(s) === 'fest' ? 'fest' : (qEm(s) ? 'em-' : 'fo-') + kind(s);

  const active = (id, m) => (!person[id].join || person[id].join <= m) && (!person[id].leave || m < person[id].leave);
  const monthEx = m => st.people.filter(p => !active(p.id, m) || month[m]?.off.includes(p.id)).map(p => p.id);
  // 이탈자는 확정 전인 달에서만 뺀다. 확정한 달은 빈자리로 두고 사람을 찾는다.
  const evEx = s => { const c = crew(s); return [...(c ? [c.정, c.부] : []), ...st.evs.filter(e => e.t === 'out' && inEv(e, s) && !e.pub.includes(s.slice(0, 7))).map(e => e.p)]; };
  const runKey = s => qkey(s) + '|' + (kind(s) === 'fest' ? '' : monday(s)) + '|' + evEx(s).join() + (dep(s) ? '|파견' : '');

  // ---- 배정: 규칙 설명은 src/rules.js. 휴일 묶음이 달을 넘어가면 앞 달이 끝까지 채운다. ----
  const orig = {}, duty = {}, vac = {}, starts = {};
  let q = clone(st.order0);
  for (const { m, start } of st.months) {
    if (start) q = clone(start);
    starts[m] = clone(q);
    for (const s of daysOf(m)) {
      if (orig[s]) continue;
      const d1 = !!dep(s), off = !d1 && isOff(s), run = [s];
      if (off) while (runKey(add(run.at(-1), 1)) === runKey(s)) run.push(add(run.at(-1), 1));
      const x = [...monthEx(m), ...evEx(s)];
      run.forEach(d => { orig[d] = d1 ? [{}] : [{}, {}]; });
      for (const r of SEATS) {
        const o = q[qkey(s)][r], on = o.filter(p => !x.includes(p)), rot = n => o.push(...o.splice(0, n));
        if (on.length < (d1 ? 1 : 2)) throw new Error(`${fmt(s)}에 설 ${r}조종사가 모자랍니다.`);
        if (d1) { orig[s][0][r] = on[0]; rot(o.indexOf(on[0]) + 1); }
        else if (off) {
          const g = on.slice(0, Math.max(2, run.length));
          run.forEach((d, i) => { orig[d][0][r] = g[i % g.length]; orig[d][1][r] = g[(i + 1) % g.length]; });
          rot(o.indexOf(g.at(-1)) + (run.length > 1 ? 1 : 0));
        } else { orig[s][0][r] = on[0]; orig[s][1][r] = on[1]; rot(o.indexOf(on[1])); }
      }
    }
  }
  for (const s of horizon) duty[s] = clone(orig[s]);

  const inCrew = (s, p) => crew(s)?.[seatOf(p)] === p;
  const find = (s, p) => duty[s].findIndex(x => x[seatOf(p)] === p);
  const free = (s, p) => find(s, p) < 0 && !inCrew(s, p) && !outEv(p, s) && active(p, s.slice(0, 7));
  // 변경 하나를 통째로 적용한다. 편성이 바뀌어 성립하지 않으면 아무것도 바꾸지 않는다.
  const broken = [];
  for (const op of st.ops) {
    const good = op.legs.every(([s, k, r, from, to]) => duty[s]?.[k] && (op.force || duty[s][k][r] === from) && !inCrew(s, to) && (!op.vol || outEv(from, s)));
    if (!good) { broken.push(op); continue; }
    const was = op.legs.map(([s, k, r]) => duty[s][k][r]);
    op.legs.forEach(([s, k, r, , to]) => { duty[s][k][r] = to; });
    if (op.legs.some(([s, , r]) => duty[s][1] && duty[s][0][r] === duty[s][1][r])) { op.legs.forEach(([s, k, r], i) => { duty[s][k][r] = was[i]; }); broken.push(op); }
  }
  for (const s of horizon) duty[s].forEach((x, k) => SEATS.forEach(r => { if (outEv(x[r], s)) { vac[`${s}|${k}|${r}`] = x[r]; x[r] = ''; } }));

  const canSwap = (p, a, i, o, b, j) => i >= 0 && j >= 0 && p !== o && seatOf(p) === seatOf(o) && (a === b || (free(a, o) && free(b, p)));
  const offers = (p, a, o) => horizon.map(b => ({ b, j: find(b, o) })).filter(({ b, j }) => canSwap(p, a, find(a, p), o, b, j));
  const lines = s => { const c = crew(s); return [...(c ? [['긴급대기(파견)', c.정, c.부]] : []), ...duty[s].map((x, k) => [slots(s)[k], x.정, x.부])]; };
  return { horizon, orig, duty, vac, starts, end: q, broken, isOk, isOff, kind, dep, crew, outEv, inEv, flips, emWeek, slots, at, qkey, runKey, active, monthEx, inCrew, find, free, offers, lines,
    next: addMonth(st.months.at(-1).m, 1), name: id => person[id]?.name ?? '' };
}

/** 두 표의 차이. people은 확정한 달에서 근무가 바뀌는 사람(알려야 할 사람)만 담는다. */
export function compare(st, a, b) {
  const days = b.horizon.filter(s => a.duty[s] && JSON.stringify(a.lines(s)) !== JSON.stringify(b.lines(s))), people = {};
  const role = (l, p) => l.find(x => x[1] === p || x[2] === p)?.[0] ?? '없음';
  for (const s of days) if (a.isOk(s)) for (const { id } of st.people) {
    const x = role(a.lines(s), id), y = role(b.lines(s), id);
    if (x !== y) (people[id] ??= []).push(`${fmt(s)}: ${x} → ${y}`);
  }
  return { days, people, broken: b.broken.filter(o => !a.broken.some(x => JSON.stringify(x) === JSON.stringify(o))) };
}
