-- Kry-Tex isolated schema: profiles, friend requests, conversations and messages.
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
  constraint friendships_not_self check (requester_id <> addressee_id),
  constraint friendships_pair_unique unique (requester_id, addressee_id)
);
create index if not exists friendships_addressee_status_idx on public.friendships(addressee_id, status);
create index if not exists friendships_requester_status_idx on public.friendships(requester_id, status);
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('dm', 'group')),
  name text,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint group_name_check check (kind = 'dm' or (name is not null and char_length(name) between 1 and 48))
);
create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index if not exists conversation_members_user_idx on public.conversation_members(user_id);
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  content text not null check (char_length(trim(content)) between 1 and 2000),
  created_at timestamptz not null default now(),
  edited_at timestamptz
);
create index if not exists messages_conversation_created_idx on public.messages(conversation_id, created_at desc);
alter table public.messages replica identity full;

create or replace function public.is_conversation_member(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.conversation_members cm
    where cm.conversation_id = p_conversation_id and cm.user_id = (select auth.uid()));
$$;
create or replace function public.is_conversation_creator(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.conversations c
    where c.id = p_conversation_id and c.created_by = (select auth.uid()));
$$;
revoke all on function public.is_conversation_member(uuid) from public, anon;
revoke all on function public.is_conversation_creator(uuid) from public, anon;
grant execute on function public.is_conversation_member(uuid) to authenticated;
grant execute on function public.is_conversation_creator(uuid) to authenticated;

create or replace function public.handle_kry_tex_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare chosen_username text;
begin
  chosen_username := lower(coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1)));
  if chosen_username !~ '^[a-z0-9_]{3,24}$' then
    chosen_username := 'user_' || left(replace(new.id::text, '-', ''), 19);
  end if;
  insert into public.profiles (id, username, display_name)
  values (new.id, chosen_username,
    left(coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), chosen_username), 32))
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function public.handle_kry_tex_new_user() from public, anon, authenticated;
drop trigger if exists on_kry_tex_auth_user_created on auth.users;
create trigger on_kry_tex_auth_user_created after insert on auth.users
for each row execute procedure public.handle_kry_tex_new_user();

alter table public.profiles enable row level security;
alter table public.friendships enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;

create policy "Kry-Tex profiles visible to signed-in users"
on public.profiles for select to authenticated using (true);
create policy "Kry-Tex users update own profile"
on public.profiles for update to authenticated
using ((select auth.uid()) = id) with check ((select auth.uid()) = id);
create policy "Kry-Tex users read their friend requests"
on public.friendships for select to authenticated
using ((select auth.uid()) = requester_id or (select auth.uid()) = addressee_id);
create policy "Kry-Tex users send friend requests"
on public.friendships for insert to authenticated
with check ((select auth.uid()) = requester_id and status = 'pending');
create policy "Kry-Tex recipients respond to friend requests"
on public.friendships for update to authenticated
using ((select auth.uid()) = addressee_id and status = 'pending')
with check ((select auth.uid()) = addressee_id and status in ('accepted', 'declined'));

create policy "Kry-Tex members read their conversations"
on public.conversations for select to authenticated
using (public.is_conversation_member(id) or created_by = (select auth.uid()));
create policy "Kry-Tex users create conversations"
on public.conversations for insert to authenticated
with check (created_by = (select auth.uid()));
create policy "Kry-Tex members read conversation membership"
on public.conversation_members for select to authenticated
using (public.is_conversation_member(conversation_id));
create policy "Kry-Tex conversation creator adds members"
on public.conversation_members for insert to authenticated
with check (public.is_conversation_creator(conversation_id));
create policy "Kry-Tex users can leave conversations"
on public.conversation_members for delete to authenticated
using (user_id = (select auth.uid()) or public.is_conversation_creator(conversation_id));
create policy "Kry-Tex members read messages"
on public.messages for select to authenticated
using (public.is_conversation_member(conversation_id));
create policy "Kry-Tex members send their own messages"
on public.messages for insert to authenticated
with check (user_id = (select auth.uid()) and public.is_conversation_member(conversation_id));
create policy "Kry-Tex users edit their own messages"
on public.messages for update to authenticated
using (user_id = (select auth.uid()) and public.is_conversation_member(conversation_id))
with check (user_id = (select auth.uid()) and public.is_conversation_member(conversation_id));
create policy "Kry-Tex users delete their own messages"
on public.messages for delete to authenticated
using (user_id = (select auth.uid()) and public.is_conversation_member(conversation_id));

revoke all on public.profiles, public.friendships, public.conversations,
  public.conversation_members, public.messages from anon;
grant select, update on public.profiles to authenticated;
grant select, insert on public.friendships to authenticated;
revoke update on public.friendships from authenticated;
grant update(status) on public.friendships to authenticated;
grant select, insert on public.conversations to authenticated;
grant select, insert, delete on public.conversation_members to authenticated;
grant select, insert, update, delete on public.messages to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.messages;
  alter publication supabase_realtime add table public.friendships;
exception when duplicate_object then null;
end;
$$;
