// 초대 수락의 실제 내용. Supabase 서버와 이 컴퓨터의 시험용 서버가 같은 코드를 쓴다.
// io: lookup(token), createUser(email, password) → id, deleteUser(id), claim(token, id) → boolean
export async function acceptInvite(io, { token, password } = {}) {
  const fail = (status, error) => ({ status, body: { error } });
  if (typeof token !== 'string' || typeof password !== 'string') return fail(400, '잘못된 요청입니다.');
  // bcrypt는 72바이트까지만 본다.
  if (password.length < 8 || new TextEncoder().encode(password).length > 72) return fail(400, '비밀번호는 8자 이상, 영문 기준 72자 이하로 정해 주세요.');
  const dead = () => fail(410, '이미 썼거나 기한이 지난 초대 링크입니다. 관리자에게 새 링크를 부탁하세요.');
  const inv = await io.lookup(token);
  if (!inv) return dead();
  if (inv.orphan) await io.deleteUser(inv.orphan);
  const id = await io.createUser(inv.email, password);
  let ok = false;
  try { ok = await io.claim(token, id); } finally { if (!ok) await io.deleteUser(id); }
  return ok ? { status: 200, body: { code: inv.code } } : dead();
}
