-- ════════════════════════════════════════════════════════════════════════════
-- 2026-12-11：访问密码 —— 由数据库自己校验，而不是网页上挂个门帘
-- ════════════════════════════════════════════════════════════════════════════
--
-- 背景：2026-11-02 起 RLS 对匿名全开（见 2026-11-02-open-rls-to-anon.sql），
-- 任何人拿到网址都能读改删。用户想加访问密码，但又不想回到「每次登录」。
--
-- 做法：网页把密码算成 SHA-256（十六进制小写），每个请求都在请求头
-- `x-hh-pass` 里带上。数据库的 RLS 策略调 public.hh_ok() 去比对，
-- 对上才放行。对不上：读取返回 0 行，写入被拒。
--
-- 为什么一定是数据库来校验：仓库是公开的，publishable key 就在源码里。
-- 只在网页上加密码框的话，懂行的人绕开网页直接打 API 就行了。
--
-- 完整说明见 docs/HANDOFF.md 第九节。
--
-- ⚠️ 分三步走，顺序不能乱：
--    第 1 段（建检查函数）→ 推前端、两台手机各输一次密码 → 第 2 段（上锁）
--    反过来的话，手机上还在跑的旧 JS 不带请求头，一上锁页面就全空。
--
-- 怎么跑：Supabase 控制台 → SQL Editor → 只粘**当前这一段** → Run
-- ════════════════════════════════════════════════════════════════════════════


-- ┌────────────────────────────────────────────────────────────────────────┐
-- │ 第 1 段：建密码存放处 + 检查函数（不影响现在的使用，可以先跑）         │
-- │                                                                        │
-- │ ⚠️ 把下面的 '在这里填密码' 换成真密码再跑。**别把填好的版本存回仓库**。│
-- │   改密码也是重跑这一句 insert，会覆盖旧值；手机下次打开会要求重输。   │
-- └────────────────────────────────────────────────────────────────────────┘

-- private schema 不在 PostgREST 暴露的 schema 列表里，网页 API 根本够不着。
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

-- 只允许一行（id 永远是 1）
create table if not exists private.gate (
  id          int  primary key default 1 check (id = 1),
  pass_sha256 text not null
);

-- 双保险：private 本来就不对 API 暴露、上面也收回了 schema 权限，但开着 RLS
-- （且一条策略都不建）万一哪天 private 被误加进暴露列表，anon 也读不到。
-- 不影响 hh_ok()：它是 security definer，以表的所有者身份运行，所有者不受 RLS 约束。
-- 不写这句的话，SQL Editor 会弹「creates a table without enabling Row Level Security」。
alter table private.gate enable row level security;

insert into private.gate (id, pass_sha256)
values (1, encode(sha256(convert_to('在这里填密码', 'UTF8')), 'hex'))
on conflict (id) do update set pass_sha256 = excluded.pass_sha256;

-- 请求头里的哈希对上了就返回 true。
--
-- · security definer：以函数所有者身份运行，所以 anon 不用有 private 的权限
--   也能比对；set search_path = '' 是 security definer 的标配，防止被同名
--   对象劫持。
-- · nullif(..., '')：连接池里的连接可能留着一个被重置成空串的设置，
--   ''::json 会直接报错。
-- · PostgREST 和 Storage 都会把请求头（键名小写）放进 request.headers。
-- · 网页也直接调这个函数（POST /rest/v1/rpc/hh_ok）来验证输入的密码对不对。
create or replace function public.hh_ok() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from private.gate
    where pass_sha256 = lower(coalesce(
      nullif(current_setting('request.headers', true), '')::json ->> 'x-hh-pass',
      ''))
  );
$$;

revoke all     on function public.hh_ok() from public;
grant  execute on function public.hh_ok() to anon, authenticated;

-- 验收（SQL Editor 里没有请求头，所以期望 false；期望 1 行哈希）：
-- select public.hh_ok();
-- select length(pass_sha256) from private.gate;   -- 期望 64


