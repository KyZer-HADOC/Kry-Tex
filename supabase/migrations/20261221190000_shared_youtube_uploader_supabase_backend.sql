-- Kry Tex backend on the existing KyZer Universal YouTube Uploader Supabase project.
-- Keep the existing YouTube OAuth / Cloud Transfer tables and functions untouched.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username = lower(username) and username ~ '^[a-z0-9_]{3,24}$'),
  display_name text not null check (char_length(display_name) between 1 and 32),
  avatar_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  addressee_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  constraint kry_tex_friendships_not_self check (requester_id <> addressee_id),
  constraint kry_tex_friendships_pair_unique unique (requester_id, addressee_id)
);
create index if not exists kry_tex_friendships_addressee_status_idx on public.friendships(addressee_id, status);
create index if not exists kry_tex_friendships_requester_status_idx on public.friendships(requester_id, status);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('dm', 'group')),
  name text,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint kry_tex_group_name_check check (kind = 'dm' or (name is not null and char_length(name) between 1 and 48))
);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index if not exists kry_tex_conversation_members_user_idx on public.conversation_members(user_id);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  content text not null check (char_length(trim(content)) between 1 and 2000),
  created_at timestamptz not null default now(),
  edited_at timestamptz
);
create index if not exists kry_tex_messages_conversation_created_idx on public.messages(conversation_id, created_at desc);
create index if not exists kry_tex_messages_user_id_idx on public.messages(user_id);
alter table public.messages replica identity full;

-- Private access helpers; private schema already exists for the YT uploader's Vault-backed records.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.is_conversation_member(p_conversation_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = p_conversation_id
      and cm.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_conversation_creator(p_conversation_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.conversations c
    where c.id = p_conversation_id
      and c.created_by = (select auth.uid())
  );
$$;

revoke all on function private.is_conversation_member(uuid) from public, anon;
revoke all on function private.is_conversation_creator(uuid) from public, anon;
grant execute on function private.is_conversation_member(uuid) to authenticated;
grant execute on function private.is_conversation_creator(uuid) to authenticated;

-- Profiles are provisioned only when a user enters Kry Tex. Do not add a global
-- auth.users trigger, because this Supabase project is also used by the YT uploader.
drop trigger if exists on_kry_tex_auth_user_created on auth.users;
drop function if exists public.handle_kry_tex_new_user();

alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;

drop policy if exists "Kry-Tex profiles visible to signed-in users" on public.profiles;
create policy "Kry-Tex profiles visible to signed-in users"
on public.profiles for select to authenticated using (true);

drop policy if exists "Kry-Tex users create own profile" on public.profiles;
create policy "Kry-Tex users create own profile"
on public.profiles for insert to authenticated
with check ((select auth.uid()) = id);

drop policy if exists "Kry-Tex users update own profile" on public.profiles;
create policy "Kry-Tex users update own profile"
on public.profiles for update to authenticated
using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

drop policy if exists "Kry-Tex users read their friend requests" on public.friendships;
create policy "Kry-Tex users read their friend requests"
on public.friendships for select to authenticated
using ((select auth.uid()) = requester_id or (select auth.uid()) = addressee_id);

drop policy if exists "Kry-Tex users send friend requests" on public.friendships;
create policy "Kry-Tex users send friend requests"
on public.friendships for insert to authenticated
with check ((select auth.uid()) = requester_id and status = 'pending');

drop policy if exists "Kry-Tex recipients respond to friend requests" on public.friendships;
create policy "Kry-Tex recipients respond to friend requests"
on public.friendships for update to authenticated
using ((select auth.uid()) = addressee_id and status = 'pending')
with check ((select auth.uid()) = addressee_id and status in ('accepted', 'declined'));

drop policy if exists "Kry-Tex members read their conversations" on public.conversations;
create policy "Kry-Tex members read their conversations"
on public.conversations for select to authenticated
using (private.is_conversation_member(id) or created_by = (select auth.uid()));

drop policy if exists "Kry-Tex users create conversations" on public.conversations;
create policy "Kry-Tex users create conversations"
on public.conversations for insert to authenticated
with check (created_by = (select auth.uid()));

drop policy if exists "Kry-Tex members read conversation membership" on public.conversation_members;
create policy "Kry-Tex members read conversation membership"
on public.conversation_members for select to authenticated
using (private.is_conversation_member(conversation_id));

drop policy if exists "Kry-Tex conversation creator adds members" on public.conversation_members;
create policy "Kry-Tex conversation creator adds members"
on public.conversation_members for insert to authenticated
with check (private.is_conversation_creator(conversation_id));

drop policy if exists "Kry-Tex users can leave conversations" on public.conversation_members;
create policy "Kry-Tex users can leave conversations"
on public.conversation_members for delete to authenticated
using (user_id = (select auth.uid()) or private.is_conversation_creator(conversation_id));

