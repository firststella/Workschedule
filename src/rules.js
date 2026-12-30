// 배정 규칙. 확정된 시안(mockup/calendar.html)의 fill과 같은 결과를 내야 한다 (test/rules.test.js가 대조한다).
// 우발상황(주 뒤바뀜, 이탈, 파견)은 2단계에서 옮긴다.

export const SEATS = ['정', '부'];
export const QUEUES = {
  'em-wd': '긴급주 평일', 'em-pre': '긴급주 휴일 전', 'em-hol': '긴급주 휴일',
  'fo-wd': '후속주 평일', 'fo-pre': '후속주 휴일 전', 'fo-hol': '후속주 휴일', fest: '명절',
};
// 시안에 있던 날짜만 있다. 다른 달을 만들려면 여기에 먼저 넣어야 한다.
export const SPECIAL = {
  '2027-01-01': ['hol', '신정'], '2027-02-06': ['fest', '설 연휴'], '2027-02-07': ['fest', '설날'],
  '2027-02-08': ['fest', '설 연휴'], '2027-02-09': ['hol', '대체공휴일'], '2027-03-01': ['hol', '삼일절'],
};
export const HOLIDAYS_READY = ['2027-01', '2027-02'];
const FIRST_EM_MONDAY = '2027-01-04'; // 긴급대기 주의 기준 월요일

const pad = n => String(n).padStart(2, '0');
export const toDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
export const add = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return iso(d); };
export const addMonth = (m, n) => { const [y, mo] = m.split('-').map(Number); return iso(new Date(y, mo - 1 + n, 1)).slice(0, 7); };
export const daysOf = m => {
  const [y, mo] = m.split('-').map(Number);
  return Array.from({ length: new Date(y, mo, 0).getDate() }, (_, i) => `${m}-${pad(i + 1)}`);
};
export const isOff = s => !!SPECIAL[s] || [0, 6].includes(toDate(s).getDay());
export const kind = s => SPECIAL[s] ? SPECIAL[s][0] : isOff(s) ? 'hol' : isOff(add(s, 1)) ? 'pre' : 'wd';
export const monday = s => add(s, -((toDate(s).getDay() + 6) % 7));
export const emWeek = s => Math.round((toDate(monday(s)) - toDate(FIRST_EM_MONDAY)) / 6048e5) % 2 === 0;
export const slotsOf = s => emWeek(s) ? ['긴급대기', '후속대기'] : ['후속대기1', '후속대기2'];
export const queueOf = s => kind(s) === 'fest' ? 'fest' : (emWeek(s) ? 'em-' : 'fo-') + kind(s);
const runKey = s => queueOf(s) + '|' + (kind(s) === 'fest' ? '' : monday(s));

/**
 * 한 달을 순번대로 채운다. start는 바꾸지 않는다.
 * continued: 지난달 끝의 휴일 묶음이 이 달 첫날로 이어지면 그 날들은 지난달이 이미 채웠다.
 * 달 끝의 휴일 묶음이 다음 달로 넘어가면 넘어간 날까지 함께 채운다.
 * @returns {{next: object, duties: {day,slot,seat,label,code}[]}}
 */
export function fillMonth(month, start, { excluded = [], continued = false } = {}) {
  const q = structuredClone(start), filled = {};
  for (const [name, seats] of Object.entries(q)) for (const seat of SEATS) {
    if (seats[seat].filter(p => !excluded.includes(p)).length < 2)
      throw new Error(`「${QUEUES[name]}」 ${seat}조종사가 2명보다 적어 채울 수 없습니다.`);
  }
  const days = daysOf(month);
  const carried = new Set();
  if (continued) for (const s of days) {
    if (!isOff(s) || runKey(add(s, -1)) !== runKey(s)) break;
    carried.add(s);
  }
  for (const s of days) {
    if (carried.has(s) || filled[s]) continue;
    const run = [s];
    if (isOff(s)) while (runKey(add(run.at(-1), 1)) === runKey(s)) run.push(add(run.at(-1), 1));
    for (const d of run) filled[d] = [{}, {}];
    for (const seat of SEATS) {
      const o = q[queueOf(s)][seat], on = o.filter(p => !excluded.includes(p));
      if (isOff(s)) {
        // 이틀: (가,나)(나,가), 사흘: (가,나)(나,다)(다,가). 하루뿐이면 뒷자리가 다음 묶음의 앞자리.
        const g = on.slice(0, Math.max(2, run.length));
        run.forEach((d, i) => { filled[d][0][seat] = g[i % g.length]; filled[d][1][seat] = g[(i + 1) % g.length]; });
        o.push(...o.splice(0, o.indexOf(g.at(-1)) + (run.length > 1 ? 1 : 0)));
      } else {
        filled[s][0][seat] = on[0]; filled[s][1][seat] = on[1];
        o.push(...o.splice(0, o.indexOf(on[1])));
      }
    }
  }
  const duties = Object.entries(filled).flatMap(([day, slots]) => slots.flatMap((x, slot) =>
    SEATS.map(seat => ({ day, slot, seat, label: slotsOf(day)[slot], code: x[seat] }))));
  return { next: q, duties };
}
