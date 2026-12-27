import { supabase, isSupabaseConfigured } from './supabase.js';
import { Voice } from './voice.js';
import { invoke } from '@tauri-apps/api/core';
import './style.css';

const $ = (selector, parent = document) => parent.querySelector(selector);
const root = $('#app');
const PROMO_CODE = 'KryTex-6514';
const PROMO_GEMS = 300;
const state = {
  user: null, profile: null, friends: [], incoming: [], outgoing: [],
  conversations: [], members: {}, profiles: {}, online: {}, messages: [],
  activeConversation: null, unread: {}, voiceUsers: [], muted: false, deafened: false,
  micLevel: 0, voicePeerCount: 0,
  messageChannel: null, typingChannel: null, presenceChannel: null,
  inviteChannel: null, friendshipChannel: null, typingUsers: {}, voice: null
};

const glyph = {
  people: '♧', phone: '☎', logout: '↪', edit: '✎', trash: '⌫', send: '➤', close: '×'
};

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (key === 'class') node.className = value;
    else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (value !== null && value !== undefined) node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}
function initials(name = '?') { return String(name).trim().slice(0, 1).toUpperCase() || '?'; }
function avatar(profile, size = 36, showStatus = false) {
  const wrap = el('span', { class: `avatar-wrap ${showStatus ? (state.online[profile?.id] ? 'is-online' : 'is-offline') : ''}`, style: { width: `${size}px`, height: `${size}px` } });
  if (profile?.avatar_url) wrap.append(el('img', { class: 'avatar', src: profile.avatar_url, alt: '' }));
  else wrap.append(el('span', { class: 'avatar avatar-fallback' }, initials(profile?.display_name || profile?.username)));
  return wrap;
}
function toast(message, action) {
  const item = el('div', { class: 'toast' }, el('span', { class: 'toast-message' }, message));
  if (action) item.append(el('button', { class: 'toast-action', onclick: () => { action.run(); item.remove(); } }, action.label));
  $('#toasts').append(item);
  setTimeout(() => item.remove(), action ? 16000 : 4200);
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    try { new Notification('Kry Tex', { body: message }); } catch {}
  }
}
function errorText(error) {
  const message = error?.message || String(error || 'Something went wrong.');
  if (/Invalid login credentials/i.test(message)) return 'Email or password is incorrect.';
  if (/email not confirmed|email_not_confirmed/i.test(message)) return 'Please confirm your email first. Open the confirmation email, click Confirm email, then return to this Kry Tex app and log in here.';
  if (/User already registered/i.test(message)) return 'That email already has an account. Try logging in.';
  if (/duplicate key|unique constraint/i.test(message)) return 'That username is already taken.';
  if (/failed to fetch|fetch failed|networkerror|load failed/i.test(message)) return 'Could not reach the Kry Tex server. Check your internet connection and try again.';
  return message;
}

