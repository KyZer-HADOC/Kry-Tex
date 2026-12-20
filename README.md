# Kry Tex

Kry Tex is a small Windows desktop app for private text chat and voice with friends. It uses Electron for the Windows app, Supabase Auth/Postgres/Realtime for shared accounts and messages, and WebRTC peer-to-peer audio for voice rooms and direct calls.

## Features

- Email/password sign-up and login with a username
- Friend requests and accepted-friend list
- One-to-one and group text conversations
- Live messages, message edit/delete, typing indicators and unread counts
- Online/offline friend presence
- General and Lounge voice rooms, plus direct voice calls
- Microphone mute and deafen controls
- Windows notifications and an installable NSIS setup package

## Supabase setup

1. This repository is configured for a dedicated Kry Tex Supabase project, separate from the KyZer-HADOC main website.
2. Apply the migrations in timestamp order: core schema, hardened access helpers, then private Realtime authorization.
3. Email/password authentication is used. Configure email confirmation in Supabase Auth as needed.
4. The desktop client contains only the project URL and publishable key. Never put a service-role or secret key in this app.

All app tables have Row Level Security enabled. The migration does not modify the main website project.

## Development

Requires Node.js 22 or newer.

```bash
npm install
npm run dev
```

Run the desktop shell:

```bash
npm start
```

Build Windows installer:

```bash
npm run dist:win
```

The NSIS setup file is written into `release/`.

## Private Realtime channels\n\nPresence, typing, call invitations and voice-room channels are private and controlled by RLS policies on `realtime.messages`. Keep the Supabase Realtime private-channel authorization enabled; do not make the app channels public.\n\n## Voice limitation

Voice uses Supabase Realtime Presence/Broadcast for room membership and WebRTC signaling. Audio is peer-to-peer using public STUN servers; no TURN relay is configured. Small rooms are recommended. Some restrictive NATs/firewalls may prevent peer-to-peer calls from connecting.
