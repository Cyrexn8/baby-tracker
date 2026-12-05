-- ============================================================================
-- Baby Tracker: схема Supabase для синхронизации.
--
-- Что это: семьи и участники, 11 таблиц записей (по одной на таблицу бэкапа),
-- триггер «новее побеждает», RLS-политики «видит только свою семью»,
-- функции создания семьи и приглашений, приватное хранилище фотографий.
--
-- Как применять: панель Supabase → SQL Editor → вставить весь файл → Run.
-- Файл идемпотентный: повторный запуск ничего не ломает и ничего не удаляет
-- (создание — через «if not exists», политики и триггеры пересоздаются,
-- функции — «create or replace»).
--
-- Права: Row Level Security включается сразу после создания каждой таблицы —
-- окна, когда таблица доступна без правил, нет. Таблицы записей видят и меняют
-- только члены семьи; политики `delete` нигде нет — записи не удаляются
-- физически. Байты фотографий лежат в приватном bucket `photos`
-- (путь `family_id/file_id`), в таблице `files` только метаданные.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Семья и участники
-- ----------------------------------------------------------------------------

create table if not exists public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invite_code text,
  invite_expires_at timestamptz,
  created_by uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.families enable row level security;

create table if not exists public.members (
  family_id uuid not null references public.families (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  email text not null,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (family_id, user_id),
  unique (user_id)              -- один аккаунт состоит максимум в одной семье
);
alter table public.members enable row level security;

-- ----------------------------------------------------------------------------
-- 11 таблиц записей. В каждой: id текстом (клиент генерирует сам, у продуктов
-- из сида id вида «food-test-01»), family_id, поля записи, служебные
-- created_at / updated_at / deleted_at (мягкое удаление) / modified_at
-- (серверное время изменения, ставит триггер).
-- Между таблицами записей внешних ключей нет: строки могут приходить
-- в любом порядке.
-- ----------------------------------------------------------------------------

create table if not exists public.children (
  id text primary key,
  family_id uuid not null references public.families (id) on delete cascade,
  name text,
  birth_date date,
  avatar_color text,
  created_at timestamptz,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  modified_at timestamptz not null default clock_timestamp()
);
alter table public.children enable row level security;

create table if not exists public.sleep_sessions (
  id text primary key,
  family_id uuid not null references public.families (id) on delete cascade,
  child_id uuid,
  start_at timestamptz,
  end_at timestamptz,          -- null, пока идёт таймер
  note text,
  source text,
  created_at timestamptz,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  modified_at timestamptz not null default clock_timestamp()
);
alter table public.sleep_sessions enable row level security;

create table if not exists public.feedings (
  id text primary key,
  family_id uuid not null references public.families (id) on delete cascade,
  child_id uuid,
  type text,
  start_at timestamptz,
  end_at timestamptz,          -- null, пока идёт таймер
  side text,
  amount_ml integer,
  food text,
  reaction text,
  note text,
  created_at timestamptz,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  modified_at timestamptz not null default clock_timestamp()
);
alter table public.feedings enable row level security;

create table if not exists public.diapers (
  id text primary key,
  family_id uuid not null references public.families (id) on delete cascade,
  child_id uuid,
  at timestamptz,
  type text,
  note text,
  created_at timestamptz,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  modified_at timestamptz not null default clock_timestamp()
);
alter table public.diapers enable row level security;

create table if not exists public.measurements (
  id text primary key,
  family_id uuid not null references public.families (id) on delete cascade,
  child_id uuid,
  measured_on date,
  weight_kg double precision,
  height_cm double precision,
  note text,
  created_at timestamptz,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  modified_at timestamptz not null default clock_timestamp()
);
alter table public.measurements enable row level security;

create table if not exists public.milestones (
  id text primary key,
  family_id uuid not null references public.families (id) on delete cascade,
  child_id uuid,
  title text,
  date date,
  category_id text,
  note text,
  photo_id uuid,
  created_at timestamptz,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  modified_at timestamptz not null default clock_timestamp()
);
alter table public.milestones enable row level security;

create table if not exists public.foods (
  id text primary key,
  family_id uuid not null references public.families (id) on delete cascade,
  name text,
  category text,
  created_at timestamptz,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  modified_at timestamptz not null default clock_timestamp()
);
alter table public.foods enable row level security;

create table if not exists public.food_trials (
  id text primary key,
  family_id uuid not null references public.families (id) on delete cascade,
  child_id uuid,
  food_id text,                -- не uuid: у сид-продуктов id вида «food-test-01»
  tried_at timestamptz,
  reaction text,
  created_at timestamptz,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  modified_at timestamptz not null default clock_timestamp()
);
alter table public.food_trials enable row level security;

create table if not exists public.files (
  id text primary key,
  family_id uuid not null references public.families (id) on delete cascade,
  name text,
  mime_type text,
  created_at timestamptz,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  modified_at timestamptz not null default clock_timestamp()
);
-- Байты фотографий в таблице не хранятся: приватный bucket `photos`,
-- путь `family_id/file_id` (см. конец файла).
alter table public.files enable row level security;

create table if not exists public.reminders (
  id text primary key,
  family_id uuid not null references public.families (id) on delete cascade,
  child_id uuid,               -- null — напоминание для всех детей
  title text,
  note text,
  rule jsonb,
  active boolean,
  snoozed_until timestamptz,
  created_at timestamptz,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  modified_at timestamptz not null default clock_timestamp()
);
alter table public.reminders enable row level security;

create table if not exists public.reminder_completions (
  id text primary key,
  family_id uuid not null references public.families (id) on delete cascade,
  reminder_id uuid,
  due_at timestamptz,
  done_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz not null,
  deleted_at timestamptz,
  modified_at timestamptz not null default clock_timestamp()
);
alter table public.reminder_completions enable row level security;

-- ----------------------------------------------------------------------------
-- Триггер «новее побеждает»: входящая версия с более старым updated_at
-- не перезаписывает хранимую (триггер отменяет запись), а у принятой версии
-- modified_at ставится серверным временем.
-- ----------------------------------------------------------------------------

create or replace function public.keep_newest() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- При вставке записи old нет: обращение к ней — ошибка, поэтому проверяем
  -- только для обновления и не полагаемся на порядок вычисления условия.
  if tg_op = 'update' then
    if old.updated_at > new.updated_at then
      return null;                       -- входящая версия старше хранимой: запись не трогаем
    end if;
    -- Та же версия приходит при повторной отправке. Версия одна — содержимое то же
    -- (приложение меняет updated_at при каждом изменении записи), поэтому запись
    -- и modified_at не трогаем: иначе остальные устройства перечитывали бы её заново.
    if old.updated_at = new.updated_at then
      return old;
    end if;
  end if;
  new.modified_at := clock_timestamp();
  return new;
end $$;

-- Индекс для выборки изменений (pull идёт по family_id и modified_at)
-- и триггер «новее побеждает» на каждую таблицу записей.
do $$
declare
  t text;
begin
  foreach t in array array[
    'children', 'sleep_sessions', 'feedings', 'diapers', 'measurements',
    'milestones', 'foods', 'food_trials', 'files', 'reminders', 'reminder_completions'
  ]
  loop
    execute format(
      'create index if not exists %I on public.%I (family_id, modified_at)',
      t || '_family_modified_idx', t
    );
    execute format('drop trigger if exists keep_newest on public.%I', t);
    execute format(
      'create trigger keep_newest before insert or update on public.%I
       for each row execute function public.keep_newest()',
      t
    );
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- RLS: записи видят и меняют только члены своей семьи. Политики `delete` нет.
-- ----------------------------------------------------------------------------

-- Помощник: пользователь — член семьи? SECURITY DEFINER, чтобы не требовать
-- права на чтение таблицы members из политик других таблиц.
create or replace function public.is_family_member(p_family_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.members m
    where m.family_id = p_family_id
      and m.user_id = (select auth.uid())
  )
$$;

revoke all on function public.is_family_member(uuid) from anon, public;
grant execute on function public.is_family_member(uuid) to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array[
    'children', 'sleep_sessions', 'feedings', 'diapers', 'measurements',
    'milestones', 'foods', 'food_trials', 'files', 'reminders', 'reminder_completions'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);

    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format(
      'create policy %I on public.%I for select to authenticated
       using (public.is_family_member(family_id))',
      t || '_select', t
    );

    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated
       with check (public.is_family_member(family_id))',
      t || '_insert', t
    );

    execute format('drop policy if exists %I on public.%I', t || '_update', t);
    execute format(
      'create policy %I on public.%I for update to authenticated
       using (public.is_family_member(family_id))
       with check (public.is_family_member(family_id))',
      t || '_update', t
    );

    -- Наименьшие права: у anon и роли public доступа нет, у authenticated —
    -- только чтение, вставка и изменение. Права роли по умолчанию (delete,
    -- truncate) забираем тоже: Row Level Security на truncate не действует.
    -- service_role своих прав не теряет.
    execute format('revoke all on public.%I from anon, public, authenticated', t);
    execute format('grant select, insert, update on public.%I to authenticated', t);
  end loop;
