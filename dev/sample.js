// 가짜 자료: 시안과 같은 이름과 1월 순번. 시험용 서버와 체험판이 함께 쓴다.
import { QUEUES, SEATS } from '../src/rules.js';

export const pilots = Object.fromEntries(SEATS.map(r => [r, Array.from({ length: 9 }, (_, i) => `${r}-0${i + 1}`)]));
export const sampleOrders = () => Object.fromEntries(Object.keys(QUEUES).map((q, k) => [q, Object.fromEntries(SEATS.map(r => {
  const s = (k * 2 + (r === '부' ? 3 : 0)) % 9; return [r, [...pilots[r].slice(s), ...pilots[r].slice(0, s)]];
}))]));
