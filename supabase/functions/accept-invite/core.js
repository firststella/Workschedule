// 휴대폰 등록의 실제 내용. Supabase 서버와 이 컴퓨터의 시험용 서버가 같은 코드를 쓴다.
// 사람이 정하는 비밀번호는 없다. id와 secret은 휴대폰이 무작위로 만들고, 등록 직후 한 번 로그인하는 데만 쓴다.
// io: lookup(token), createUser(email, secret) → id, deleteUser(id), claim(token, id) → boolean
export async function acceptInvite(io, { token, id, secret } = {}) {
  const fail = (status, error) => ({ status, body: { error } });
  if (!/^[0-9a-f]{64}$/.test(token) || !/^[0-9a-f]{32}$/.test(id) || !/^[0-9a-f]{64}$/.test(secret)) return fail(400, '잘못된 링크입니다.');
  const dead = () => fail(410, '이미 썼거나 기한이 지난 링크입니다. 관리자에게 새 링크를 부탁하세요.');
  if (!await io.lookup(token)) return dead();
  const user = await io.createUser(`u${id}@workschedule.invalid`, secret);
  let ok = false;
  try { ok = await io.claim(token, user); } finally { if (!ok) await io.deleteUser(user); }
  return ok ? { status: 200, body: {} } : dead();
}
