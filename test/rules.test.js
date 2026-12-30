import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fillMonth, daysOf, addMonth } from '../src/rules.js';
import { sampleOrders } from '../dev/backend.js';

// 확정된 시안의 코드를 그대로 돌려 결과를 꺼낸다.
function mockup() {
  const html = readFileSync(new URL('../mockup/calendar.html', import.meta.url), 'utf8');
  const js = html.match(/<script>([\s\S]*)<\/script>/)[1];
  const el = {}, ctx = { document: { getElementById: () => el, addEventListener() {} }, scrollTo() {} };
  return JSON.parse(vm.runInNewContext(js + ';JSON.stringify({orig,labels:Object.fromEntries(horizon().map(s=>[s,slots(s)]))})', ctx));
}
const table = duties => { const t = {}; for (const d of duties) ((t[d.day] ??= [{}, {}])[d.slot])[d.seat] = d.code; return t; };

test('1월과 2월 배정이 확정된 시안과 하루도 다르지 않다', () => {
  const m = mockup(), start = sampleOrders();
  const jan = fillMonth('2027-01', start), feb = fillMonth('2027-02', jan.next, { continued: true });
  const all = [...jan.duties, ...feb.duties], mine = table(all);
  const days = [...daysOf('2027-01'), ...daysOf('2027-02')];
  assert.equal(days.length, 59);
  for (const s of days) assert.deepEqual(mine[s], m.orig[s], s);
  for (const d of all) if (m.labels[d.day]) assert.equal(d.label, m.labels[d.day][d.slot], d.day);
  assert.deepEqual(start, sampleOrders(), '시작 순번을 건드리지 않는다');
});

test('뺀 사람은 나오지 않고, 하루 4명이 서로 다르다', () => {
  const { duties } = fillMonth('2027-02', sampleOrders(), { excluded: ['정-02', '부-05'] });
  assert.ok(!duties.some(d => ['정-02', '부-05'].includes(d.code)));
  for (const s of daysOf('2027-02')) assert.equal(new Set(duties.filter(d => d.day === s).map(d => d.code)).size, 4, s);
});

test('달을 넘어가는 주말 묶음은 두 번 채우지 않는다', () => {
  // 2027-07-31(토), 08-01(일)은 한 묶음
  const jul = fillMonth('2027-07', sampleOrders()), aug = fillMonth('2027-08', jul.next, { continued: true });
  assert.equal(jul.duties.filter(d => d.day === '2027-08-01').length, 4);
  assert.equal(aug.duties.filter(d => d.day === '2027-08-01').length, 0);
});

test('사람이 모자라면 이유를 말하고 멈춘다', () => {
  const o = sampleOrders();
  assert.throws(() => fillMonth('2027-02', o, { excluded: o.fest.정.slice(0, 8) }), /2명보다 적어/);
});

test('달 계산', () => { assert.equal(addMonth('2026-12', 1), '2027-01'); assert.equal(addMonth('2027-01', -1), '2026-12'); });
