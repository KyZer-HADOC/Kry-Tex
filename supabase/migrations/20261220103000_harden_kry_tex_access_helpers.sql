-- Move access-check helpers out of the exposed public API schema.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.is_conversation_member(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = p_conversation_id
      and cm.user_id = (select auth.uid())
  );
$$;
create or replace function private.is_conversation_creator(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = ''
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

drop policy if exists "Kry-Tex members read their conversations" on public.conversations;
create policy "Kry-Tex members read their conversations"
on public.conversations for select to authenticated
using (private.is_conversation_member(id) or created_by = (select auth.uid()));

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

drop function if exists public.is_conversation_member(uuid);
drop function if exists public.is_conversation_creator(uuid);
create index if not exists conversations_created_by_idx on public.conversations(created_by);
create index if not exists messages_user_id_idx on public.messages(user_id);
