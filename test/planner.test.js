import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { build, compare, newPlan } from '../tool/planner.js';
import { SEATS, addMonth, daysOf } from '../src/rules.js';
import { pilots } from '../dev/sample.js';

// 확정된 시안에 같은 상황을 넣고 결과를 꺼낸다.
const html = readFileSync(new URL('../mockup/calendar.html', import.meta.url), 'utf8').match(/<script>([\s\S]*)<\/script>/)[1];
function mockup(evs, ops) {
  const el = {}, ctx = { document: { getElementById: () => el, addEventListener() {} }, scrollTo() {} };
  return JSON.parse(vm.runInNewContext(`${html};S.evs=${JSON.stringify(evs)};S.ops=${JSON.stringify(ops)};rebuild();JSON.stringify({orig:Object.fromEntries(horizon().map(s=>[s,orig[s]])),duty,vac,labels:Object.fromEntries(horizon().map(s=>[s,slots(s)]))})`, ctx));
}
function plan(evs = [], ops = [], months = 2) {
  const st = newPlan({ start: '2027-01', em: '2027-01-04', names: pilots });
  // 시안은 이름을 그대로 id로 쓴다
  const id = x => JSON.parse(JSON.stringify(x).replace(/"(정|부)(\d)"/g, '"$1-0$2"'));
  Object.assign(st, { people: id(st.people), order0: id(st.order0), evs, ops });
  while (st.months.length < months) st.months.push({ m: addMonth(st.months.at(-1).m, 1), ok: false, start: null, off: [] });
  return st;
}
const flip = (wk, from, all, mode) => ({ t: 'flip', wk, from, all, mode });
const out = (p, from, end) => ({ t: 'out', p, from, end, pub: ['2027-01'] });
const dep = (from, end, ...segs) => ({ t: 'dep', from, end, segs: segs.map(([f, a, b]) => ({ from: f, 정: a, 부: b })) });
const D1 = dep('2027-01-13', '2027-02-05', ['2027-01-13', '정-02', '부-03'], ['2027-01-25', '정-07', '부-01']);
const cases = {
  '상황 없음': [], '이 주와 다음 주만 맞바꿈, 사람 그대로': [flip('2027-01-11', '2027-01-11', false, 'keep')],
  '계속 밀림, 다시 편성': [flip('2027-01-04', '2027-01-06', true, 'redo')], '인원 이탈': [out('정-04', '2027-01-20', '2027-02-10')],
  '이탈, 복귀 미정': [out('부-06', '2027-01-09', null)], '파견과 교대': [D1], '설 연휴를 지나는 파견': [dep('2027-01-29', null, ['2027-01-29', '정-05', '부-05'])],
  '파견 + 이탈 + 뒤바뀜': [D1, out('부-06', '2027-01-15', '2027-02-08'), flip('2027-02-08', '2027-02-08', true, 'redo')],
};
for (const [name, evs] of Object.entries(cases)) test('시안과 같은 결과: ' + name, () => {
  const o = mockup(evs, []).orig, p = pilots;
  const other = (s, r) => p[r].find(x => !o[s].some(y => y[r] === x));
  const ops = [{ force: true, legs: [['2027-01-08', 0, '정', o['2027-01-08'][0].정, other('2027-01-08', '정')]] },
    { legs: [['2027-01-14', 0, '부', o['2027-01-14'][0].부, other('2027-01-14', '부')]] },
    ...evs.filter(e => e.t === 'out').map(e => ({ vol: true, legs: [['2027-01-22', 0, e.p[0], e.p, other('2027-01-22', e.p[0])]] }))];
  const want = mockup(evs.map(e => e.pub ? { ...e, pub: [true, false] } : e), ops), got = build(plan(evs, ops));
  for (const s of got.horizon) { assert.deepEqual(got.orig[s], want.orig[s], s); assert.deepEqual(got.duty[s], want.duty[s], s); assert.deepEqual(got.slots(s), want.labels[s], s); }
  assert.deepEqual(got.vac, want.vac);
});

test('열두 달을 이어 만들어도 모든 날이 서로 다른 4명이고, 달을 더해도 앞 달은 그대로다', () => {
  const st = plan([], [], 12), all = build(st);
  assert.equal(all.horizon.length, 365);
  for (const s of all.horizon) assert.equal(new Set(all.duty[s].flatMap(x => [x.정, x.부])).size, 4, s);
  for (let n = 1; n < 12; n++) { const p = build(plan([], [], n)); for (const s of p.horizon) assert.deepEqual(p.duty[s], all.duty[s], `${n}달까지, ${s}`); }
});

test('나중에 들어온 사람과 나간 사람은 앞 달을 바꾸지 않는다', () => {
  const st = plan([], [], 4), before = build(st);
  st.people.push({ id: '새', name: '새', seat: '정', join: '2027-03', leave: null });
  for (const q of Object.values(st.order0)) q.정.push('새');
  st.people.find(p => p.id === '부-02').leave = '2027-04';
  const after = build(st), days = p => after.horizon.filter(s => after.find(s, p) >= 0);
  for (const s of [...daysOf('2027-01'), ...daysOf('2027-02')]) assert.deepEqual(after.duty[s], before.duty[s], s);
  assert.ok(days('새').length && days('새').every(s => s >= '2027-03'));
  assert.ok(days('부-02').every(s => s < '2027-04'));
});

test('이달 제외는 그달에만 듣고, 사람이 모자라면 이유를 말한다', () => {
  const st = plan([], [], 3); st.months[1].off = ['정-01'];
  const p = build(st), days = p.horizon.filter(s => p.find(s, '정-01') >= 0).map(s => s.slice(0, 7));
  assert.ok(!days.includes('2027-02') && days.includes('2027-01') && days.includes('2027-03'));
  st.months[1].off = pilots.정.slice(0, 8);
  assert.throws(() => build(st), /정조종사가 모자랍니다/);
});

test('두 명씩만 있어도 긴 연휴를 채운다', () => {
  const p = build(newPlan({ start: '2027-02', em: '2027-01-04', names: { 정: ['가', '나'], 부: ['다', '라'] } }));
  for (const s of p.horizon) for (const r of SEATS) assert.ok(p.duty[s][0][r] && p.duty[s][1][r] && p.duty[s][0][r] !== p.duty[s][1][r], s);
});

test('차이 비교는 확정한 달의 사람만 알린다', () => {
  const a = plan(); a.months[0].ok = true; const b = { ...a, evs: [out('정-04', '2027-01-20', '2027-02-10')] };
  const c = compare(a, build(a), build(b));
  assert.deepEqual(Object.keys(c.people), ['정-04']);
  assert.ok(c.days.some(s => s >= '2027-02') && c.people['정-04'].every(x => x.startsWith('1월')));
});