// Authentication
function renderAuth(mode = 'login', notice = null) {
  const email = el('input', { type: 'email', placeholder: 'Email address', autocomplete: 'email', required: true });
  email.value = notice?.email || '';
  const username = el('input', { type: 'text', placeholder: 'Username (3–24 characters)', autocomplete: 'username', maxlength: 24 });
  const password = el('input', { type: 'password', placeholder: 'Password (at least 8 characters)', autocomplete: mode === 'login' ? 'current-password' : 'new-password' });
  const error = el('p', { class: notice?.message ? 'auth-success' : 'auth-error', role: 'alert' }, notice?.message || '');
  const submit = el('button', { class: 'primary-button wide', onclick: submitAuth });
  const switcher = el('button', { class: 'text-button', onclick: () => renderAuth(mode === 'login' ? 'register' : 'login') });
  const status = el('p', { class: 'auth-hint' }, 'A small place to chat and talk with friends.');
  const guide = el('div', { class: 'auth-guide' },
    mode === 'login'
      ? 'This is the Kry Tex app login. If you just confirmed your email in a browser, come back here and sign in with the same email and password. You do not need to use a website.'
      : 'After creating your account, open the confirmation email and click Confirm email. The browser page is only for verification — return to this Kry Tex app to log in.'
  );
  function paint() {
    username.hidden = mode === 'login';
    submit.textContent = mode === 'login' ? 'Log in to Kry Tex' : 'Create account';
    switcher.textContent = mode === 'login' ? 'New to Kry Tex? Create an account' : 'Already have an account? Log in';
    status.textContent = mode === 'login' ? 'Welcome back. Your conversations are waiting.' : 'Choose a username your friends can find.';
    guide.textContent = mode === 'login'
      ? 'This is the Kry Tex app login. If you just confirmed your email in a browser, come back here and sign in with the same email and password. You do not need to use a website.'
      : 'After creating your account, open the confirmation email and click Confirm email. The browser page is only for verification — return to this Kry Tex app to log in.';
  }
  async function submitAuth() {
    error.textContent = '';
    error.className = 'auth-error';
    const mail = email.value.trim().toLowerCase();
    const pass = password.value;
    const name = username.value.trim().toLowerCase();
    if (!mail || !pass || (mode === 'register' && !/^[a-z0-9_]{3,24}$/.test(name))) {
      error.textContent = mode === 'register'
        ? 'Enter a valid email, password and username (3–24 letters, numbers or underscores).'
        : 'Enter your email and password.';
      return;
    }
    if (mode === 'register' && pass.length < 8) { error.textContent = 'Password must contain at least 8 characters.'; return; }
    submit.disabled = true; submit.textContent = 'Please wait…';
    try {
      if (mode === 'login') {
        const { error: authError } = await supabase.auth.signInWithPassword({ email: mail, password: pass });
        if (authError) throw authError;
        await boot();
      } else {
        const { data, error: authError } = await supabase.auth.signUp({
          email: mail, password: pass,
          options: { data: { username: name, display_name: name } }
        });
        if (authError) throw authError;
        if (!data.session) {
          renderAuth('login', {
            email: mail,
            message: 'Your account has been created. 1) Open the confirmation email and click Confirm email. 2) When the browser says your email is confirmed, return to this Kry Tex app. 3) Enter your email and password here and click Log in to Kry Tex. Check Spam/Junk if the email is missing.'
          });
        } else await boot();
      }
    } catch (err) {
      error.textContent = errorText(err);
      error.className = 'auth-error';
      submit.disabled = false;
      submit.textContent = mode === 'login' ? 'Log in to Kry Tex' : 'Create account';
    }
  }
  password.addEventListener('keydown', event => { if (event.key === 'Enter') submitAuth(); });
  paint();
  root.replaceChildren(el('div', { class: 'auth-screen' },
    el('div', { class: 'auth-card' },
      el('div', { class: 'brand-mark' }, 'K'),
      el('div', { class: 'brand-title' }, 'Kry Tex'),
      el('h1', { class: 'auth-title' }, mode === 'login' ? 'Welcome back' : 'Create your account'),
      status, guide, promoInlineCard(), username, email, password, error, submit, switcher, promoButton(),
      el('p', { class: 'auth-footer' }, 'Private chats. Clear voices. Nothing extra.')
    )
  ));
}
// Supabase data
async function loadProfile() {
  const columns = 'id, username, display_name, avatar_url';
  const { data, error } = await supabase.from('profiles')
    .select(columns).eq('id', state.user.id).maybeSingle();
  if (error) throw error;
  if (data) {
    state.profile = data;
    return;
  }

  // This Supabase project is shared with the YT uploader. Create a Kry Tex profile
  // only when this user actually opens Kry Tex; do not use a global auth trigger.
  const metadata = state.user.user_metadata || {};
  const rawName = metadata.username || state.user.email?.split('@')[0] || '';
  let username = String(rawName).toLowerCase()
    .replace(/[^a-z0-9_]/g, '_').replace(/_+/g, '_').slice(0, 24);
  if (!/^[a-z0-9_]{3,24}$/.test(username)) {
    username = 'user_' + state.user.id.replace(/-/g, '').slice(0, 12);
  }
  const displayName = String(metadata.display_name || metadata.username || username).trim().slice(0, 32) || username;
  let created = await supabase.from('profiles')
    .insert({ id: state.user.id, username, display_name: displayName })
    .select(columns).single();

  if (created.error?.code === '23505') {
    // Handle a username collision without exposing the user's email address.
    const suffix = state.user.id.replace(/-/g, '').slice(0, 6).toLowerCase();
    const uniqueUsername = username.slice(0, 17) + '_' + suffix;
    created = await supabase.from('profiles')
      .insert({ id: state.user.id, username: uniqueUsername, display_name: displayName })
      .select(columns).single();
  }

  if (created.error) {
    // Another app instance may have created the profile at the same time.
    const existing = await supabase.from('profiles')
      .select(columns).eq('id', state.user.id).maybeSingle();
    if (existing.error || !existing.data) throw created.error;
    state.profile = existing.data;
    return;
  }
  state.profile = created.data;
}
async function loadFriends() {
  const [sent, received] = await Promise.all([
    supabase.from('friendships').select('id, requester_id, addressee_id, status').eq('requester_id', state.user.id),
    supabase.from('friendships').select('id, requester_id, addressee_id, status').eq('addressee_id', state.user.id)
  ]);
  if (sent.error) throw sent.error;
  if (received.error) throw received.error;
  const rows = [...(sent.data || []), ...(received.data || [])];
  state.friends = [...new Set(rows.filter(row => row.status === 'accepted').map(row => row.requester_id === state.user.id ? row.addressee_id : row.requester_id))];
  state.incoming = rows.filter(row => row.status === 'pending' && row.addressee_id === state.user.id);
  state.outgoing = rows.filter(row => row.status === 'pending' && row.requester_id === state.user.id);
  const ids = [...new Set([...state.friends, ...state.incoming.map(row => row.requester_id), ...state.outgoing.map(row => row.addressee_id)])];
  if (ids.length) {
    const { data, error } = await supabase.from('profiles').select('id, username, display_name, avatar_url').in('id', ids);
    if (error) throw error;
    for (const person of data || []) state.profiles[person.id] = person;
  }
}
async function loadConversations() {
  const { data: ownRows, error: ownError } = await supabase.from('conversation_members')
    .select('conversation_id').eq('user_id', state.user.id);
  if (ownError) throw ownError;
  const ids = (ownRows || []).map(row => row.conversation_id);
  if (!ids.length) { state.conversations = []; state.members = {}; return; }
  const [conversations, members] = await Promise.all([
    supabase.from('conversations').select('id, kind, name, created_by, created_at').in('id', ids).order('created_at', { ascending: false }),
    supabase.from('conversation_members').select('conversation_id, user_id').in('conversation_id', ids)
  ]);
  if (conversations.error) throw conversations.error;
  if (members.error) throw members.error;
  state.conversations = conversations.data || [];
  state.members = {};
  const userIds = new Set();
  for (const row of members.data || []) {
    (state.members[row.conversation_id] ||= []).push(row.user_id);
    userIds.add(row.user_id);
  }
  if (userIds.size) {
    const { data, error } = await supabase.from('profiles').select('id, username, display_name, avatar_url').in('id', [...userIds]);
    if (error) throw error;
    for (const person of data || []) state.profiles[person.id] = person;
  }
}
async function refreshAll() {
  await Promise.all([loadFriends(), loadConversations()]);
  renderSidebar(); renderMain();
}