drop policy if exists "Kry-Tex members read messages" on public.messages;
create policy "Kry-Tex members read messages"
on public.messages for select to authenticated
using (private.is_conversation_member(conversation_id));

drop policy if exists "Kry-Tex members send their own messages" on public.messages;
create policy "Kry-Tex members send their own messages"
on public.messages for insert to authenticated
with check (user_id = (select auth.uid()) and private.is_conversation_member(conversation_id));

drop policy if exists "Kry-Tex users edit their own messages" on public.messages;
create policy "Kry-Tex users edit their own messages"
on public.messages for update to authenticated
using (user_id = (select auth.uid()) and private.is_conversation_member(conversation_id))
with check (user_id = (select auth.uid()) and private.is_conversation_member(conversation_id));

drop policy if exists "Kry-Tex users delete their own messages" on public.messages;
create policy "Kry-Tex users delete their own messages"
on public.messages for delete to authenticated
using (user_id = (select auth.uid()) and private.is_conversation_member(conversation_id));

revoke all on public.profiles, public.friendships, public.conversations,
  public.conversation_members, public.messages from anon;
grant select, insert, update on public.profiles to authenticated;
grant select, insert on public.friendships to authenticated;
revoke update on public.friendships from authenticated;
grant update(status) on public.friendships to authenticated;
grant select, insert on public.conversations to authenticated;
grant select, insert, delete on public.conversation_members to authenticated;
grant select, insert, update, delete on public.messages to authenticated;

-- Use a schema-specific publication membership; don't recreate the existing publication.
do $$
begin
  alter publication supabase_realtime add table public.messages;
  alter publication supabase_realtime add table public.friendships;
exception when duplicate_object then null;
end;
$$;

-- Private Realtime topic authorization for Kry Tex channels.
create or replace function private.kry_tex_topic_has_conversation_member(p_topic text, p_prefix text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case
    when left(p_topic, char_length(p_prefix)) = p_prefix
      and substring(p_topic from char_length(p_prefix) + 1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = substring(p_topic from char_length(p_prefix) + 1)::uuid
        and cm.user_id = (select auth.uid())
    )
    else false
  end;
$$;

create or replace function private.kry_tex_can_access_call_invite(p_topic text)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select case
    when left(p_topic, 13) = 'krytex-calls-'
      and substring(p_topic from 14) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then
      substring(p_topic from 14)::uuid = (select auth.uid())
      or exists (
        select 1 from public.friendships f
        where f.status = 'accepted'
          and (
            (f.requester_id = (select auth.uid()) and f.addressee_id = substring(p_topic from 14)::uuid)
            or
            (f.addressee_id = (select auth.uid()) and f.requester_id = substring(p_topic from 14)::uuid)
          )
      )
    else false
  end;
$$;

revoke all on function private.kry_tex_topic_has_conversation_member(text, text) from public, anon;
revoke all on function private.kry_tex_can_access_call_invite(text) from public, anon;
grant execute on function private.kry_tex_topic_has_conversation_member(text, text) to authenticated;
grant execute on function private.kry_tex_can_access_call_invite(text) to authenticated;

drop policy if exists "Kry Tex private channel read" on realtime.messages;
create policy "Kry Tex private channel read"
on realtime.messages for select to authenticated
using (
  (realtime.topic() = 'krytex-online' and extension = 'presence')
  or (realtime.topic() in ('voice:general', 'voice:lounge') and extension in ('broadcast', 'presence'))
  or (extension in ('broadcast', 'presence') and (
    private.kry_tex_topic_has_conversation_member(realtime.topic(), 'messages-')
    or private.kry_tex_topic_has_conversation_member(realtime.topic(), 'typing-')
    or private.kry_tex_topic_has_conversation_member(realtime.topic(), 'voice:call-')
    or private.kry_tex_can_access_call_invite(realtime.topic())
  ))
);

drop policy if exists "Kry Tex private channel write" on realtime.messages;
create policy "Kry Tex private channel write"
on realtime.messages for insert to authenticated
with check (
  (realtime.topic() = 'krytex-online' and extension = 'presence')
  or (realtime.topic() in ('voice:general', 'voice:lounge') and extension in ('broadcast', 'presence'))
  or (extension in ('broadcast', 'presence') and (
    private.kry_tex_topic_has_conversation_member(realtime.topic(), 'messages-')
    or private.kry_tex_topic_has_conversation_member(realtime.topic(), 'typing-')
    or private.kry_tex_topic_has_conversation_member(realtime.topic(), 'voice:call-')
    or private.kry_tex_can_access_call_invite(realtime.topic())
  ))
);