-- ┌────────────────────────────────────────────────────────────────────────┐
-- │ 第 2 段：上锁 —— 两台手机都已经输过密码、能正常用之后再跑             │
-- │                                                                        │
-- │ `(select public.hh_ok())` 外面那层 select 不是多余的：它让 Postgres    │
-- │ 每条查询只算一次，而不是每一行算一次。                                │
-- └────────────────────────────────────────────────────────────────────────┘

/*
drop   policy if exists open_all on public.expenses;
create policy gated on public.expenses         for all using ((select public.hh_ok())) with check ((select public.hh_ok()));

drop   policy if exists open_all on public.cycles;
create policy gated on public.cycles           for all using ((select public.hh_ok())) with check ((select public.hh_ok()));

drop   policy if exists open_all on public.activities;
create policy gated on public.activities       for all using ((select public.hh_ok())) with check ((select public.hh_ok()));

drop   policy if exists open_all on public.shopping_lists;
create policy gated on public.shopping_lists   for all using ((select public.hh_ok())) with check ((select public.hh_ok()));

drop   policy if exists open_all on public.shopping_items;
create policy gated on public.shopping_items   for all using ((select public.hh_ok())) with check ((select public.hh_ok()));

drop   policy if exists open_all on public.recipes;
create policy gated on public.recipes          for all using ((select public.hh_ok())) with check ((select public.hh_ok()));

drop   policy if exists open_all on public.ingredient_vocab;
create policy gated on public.ingredient_vocab for all using ((select public.hh_ok())) with check ((select public.hh_ok()));

drop   policy if exists open_all on public.tag_i18n;
create policy gated on public.tag_i18n         for all using ((select public.hh_ok())) with check ((select public.hh_ok()));

-- Storage：管的是上传 / 删除 / 列目录。
-- 桶本身是 public，`/object/public/...` 不查策略，所以 <img src> 显示照片
-- 不受影响——这也意味着照片本身没被锁住，知道完整网址就能看。
drop   policy if exists "recipe images open" on storage.objects;
create policy "recipe images gated" on storage.objects
  for all
  using      (bucket_id = 'recipe-images' and (select public.hh_ok()))
  with check (bucket_id = 'recipe-images' and (select public.hh_ok()));

-- ai_usage 照旧不动：它没有任何策略，只有 Edge Function 用 service role 访问。
*/

-- 验收：期望八行 gated，roles 都是 {public}；外加 storage 那条
-- select schemaname, tablename, policyname, roles from pg_policies
--  where schemaname in ('public', 'storage') order by 1, 2;


-- ┌────────────────────────────────────────────────────────────────────────┐
-- │ 回滚：出了问题、需要马上恢复使用时跑这段（回到 2026-11-02 的全开状态）│
-- └────────────────────────────────────────────────────────────────────────┘

/*
drop policy if exists gated on public.expenses;         create policy open_all on public.expenses         for all using (true) with check (true);
drop policy if exists gated on public.cycles;           create policy open_all on public.cycles           for all using (true) with check (true);
drop policy if exists gated on public.activities;       create policy open_all on public.activities       for all using (true) with check (true);
drop policy if exists gated on public.shopping_lists;   create policy open_all on public.shopping_lists   for all using (true) with check (true);
drop policy if exists gated on public.shopping_items;   create policy open_all on public.shopping_items   for all using (true) with check (true);
drop policy if exists gated on public.recipes;          create policy open_all on public.recipes          for all using (true) with check (true);
drop policy if exists gated on public.ingredient_vocab; create policy open_all on public.ingredient_vocab for all using (true) with check (true);
drop policy if exists gated on public.tag_i18n;         create policy open_all on public.tag_i18n         for all using (true) with check (true);

drop policy if exists "recipe images gated" on storage.objects;
create policy "recipe images open" on storage.objects
  for all
  using      (bucket_id = 'recipe-images')
  with check (bucket_id = 'recipe-images');
*/