// Realtime presence and calling
async function connectPresence() {
  state.presenceChannel = supabase.channel('krytex-online', {
    config: { private: true, presence: { key: state.user.id }, broadcast: { self: false } }
  });
  state.presenceChannel.on('presence', { event: 'sync' }, syncOnline)
    .on('presence', { event: 'join' }, syncOnline)
    .on('presence', { event: 'leave' }, syncOnline);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Could not connect to online presence.')), 12000);
    state.presenceChannel.subscribe(async status => {
      if (status === 'SUBSCRIBED') {
        const { error } = await state.presenceChannel.track({ id: state.user.id, username: state.profile.username });
        clearTimeout(timer);
        if (error) reject(error); else resolve();
      } else if (['CHANNEL_ERROR', 'TIMED_OUT'].includes(status)) {
        clearTimeout(timer); reject(new Error('Could not connect to online presence.'));
      }
    });
  });
}
function syncOnline() {
  const presence = state.presenceChannel?.presenceState() || {};
  const next = {};
  for (const entries of Object.values(presence)) {
    const item = entries?.[entries.length - 1];
    if (item?.id) next[item.id] = true;
  }
  state.online = next;
  renderSidebar();
  if (state.activeConversation === null) renderMain();
}
async function connectFriendUpdates() {
  state.friendshipChannel = supabase.channel(`krytex-friendships-${state.user.id}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships', filter: `requester_id=eq.${state.user.id}` }, async payload => {
      if (payload.eventType === 'UPDATE' && payload.new?.status === 'accepted') toast('Your friend request was accepted.');
      await refreshAll();
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships', filter: `addressee_id=eq.${state.user.id}` }, async payload => {
      if (payload.eventType === 'INSERT') toast('You received a friend request.');
      await refreshAll();
    }).subscribe();
}
async function connectCallInvites() {
  state.inviteChannel = supabase.channel(`krytex-calls-${state.user.id}`, { config: { private: true, broadcast: { self: false } } });
  state.inviteChannel.on('broadcast', { event: 'invite' }, ({ payload }) => {
    if (!payload || payload.to !== state.user.id) return;
    const caller = state.profiles[payload.from] || { username: payload.username || 'A friend' };
    toast(`${caller.display_name || caller.username} is calling you`, {
      label: 'Join call', run: () => joinVoice(payload.room)
    });
  });
  await state.inviteChannel.subscribe();
}
async function inviteToCall(friendId, conversationId) {
  const friend = state.profiles[friendId];
  const room = `call-${conversationId}`;
  const outgoing = supabase.channel(`krytex-calls-${friendId}`, { config: { private: true, broadcast: { self: false } } });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Could not start the call invitation.')), 10000);
    outgoing.subscribe(status => {
      if (status === 'SUBSCRIBED') { clearTimeout(timer); resolve(); }
      if (['CHANNEL_ERROR', 'TIMED_OUT'].includes(status)) { clearTimeout(timer); reject(new Error('Could not start the call invitation.')); }
    });
  });
  await outgoing.send({ type: 'broadcast', event: 'invite', payload: {
    to: friendId, from: state.user.id, username: state.profile.username, room
  }});
  await supabase.removeChannel(outgoing);
  toast(`Calling ${friend?.display_name || friend?.username || 'friend'}…`);
  await joinVoice(room);
}

// Desktop shell
function renderShell() {
  root.replaceChildren();
  const shell = el('div', { class: 'desktop-app' });
  const layout = el('div', { class: 'app-layout' });
  state.sidebar = el('aside', { class: 'sidebar' });
  const main = el('main', { class: 'main-panel' });
  state.mainHeader = el('header', { class: 'main-header' });
  state.mainContent = el('section', { class: 'main-content' });
  state.mainFooter = el('footer', { class: 'main-footer' });
  main.append(state.mainHeader, state.mainContent, state.mainFooter);
  layout.append(state.sidebar, main);
  shell.append(layout);
  root.append(shell);
  renderSidebar(); renderMain();
}
function conversationTitle(conversation) {
  const members = state.members[conversation.id] || [];
  if (conversation.kind === 'dm') {
    const other = members.find(id => id !== state.user.id);
    const person = state.profiles[other];
    return person?.display_name || person?.username || 'Direct message';
  }
  return conversation.name || 'Group chat';
}
function promoButton() {
  return el('button', {
    class: 'secondary-button small promo-button',
    type: 'button',
    title: 'View the Kry Tex Gems promo reward',
    onclick: renderPromoDialog
  }, '💎 Promo code');
}
function promoInlineCard() {
  const copyButton = el('button', {
    class: 'secondary-button small',
    type: 'button',
    onclick: async () => {
      try { await copyPromoCode(); toast('Kry Tex promo code copied.'); }
      catch { toast('Could not copy the code. Select it and copy manually.'); }
    }
  }, 'Copy code');
  const shopButton = el('button', {
    class: 'primary-button small',
    type: 'button',
    onclick: async () => {
      try {
        await invoke('open_gems_shop');
        toast('Gems Shop opened in your browser.');
      } catch (error) {
        toast('Could not open the Gems Shop: ' + (error?.message || error));
      }
    }
  }, 'Open Gems Shop');
  return el('section', { class: 'promo-inline-card', 'aria-label': 'Kry Tex promo code' },
    el('div', { class: 'promo-inline-info' },
      el('small', { class: 'promo-inline-eyebrow' }, 'KYZER GEMS REWARD'),
      el('strong', { class: 'promo-inline-reward' }, '300 Gems'),
      el('span', { class: 'promo-inline-code' }, PROMO_CODE)
    ),
    el('div', { class: 'promo-inline-actions' }, copyButton, shopButton)
  );
}
function navButton(label, glyphText, active, action, badgeCount = 0) {
  return el('button', { class: `nav-item ${active ? 'active' : ''}`, onclick: action },
    el('span', { class: 'nav-glyph' }, glyphText), el('span', { class: 'nav-label' }, label),
    badgeCount ? el('span', { class: 'nav-badge' }, badgeCount) : null
  );
}
function renderSidebar() {
  if (!state.sidebar || !state.profile) return;
  const chats = state.conversations.map(conversation => {
    const id = conversation.id;
    const memberIds = state.members[id] || [];
    const other = memberIds.find(memberId => memberId !== state.user.id);
    const person = conversation.kind === 'dm' ? state.profiles[other] : null;
    return el('button', { class: `chat-nav ${state.activeConversation === id ? 'selected' : ''}`, onclick: () => openConversation(id) },
      el('span', { class: 'chat-nav-icon' }, conversation.kind === 'dm' ? avatar(person, 28, true) : '#'),
      el('span', { class: 'chat-nav-title' }, conversationTitle(conversation)),
      state.unread[id] ? el('span', { class: 'nav-badge' }, state.unread[id]) : null
    );
  });
  const voiceRoom = (id, label) => {
    const inRoom = state.voice?.room === id;
    return el('button', { class: `voice-nav ${inRoom ? 'selected' : ''}`, onclick: () => inRoom ? leaveVoice() : joinVoice(id) },
      el('span', {}, '◖'), el('span', { class: 'voice-nav-label' }, label), el('small', {}, inRoom ? 'Leave' : 'Join')
    );
  };
  const participants = state.voiceUsers.map(person => el('div', { class: 'voice-person' },
    avatar({ username: person.username, display_name: person.username, avatar_url: person.avatar_url }, 24),
    el('span', {}, person.username),
    el('small', {}, person.deafened ? 'Deafened' : person.muted ? 'Muted' : '')
  ));
  const profileCard = el('div', { class: 'profile-card' },
    avatar(state.profile, 36),
    el('span', { class: 'profile-copy' }, el('b', {}, state.profile.display_name || state.profile.username), el('small', {}, `@${state.profile.username}`)),
    el('button', { class: 'profile-action', title: 'Log out', onclick: logout }, glyph.logout)
  );
  state.sidebar.replaceChildren(
    el('div', { class: 'sidebar-brand' }, el('span', { class: 'brand-symbol' }, 'K'), el('span', {}, 'Kry Tex')),
    navButton('Friends', glyph.people, state.activeConversation === null, () => openConversation(null), state.incoming.length),
    el('div', { class: 'sidebar-scroll' },
      el('div', { class: 'section-heading' }, 'DIRECT MESSAGES', el('button', { class: 'tiny-add', title: 'Start a group chat', onclick: renderGroupDialog }, '+')),
      ...(chats.length ? chats : [el('p', { class: 'empty-side' }, 'Your chats will appear here.')]),
      el('div', { class: 'section-heading voice-heading' }, 'VOICE ROOMS'),
      voiceRoom('general', 'General'), voiceRoom('lounge', 'Lounge'),
      state.voice?.room ? el('div', { class: 'voice-participants' }, ...participants) : null
    ),
    state.voice?.room ? el('div', { class: 'voice-control-card' },
      el('div', { class: 'voice-connected' }, el('span', { class: 'live-dot' }), el('b', {}, state.voice.room.startsWith('call-') ? 'Voice call' : 'Voice connected')),
      el('div', { class: 'mic-meter-row' },
        el('small', {}, 'MIC INPUT'),
        el('div', { class: 'mic-meter' }, el('span', { style: { width: `${state.micLevel}%` } })),
        el('b', {}, `${state.micLevel}%`)
      ),
      el('p', { class: 'mic-meter-help' }, state.muted ? 'Microphone muted' : state.micLevel >= 8 ? 'Microphone is picking up sound' : 'Speak to test your microphone'),
      el('p', { class: 'voice-link-status' },
        state.voicePeerCount > 0
          ? `Audio connected with ${state.voicePeerCount} ${state.voicePeerCount === 1 ? 'person' : 'people'}.`
          : state.voiceUsers.length
            ? 'Someone is here. Connecting the audio link…'
            : 'Waiting for someone to join. Both people must join this room.'
      ),
      el('div', { class: 'voice-buttons' },
        el('button', { class: state.muted ? 'control-active' : '', title: state.muted ? 'Unmute' : 'Mute', onclick: toggleMute }, state.muted ? 'Mic off' : 'Mic on'),
        el('button', { class: state.deafened ? 'control-active' : '', title: state.deafened ? 'Undeafen' : 'Deafen', onclick: toggleDeafen }, state.deafened ? 'Deafened' : 'Deafen'),
        el('button', { class: 'leave-button', title: 'Leave voice', onclick: leaveVoice }, 'Leave')
      )
    ) : null,
    profileCard
  );
}
function renderMain() {
  if (!state.mainHeader || !state.profile) return;
  if (state.activeConversation === null) {
    state.mainHeader.replaceChildren(
      el('div', { class: 'header-title' }, el('span', { class: 'header-icon' }, '♧'),
        el('div', {}, el('h2', {}, 'Friends'), el('small', {}, 'Find people and start a conversation'))),
      el('div', { class: 'header-actions' },
        el('button', { class: 'primary-button small', onclick: renderAddFriendDialog }, '+ Add friend'),
        el('button', { class: 'secondary-button small', onclick: renderGroupDialog }, 'New group'),
        promoButton())
    );
    state.mainContent.className = 'main-content friends-content';
    renderFriendsPage(); state.mainFooter.replaceChildren();
    return;
  }
  const conversation = state.conversations.find(item => item.id === state.activeConversation);
  if (!conversation) { state.activeConversation = null; renderMain(); return; }
  const members = state.members[conversation.id] || [];
  const otherId = members.find(id => id !== state.user.id);
  const other = state.profiles[otherId];
  const direct = conversation.kind === 'dm';
  state.mainHeader.replaceChildren(
    el('div', { class: 'header-title' }, direct ? avatar(other, 38, true) : el('span', { class: 'header-icon' }, '#'),
      el('div', {}, el('h2', {}, conversationTitle(conversation)),
        el('small', {}, direct ? (state.online[otherId] ? 'Online now' : 'Direct message') : `${members.length} members`))),
    el('div', { class: 'header-actions' }, direct ? el('button', {
      class: 'icon-button call-button', title: 'Start voice call', onclick: () => inviteToCall(otherId, conversation.id)
    }, glyph.phone) : null, promoButton())
  );
  state.mainContent.className = 'main-content chat-content';
  renderMessages(); renderComposer();
}
function renderFriendsPage() {
  const online = state.friends.filter(id => state.online[id]);
  const offline = state.friends.filter(id => !state.online[id]);
  const rowsFor = ids => ids.map(id => {
    const person = state.profiles[id];
    return el('div', { class: 'person-row' }, avatar(person, 42, true),
      el('div', { class: 'person-info' }, el('b', {}, person?.display_name || person?.username), el('small', {}, `@${person?.username || 'friend'}`)),
      el('div', { class: 'person-actions' },
        el('button', { class: 'secondary-button small', onclick: () => openDm(id) }, 'Message'),
        el('button', { class: 'icon-button', title: 'Voice call', onclick: async () => { const conv = await ensureDm(id); if (conv) await inviteToCall(id, conv.id); } }, glyph.phone)
      )
    );
  });
  const incoming = state.incoming.map(request => {
    const person = state.profiles[request.requester_id];
    return el('div', { class: 'person-row request-row' }, avatar(person, 42),
      el('div', { class: 'person-info' }, el('b', {}, person?.display_name || person?.username), el('small', {}, `@${person?.username || 'user'} wants to connect`)),
      el('button', { class: 'primary-button small', onclick: () => acceptFriend(request.id) }, 'Accept')
    );
  });
  const outgoing = state.outgoing.map(request => {
    const person = state.profiles[request.addressee_id];
    return el('div', { class: 'person-row request-row' }, avatar(person, 42),
      el('div', { class: 'person-info' }, el('b', {}, person?.display_name || person?.username), el('small', {}, 'Request sent')),
      el('span', { class: 'pending-label' }, 'Pending')
    );
  });
  state.mainContent.replaceChildren(el('div', { class: 'friends-overview' },
    el('div', { class: 'welcome-panel' },
      el('div', { class: 'welcome-copy' }, el('span', { class: 'eyebrow' }, 'YOUR SPACE'),
        el('h1', {}, `Hey, ${state.profile.display_name || state.profile.username}`),
        el('p', {}, 'Pick a friend, send a message, or jump into a voice room.')),
      el('div', { class: 'welcome-orbit' }, el('span', {}, 'K'))
    ),
    promoInlineCard(),
    state.incoming.length ? el('section', { class: 'people-section' },
      el('div', { class: 'section-title' }, el('h3', {}, 'Friend requests'), el('span', {}, state.incoming.length)), ...incoming) : null,
    state.outgoing.length ? el('section', { class: 'people-section' },
      el('div', { class: 'section-title' }, el('h3', {}, 'Sent requests')), ...outgoing) : null,
    el('section', { class: 'people-section' },
      el('div', { class: 'section-title' }, el('h3', {}, 'Online friends'), el('span', {}, online.length)),
      online.length ? rowsFor(online) : el('p', { class: 'empty-state' }, 'No friends online right now.')),
    el('section', { class: 'people-section' },
      el('div', { class: 'section-title' }, el('h3', {}, 'All friends'), el('span', {}, state.friends.length)),
      offline.length ? rowsFor(offline) : (!state.friends.length ? el('p', { class: 'empty-state' }, 'Add a friend by their Kry Tex username to start chatting.') : null))
  ));
}
function renderMessages() {
  if (!state.mainContent || state.activeConversation === null) return;
  const list = el('div', { class: 'message-list', id: 'message-list' });
  if (!state.messages.length) {
    list.append(el('div', { class: 'chat-empty' }, el('div', { class: 'empty-chat-mark' }, 'K'),
      el('h3', {}, 'This is the beginning'), el('p', {}, 'Send a message to get the conversation going.')));
  } else for (const message of state.messages) list.append(messageElement(message));
  const typing = Object.values(state.typingUsers).filter(item => Date.now() - item.at < 4500);
  if (typing.length) list.append(el('div', { class: 'typing-line' },
    `${typing.map(item => item.username).join(', ')} ${typing.length > 1 ? 'are' : 'is'} typing…`));
  state.mainContent.replaceChildren(list);
  requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; });
}
function messageElement(message) {
  const person = state.profiles[message.user_id] || (message.user_id === state.user.id ? state.profile : { username: 'User' });
  const own = message.user_id === state.user.id;
  const time = new Date(message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const actions = own ? el('div', { class: 'message-actions' },
    el('button', { title: 'Edit message', onclick: () => editMessage(message) }, glyph.edit),
    el('button', { title: 'Delete message', onclick: () => deleteMessage(message.id) }, glyph.trash)
  ) : null;
  return el('article', { class: `message ${own ? 'own-message' : ''}` }, avatar(person, 34),
    el('div', { class: 'message-body' },
      el('div', { class: 'message-meta' }, el('b', {}, person.display_name || person.username), el('time', {}, time),
        message.edited_at ? el('i', {}, 'edited') : null),
      el('p', { class: 'message-text' }, message.content), actions
    )
  );
}
function renderComposer() {
  const input = el('input', { type: 'text', placeholder: 'Write a message…', maxlength: 2000, autocomplete: 'off' });
  let lastTyping = 0;
  input.addEventListener('input', () => {
    if (Date.now() - lastTyping > 1500) {
      lastTyping = Date.now();
      state.typingChannel?.send({ type: 'broadcast', event: 'typing', payload: { id: state.user.id, username: state.profile.username } });
    }
  });
  const form = el('form', { class: 'composer', onsubmit: event => { event.preventDefault(); sendMessage(input); } },
    input, el('button', { class: 'send-button', type: 'submit', title: 'Send message' }, glyph.send)
  );
  state.mainFooter.replaceChildren(form);
  input.focus();
}

// Conversations and messages
async function ensureDm(friendId) {
  const { data: ownRows, error: ownError } = await supabase.from('conversation_members')
    .select('conversation_id').eq('user_id', state.user.id);
  if (ownError) { toast(errorText(ownError)); return null; }
  const ids = (ownRows || []).map(row => row.conversation_id);
  if (ids.length) {
    const { data } = await supabase.from('conversations').select('id, kind').eq('kind', 'dm').in('id', ids);
    if (data?.length) {
      const { data: rows } = await supabase.from('conversation_members').select('conversation_id, user_id').in('conversation_id', data.map(row => row.id));
      const existing = data.find(conversation => {
        const group = (rows || []).filter(row => row.conversation_id === conversation.id).map(row => row.user_id);
        return group.length === 2 && group.includes(friendId) && group.includes(state.user.id);
      });
      if (existing) return existing;
    }
  }
  const { data: conversation, error: createError } = await supabase.from('conversations')
    .insert({ kind: 'dm', created_by: state.user.id }).select('id, kind, name, created_by, created_at').single();
  if (createError) { toast(errorText(createError)); return null; }
  const { error: addError } = await supabase.from('conversation_members').insert([
    { conversation_id: conversation.id, user_id: state.user.id },
    { conversation_id: conversation.id, user_id: friendId }
  ]);
  if (addError) { toast(errorText(addError)); return null; }
  await loadConversations();
  return conversation;
}
async function openDm(friendId) {
  const conversation = await ensureDm(friendId);
  if (conversation) await openConversation(conversation.id);
}
async function openConversation(id) {
  state.activeConversation = id;
  state.unread[id || ''] = 0;
  if (state.messageChannel) { await supabase.removeChannel(state.messageChannel); state.messageChannel = null; }
  if (state.typingChannel) { await supabase.removeChannel(state.typingChannel); state.typingChannel = null; }
  state.messages = []; state.typingUsers = {};
  renderSidebar(); renderMain();
  if (!id) return;
  const { data, error } = await supabase.from('messages')
    .select('id, conversation_id, user_id, content, created_at, edited_at')
    .eq('conversation_id', id).order('created_at', { ascending: true }).limit(100);
  if (error) { toast(errorText(error)); return; }
  if (state.activeConversation !== id) return;
  state.messages = data || [];
  state.messageChannel = supabase.channel(`messages-${id}`, { config: { private: true } })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'messages', filter: `conversation_id=eq.${id}` }, handleMessageChange)
    .subscribe();
  state.typingChannel = supabase.channel(`typing-${id}`, { config: { private: true, broadcast: { self: false } } })
    .on('broadcast', { event: 'typing' }, ({ payload }) => {
      if (payload?.id && payload.id !== state.user.id) {
        state.typingUsers[payload.id] = { username: payload.username || 'Someone', at: Date.now() };
        renderMessages();
        setTimeout(() => { if (state.activeConversation === id) renderMessages(); }, 4600);
      }
    }).subscribe();
  renderMessages();
}
function handleMessageChange(payload) {
  const conversationId = payload.new?.conversation_id || payload.old?.conversation_id;
  if (payload.eventType === 'INSERT') {
    const message = payload.new;
    if (!state.messages.some(item => item.id === message.id)) state.messages.push(message);
    if (message.user_id !== state.user.id &&
        (state.activeConversation !== message.conversation_id || document.hidden)) {
      state.unread[message.conversation_id] = (state.unread[message.conversation_id] || 0) + 1;
      const sender = state.profiles[message.user_id];
      toast(`${sender?.display_name || sender?.username || 'Friend'} sent a message`);
      renderSidebar();
    }
  } else if (payload.eventType === 'UPDATE') {
    state.messages = state.messages.map(item => item.id === payload.new.id ? payload.new : item);
  } else if (payload.eventType === 'DELETE') {
    state.messages = state.messages.filter(item => item.id !== payload.old.id);
  }
  if (state.activeConversation === conversationId) renderMessages();
}
async function sendMessage(input) {
  const content = input.value.trim();
  const conversationId = state.activeConversation;
  if (!content || !conversationId) return;
  input.value = '';
  const { error } = await supabase.from('messages').insert({ conversation_id: conversationId, user_id: state.user.id, content });
  if (error) { input.value = content; toast(errorText(error)); }
}
async function editMessage(message) {
  const value = window.prompt('Edit message', message.content);
  if (value === null || !value.trim() || value.trim() === message.content) return;
  const { error } = await supabase.from('messages').update({ content: value.trim(), edited_at: new Date().toISOString() }).eq('id', message.id);
  if (error) toast(errorText(error));
}
async function deleteMessage(id) {
  if (!window.confirm('Delete this message?')) return;
  const { error } = await supabase.from('messages').delete().eq('id', id);
  if (error) toast(errorText(error));
}

// Friends and group conversations
function showDialog(title, body, buttons = []) {
  const overlay = el('div', { class: 'dialog-overlay', onclick: event => { if (event.target === overlay) overlay.remove(); } });
  const card = el('div', { class: 'dialog-card' },
    el('div', { class: 'dialog-heading' }, el('h3', {}, title), el('button', { class: 'icon-button', onclick: () => overlay.remove() }, glyph.close)),
    body, el('div', { class: 'dialog-actions' }, ...buttons.map(button =>
      el('button', { class: button.primary ? 'primary-button' : 'secondary-button', onclick: async () => button.run(overlay) }, button.label)))
  );
  overlay.append(card); root.append(overlay); return overlay;
}
async function copyPromoCode() {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(PROMO_CODE);
      return;
    }
  } catch {
    // Fall back to the WebView clipboard command below.
  }
  const field = document.createElement('textarea');
  field.value = PROMO_CODE;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.append(field);
  field.select();
  const copied = document.execCommand('copy');
  field.remove();
  if (!copied) throw new Error('Clipboard access was denied.');
}
function renderPromoDialog() {
  const body = el('div', { class: 'dialog-body promo-dialog-body' },
    el('p', { class: 'dialog-help' }, 'A little reward for using Kry Tex. This code is reserved for the Kry Tex app.'),
    el('div', { class: 'promo-code-card' },
      el('small', {}, 'KRY TEX PROMO CODE'),
      el('strong', {}, PROMO_CODE),
      el('span', {}, `${PROMO_GEMS} Gems`)
    ),
    el('p', { class: 'dialog-help' }, 'Sign in to your KyZer account on the Gems Shop, then redeem this code.')
  );
  return showDialog('KyZer Gems reward', body, [
    {
      label: 'Copy code',
      run: async () => {
        try { await copyPromoCode(); toast('Kry Tex promo code copied.'); }
        catch { toast('Could not copy the code. Select it and copy manually.'); }
      }
    },
    {
      label: 'Open Gems Shop',
      primary: true,
      run: async overlay => {
        try {
          await invoke('open_gems_shop');
          toast('Gems Shop opened in your browser.');
          overlay.remove();
        } catch (error) {
          toast(`Could not open the Gems Shop: ${error?.message || error}`);
        }
      }
    }
  ]);
}
function renderAddFriendDialog() {
  const input = el('input', { placeholder: 'Search by username', maxlength: 24, autocomplete: 'off' });
  const results = el('div', { class: 'search-results' });
  let timer;
  const search = async () => {
    const query = input.value.trim().toLowerCase(); results.replaceChildren();
    if (query.length < 3) { results.append(el('p', { class: 'dialog-help' }, 'Type at least 3 characters.')); return; }
    const { data, error } = await supabase.from('profiles').select('id, username, display_name, avatar_url')
      .ilike('username', `${query}%`).neq('id', state.user.id).limit(8);
    if (error) { results.append(el('p', { class: 'auth-error' }, errorText(error))); return; }
    const unavailable = new Set([
      ...state.friends, ...state.outgoing.map(row => row.addressee_id), ...state.incoming.map(row => row.requester_id)
    ]);
    const available = (data || []).filter(person => !unavailable.has(person.id));
    if (!available.length) { results.append(el('p', { class: 'dialog-help' }, 'No new users found.')); return; }
    for (const person of available) {
      state.profiles[person.id] = person;
      results.append(el('div', { class: 'search-result' }, avatar(person, 36),
        el('div', { class: 'person-info' }, el('b', {}, person.display_name || person.username), el('small', {}, `@${person.username}`)),
        el('button', { class: 'primary-button small', onclick: () => sendFriendRequest(person.id) }, 'Add')
      ));
    }
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 250); });
  const overlay = showDialog('Add a friend', el('div', { class: 'dialog-body' },
    el('p', { class: 'dialog-help' }, 'Search for someone by their Kry Tex username.'), input, results));
  input.focus();
  return overlay;
}
async function sendFriendRequest(userId) {
  const incoming = state.incoming.find(row => row.requester_id === userId);
  if (incoming) { await acceptFriend(incoming.id); root.querySelector('.dialog-overlay')?.remove(); return; }
  const { error } = await supabase.from('friendships').insert({ requester_id: state.user.id, addressee_id: userId, status: 'pending' });
  if (error) { toast(errorText(error)); return; }
  toast('Friend request sent.');
  await loadFriends(); renderSidebar(); renderMain();
  root.querySelector('.dialog-overlay')?.remove();
}
async function acceptFriend(id) {
  const { error } = await supabase.from('friendships').update({ status: 'accepted' }).eq('id', id);
  if (error) { toast(errorText(error)); return; }
  await refreshAll(); toast('Friend added.');
}
function renderGroupDialog() {
  const name = el('input', { placeholder: 'Group name', maxlength: 48 });
  const selected = new Set();
  const people = el('div', { class: 'group-selection' });
  for (const id of state.friends) {
    const person = state.profiles[id];
    const checkbox = el('input', { type: 'checkbox' });
    checkbox.addEventListener('change', () => checkbox.checked ? selected.add(id) : selected.delete(id));
    people.append(el('label', { class: 'group-option' }, checkbox, avatar(person, 30),
      el('span', {}, person?.display_name || person?.username)));
  }
  if (!state.friends.length) people.append(el('p', { class: 'dialog-help' }, 'Add a friend before creating a group.'));
  showDialog('Create a group', el('div', { class: 'dialog-body' },
    el('p', { class: 'dialog-help' }, 'Choose at least two friends for a group chat.'), name, people),
    [{ label: 'Create group', primary: true, run: async overlay => {
      if (!name.value.trim() || selected.size < 2) { toast('Enter a group name and choose at least two friends.'); return; }
      const { data: conversation, error } = await supabase.from('conversations')
        .insert({ kind: 'group', name: name.value.trim(), created_by: state.user.id }).select('id').single();
      if (error) { toast(errorText(error)); return; }
      const { error: addError } = await supabase.from('conversation_members').insert(
        [state.user.id, ...selected].map(user_id => ({ conversation_id: conversation.id, user_id }))
      );
      if (addError) { toast(errorText(addError)); return; }
      overlay.remove(); await loadConversations(); await openConversation(conversation.id); toast('Group created.');
    }}]);
}

// Voice rooms and controls
async function joinVoice(room) {
  if (!state.voice || !state.user) return;
  const ok = await state.voice.join(room, {
    id: state.user.id, username: state.profile.username, avatar_url: state.profile.avatar_url
  });
  if (ok) {
    state.muted = false; state.deafened = false;
    renderSidebar();
    const relayStatus = state.voice.turnRelayAvailable ? 'Metered TURN relay is active.' : 'Direct STUN connection only; some networks may block voice.';
    toast(`Joined ${room.startsWith('call-') ? 'voice call' : `${room} voice room`}. ${relayStatus} Speak now and check the Mic Input meter.`);
  }
}
async function leaveVoice() {
  if (!state.voice?.room) return;
  await state.voice.leave();
  state.voiceUsers = []; state.muted = false; state.deafened = false;
  state.micLevel = 0; state.voicePeerCount = 0;
  renderSidebar(); toast('Left voice.');
}
function toggleMute() {
  state.muted = !state.muted;
  if (state.muted) state.deafened = false;
  state.voice?.setState(state.muted, state.deafened);
  renderSidebar();
}
function toggleDeafen() {
  state.deafened = !state.deafened;
  if (state.deafened) state.muted = true;
  else state.muted = false;
  state.voice?.setState(state.muted, state.deafened);
  renderSidebar();
}

// Lifecycle
async function logout() {
  if (state.voice?.room) await state.voice.leave();
  for (const key of ['messageChannel', 'typingChannel', 'presenceChannel', 'inviteChannel', 'friendshipChannel']) {
    if (state[key]) { try { await supabase.removeChannel(state[key]); } catch {} state[key] = null; }
  }
  await supabase.auth.signOut();
  state.micLevel = 0; state.voicePeerCount = 0;
  state.user = null; state.profile = null; state.friends = []; state.conversations = []; state.profiles = {};
  state.activeConversation = null;
  renderAuth('login');
}
async function boot() {
  const { data: sessionData, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!sessionData.session) { renderAuth('login'); return; }
  state.user = sessionData.session.user;
  state.activeConversation = null;
  await loadProfile();
  await refreshAll();
  state.voice = new Voice(supabase, (people, _local, metrics = {}) => {
    state.voiceUsers = people || [];
    if (Number.isFinite(metrics.micLevel)) state.micLevel = metrics.micLevel;
    if (Number.isFinite(metrics.peerCount)) state.voicePeerCount = metrics.peerCount;
    renderSidebar();
  }, message => toast(message));
  renderShell();
  await connectPresence();
  await connectFriendUpdates();
  await connectCallInvites();
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
}
async function init() {
  if (!isSupabaseConfigured || !supabase) {
    renderAuth('login');
    root.querySelector('.auth-card')?.append(el('p', { class: 'auth-error' },
      'Kry Tex is not connected to Supabase. Check the project URL and publishable key in src/supabase.js, then rebuild.'));
    root.querySelectorAll('input, button').forEach(item => { item.disabled = true; });
    return;
  }
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') { state.user = null; renderAuth('login'); }
    else if (event === 'TOKEN_REFRESHED' && session) state.user = session.user;
  });
  try { await boot(); } catch (error) { toast(errorText(error)); renderAuth('login'); }
}
init();
