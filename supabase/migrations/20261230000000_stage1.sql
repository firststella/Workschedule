-- 1단계: 사람, 초대, 달별 근무표.
-- 표는 아무도 직접 읽거나 쓰지 못한다. 아래 함수만 통하고, 함수가 매번 권한을 확인한다.

create table public.members (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (length(code) between 1 and 20),
  seat text check (seat in ('정', '부')),                 -- 조종사가 아니면 비움
  admin_kind text check (admin_kind in ('main', 'backup')), -- 관리자 / 예비 관리자
  user_id uuid unique references auth.users (id) on delete set null
);
create unique index one_main_admin on public.members (admin_kind) where admin_kind = 'main';

create table public.invites (
  token_hash text primary key,  -- 링크의 원래 값은 저장하지 않는다
  member_id uuid not null unique references public.members (id) on delete cascade,
  expires_at timestamptz not null default now() + interval '3 days'
);

create table public.months (
  month text primary key check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  start_orders jsonb not null,
  next_orders jsonb not null,
  excluded jsonb not null default '[]',
  published_at timestamptz
);

create table public.duties (
  day date not null,
  slot smallint not null check (slot in (0, 1)),
  seat text not null check (seat in ('정', '부')),
  label text not null,
  member_id uuid not null references public.members (id),
  source_month text not null references public.months (month) on delete cascade, -- 이 날을 채운 달
  primary key (day, slot, seat),
  unique (day, member_id)
);

create table public.logs (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  who text not null,
  txt text not null
);

alter table public.members enable row level security;
alter table public.invites enable row level security;
alter table public.months enable row level security;
alter table public.duties enable row level security;
alter table public.logs enable row level security;
revoke all on public.members, public.invites, public.months, public.duties, public.logs from public, anon, authenticated;

-- ---- 권한 확인 ----
create function public.require_member() returns public.members
language plpgsql stable security definer set search_path = '' as $$
declare m public.members;
begin
  select * into m from public.members where user_id = auth.uid();
  if m.id is null then raise exception '접속 권한이 없습니다.' using errcode = '42501'; end if;
  return m;
end $$;

create function public.require_admin() returns public.members
language plpgsql stable security definer set search_path = '' as $$
declare m public.members := public.require_member();
begin
  if m.admin_kind is null then raise exception '관리자만 할 수 있습니다.' using errcode = '42501'; end if;
  return m;
end $$;

-- ---- 모두 ----
create function public.home() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m public.members := public.require_member();
begin
  return jsonb_build_object('code', m.code, 'seat', m.seat, 'admin_kind', m.admin_kind,
    'months', coalesce((select jsonb_agg(jsonb_build_object('month', month, 'published', published_at is not null) order by month)
      from public.months where published_at is not null or m.admin_kind is not null), '[]'));
end $$;

-- 조종사에게 공개 전인 달은 "없음"과 똑같이 보인다.
create function public.get_month(p_month text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare m public.members := public.require_member(); mo public.months;
begin
  select * into mo from public.months where month = p_month;
  if mo.month is null or (mo.published_at is null and m.admin_kind is null) then return null; end if;
  return jsonb_build_object('month', mo.month, 'published', mo.published_at is not null,
    'duties', coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'slot', d.slot, 'seat', d.seat, 'label', d.label, 'code', p.code)
        order by d.day, d.slot, d.seat desc)
      from public.duties d join public.members p on p.id = d.member_id
      where to_char(d.day, 'YYYY-MM') = p_month), '[]'));
end $$;

-- ---- 관리자: 사람 ----
create function public.admin_members() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return (select jsonb_agg(jsonb_build_object('id', m.id, 'code', m.code, 'seat', m.seat, 'admin_kind', m.admin_kind,
      'state', case when m.user_id is not null then 'joined' when i.expires_at > now() then 'invited' else 'none' end)
      order by m.admin_kind desc nulls last, m.seat desc, m.code)
    from public.members m left join public.invites i on i.member_id = m.id);
end $$;

-- 예비 관리자는 관리자의 접속을 건드리지 못한다.
create function public.manage_target(p_member uuid) returns public.members
language plpgsql security definer set search_path = '' as $$
declare a public.members := public.require_admin(); t public.members;
begin
  select * into t from public.members where id = p_member for update;
  if t.id is null then raise exception '없는 사람입니다.'; end if;
  if t.admin_kind = 'main' and a.admin_kind <> 'main' then
    raise exception '관리자의 접속은 관리자 본인만 바꿀 수 있습니다.' using errcode = '42501';
  end if;
  return t;
end $$;

