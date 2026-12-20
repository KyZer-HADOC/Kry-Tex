-- Restrict Kry Tex Realtime private channels to signed-in users and conversation/friend members.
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