end $$;

-- families: читать может только член семьи. Писать напрямую нельзя —
-- только через функции family_create / family_join / family_set_invite_code ниже.
drop policy if exists families_select on public.families;
create policy families_select on public.families for select to authenticated
using (
  exists (
    select 1
    from public.members m
    where m.family_id = families.id
      and m.user_id = (select auth.uid())
  )
);

revoke all on public.families from anon, public, authenticated;
grant select on public.families to authenticated;

-- members: читать только свои строки (какие семьи мои).
drop policy if exists members_select on public.members;
create policy members_select on public.members for select to authenticated
using (user_id = (select auth.uid()));

revoke all on public.members from anon, public, authenticated;
grant select on public.members to authenticated;

-- ----------------------------------------------------------------------------
-- Функции для вошедших: создание семьи, вход по коду, выдача кода приглашения.
-- SECURITY DEFINER: пишут в families / members, на которых политики insert нет.
-- Сообщения об ошибках — по-русски: пользователь увидит их в приложении.
-- ----------------------------------------------------------------------------

create or replace function public.family_create(p_name text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_family uuid;
begin
  if v_user is null then
    raise exception 'Нужно войти в аккаунт';
  end if;
  if p_name is null or btrim(p_name) = '' then
    raise exception 'Название семьи не может быть пустым';
  end if;
  if exists (select 1 from public.members m where m.user_id = v_user) then
    raise exception 'Вы уже состоите в семье';
  end if;

  insert into public.families (name, created_by)
  values (left(btrim(p_name), 60), v_user)
  returning id into v_family;

  insert into public.members (family_id, user_id, email, role)
  values (
    v_family,
    v_user,
    coalesce((select email from auth.users where id = v_user), ''),
    'owner'
  );
  return v_family;
end $$;

create or replace function public.family_join(p_code text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_family uuid;
begin
  if v_user is null then
    raise exception 'Нужно войти в аккаунт';
  end if;
  if exists (select 1 from public.members m where m.user_id = v_user) then
    raise exception 'Вы уже состоите в другой семье';
  end if;

  select f.id into v_family
  from public.families f
  where f.invite_code = v_code
    and f.invite_expires_at is not null
    and f.invite_expires_at > now()
  limit 1;

  if v_family is null then
    raise exception 'Код приглашения недействителен или истёк';
  end if;

  insert into public.members (family_id, user_id, email, role)
  values (
    v_family,
    v_user,
    coalesce((select email from auth.users where id = v_user), ''),
    'member'
  );
  return v_family;
end $$;

create or replace function public.family_set_invite_code(p_code text) returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_family uuid;
  v_expires timestamptz;
begin
  if v_user is null then
    raise exception 'Нужно войти в аккаунт';
  end if;
  -- Без похожих символов: 0/O, 1/I/L — чтобы код можно было продиктовать по телефону.
  if p_code is null or p_code !~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{8}$' then
    raise exception 'Код должен быть из 8 символов без похожих букв';
  end if;
  select m.family_id into v_family from public.members m where m.user_id = v_user;
  if v_family is null then
    raise exception 'Сначала создайте семью или вступите по коду';
  end if;

  v_expires := now() + interval '7 days';
  update public.families
  set invite_code = p_code, invite_expires_at = v_expires
  where id = v_family;
  return v_expires;
end $$;

revoke all on function public.family_create(text) from anon, public;
grant execute on function public.family_create(text) to authenticated;
revoke all on function public.family_join(text) from anon, public;
grant execute on function public.family_join(text) to authenticated;
revoke all on function public.family_set_invite_code(text) from anon, public;
grant execute on function public.family_set_invite_code(text) to authenticated;

-- ----------------------------------------------------------------------------
-- Семья вошедшего пользователя: название, код приглашения, число участников
-- и email участников. Приложение читает её одним вызовом; у пользователя
-- без семьи результат пуст.
--
-- Тип возвращаемого значения менялся (добавлялись колонки), а «create or
-- replace function» это запрещает — поэтому перед созданием функция удаляется.
-- Файл идемпотентный: повторный запуск безопасен.
-- ----------------------------------------------------------------------------

drop function if exists public.my_family();

create function public.my_family()
returns table (family_id uuid, family_name text, invite_code text, invite_expires_at timestamptz, member_count bigint, member_emails text[])
language sql stable set search_path = ''
as $$
  select f.id, f.name, f.invite_code, f.invite_expires_at,
         (select count(*) from public.members x where x.family_id = f.id),
         (select array_agg(nullif(x.email, '') order by x.joined_at) from public.members x where x.family_id = f.id)
  from public.families f
  join public.members m on m.family_id = f.id
  where m.user_id = (select auth.uid())
$$;

revoke all on function public.my_family() from anon, public;
grant execute on function public.my_family() to authenticated;

-- ----------------------------------------------------------------------------
-- Хранилище фотографий: приватный bucket photos, путь `family_id/file_id`.
-- Читают и пишут только члены семьи (первая папка в пути — family_id).
-- Политик `delete` нет, как и у таблиц.
-- ----------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists photos_select on storage.objects;
create policy photos_select on storage.objects for select to authenticated
using (
  bucket_id = 'photos'
  and public.is_family_member(nullif((storage.foldername(name))[1], '')::uuid)
);

drop policy if exists photos_insert on storage.objects;
create policy photos_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'photos'
  and public.is_family_member(nullif((storage.foldername(name))[1], '')::uuid)
);

drop policy if exists photos_update on storage.objects;
create policy photos_update on storage.objects for update to authenticated
using (
  bucket_id = 'photos'
  and public.is_family_member(nullif((storage.foldername(name))[1], '')::uuid)
)
with check (
  bucket_id = 'photos'
  and public.is_family_member(nullif((storage.foldername(name))[1], '')::uuid)
);