-- 링크에 넣을 값을 한 번만 돌려준다. 새로 만들면 이전 링크는 못 쓴다. (안에서만 부른다)
create function public.new_invite(p_member uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare tok text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  delete from public.invites where member_id = p_member;
  insert into public.invites (token_hash, member_id) values (encode(sha256(convert_to(tok, 'UTF8')), 'hex'), p_member);
  return tok;
end $$;

-- 자기 링크는 등록된 채로도 만들 수 있다(휴대폰 바꾸기). 새 휴대폰이 등록되면 옛 휴대폰은 끊긴다.
create function public.create_invite(p_member uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare t public.members := public.manage_target(p_member);
begin
  if t.user_id <> auth.uid() then raise exception '이미 등록했습니다. 접속을 끊은 뒤 다시 초대하세요.'; end if;
  insert into public.logs (who, txt) values ((public.require_admin()).code, t.code || ' 등록 링크 만듦');
  return public.new_invite(t.id);
end $$;

-- 처음 관리자를 등록하거나 관리자가 휴대폰을 잃어버렸을 때, Supabase 주인이 SQL 화면에서 직접 부른다.
-- 화면에서는 아무도 부를 수 없다: select public.owner_invite('관리자');
create function public.owner_invite(p_code text) returns text
language plpgsql security definer set search_path = '' as $$
declare mid uuid;
begin
  update public.members set user_id = null where code = p_code returning id into mid;
  if mid is null then raise exception '없는 사람입니다.'; end if;
  insert into public.logs (who, txt) values ('서버 주인', p_code || ' 접속을 끊고 등록 링크 만듦');
  return public.new_invite(mid);
end $$;

-- 연결을 떼는 순간 이미 로그인된 휴대폰도 아무 자료를 못 읽는다.
create function public.revoke_member(p_member uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.members := public.manage_target(p_member);
begin
  if t.user_id = auth.uid() then raise exception '자기 접속은 끊을 수 없습니다.'; end if;
  insert into public.logs (who, txt) values ((public.require_admin()).code, t.code || ' 접속 끊음');
  delete from public.invites where member_id = t.id;
  update public.members set user_id = null where id = t.id;
end $$;

-- ---- 관리자: 근무표 ----
create function public.admin_month(p_month text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_admin();
  return (select to_jsonb(m) from public.months m where month = p_month);
end $$;

create function public.save_month(p_month text, p_start jsonb, p_next jsonb, p_excluded jsonb, p_duties jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.members := public.require_admin(); n int;
begin
  lock table public.months in share row exclusive mode; -- 관리자 둘이 동시에 저장하면 차례로
  if exists (select 1 from public.months where month >= p_month and published_at is not null) then
    raise exception '이미 공개한 달은 다시 채울 수 없습니다.';
  end if;
  -- 순번이 이어지므로 뒤에 만들어 둔 공개 전 달은 함께 지운다.
  delete from public.months where month >= p_month;
  insert into public.months (month, start_orders, next_orders, excluded) values (p_month, p_start, p_next, p_excluded);
  insert into public.duties (day, slot, seat, label, member_id, source_month)
    select x.day, x.slot, x.seat, x.label, m.id, p_month
    from jsonb_to_recordset(p_duties) as x(day date, slot smallint, seat text, label text, code text)
    join public.members m on m.code = x.code and m.seat = x.seat;
  get diagnostics n = row_count;
  if n <> jsonb_array_length(p_duties) then raise exception '명단에 없는 사람이 근무표에 있습니다.'; end if;
  if exists (select 1 from generate_series((p_month || '-01')::date, (p_month || '-01')::date + interval '1 month - 1 day', '1 day') g(d)
      where (select count(*) from public.duties where day = g.d::date) <> 4) then
    raise exception '하루 4명이 채워지지 않은 날이 있습니다.';
  end if;
  insert into public.logs (who, txt) values (a.code, p_month || ' 근무표를 순번대로 채움');
end $$;

create function public.publish_month(p_month text) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.members := public.require_admin();
begin
  if exists (select 1 from public.months where month < p_month and published_at is null) then
    raise exception '앞선 달부터 공개해 주세요.';
  end if;
  update public.months set published_at = now() where month = p_month and published_at is null;
  if not found then raise exception '공개할 근무표가 없습니다.'; end if;
  insert into public.logs (who, txt) values (a.code, p_month || ' 근무표 공개');
end $$;

-- ---- 초대 수락 (서버 기능 accept-invite만 부른다) ----
create function public.invite_lookup(p_token text) returns text
language sql stable security definer set search_path = '' as $$
  select m.code from public.invites i join public.members m on m.id = i.member_id
  where i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') and i.expires_at > now()
$$;

create function public.claim_invite(p_token text, p_user uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare mid uuid;
begin
  delete from public.invites where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') and expires_at > now()
    returning member_id into mid;
  if mid is null then return false; end if;
  update public.members set user_id = p_user where id = mid;
  insert into public.logs (who, txt) select code, '휴대폰 등록' from public.members where id = mid;
  return true;
end $$;

-- ---- 부를 수 있는 사람 ----
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.home(), public.get_month(text), public.admin_members(), public.create_invite(uuid),
  public.revoke_member(uuid), public.admin_month(text), public.save_month(text, jsonb, jsonb, jsonb, jsonb),
  public.publish_month(text) to authenticated;
grant execute on function public.invite_lookup(text), public.claim_invite(text, uuid) to service_role;
