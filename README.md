# Kry Tex

Kry Tex is a Windows desktop application for private text chat and voice with friends. It is packaged as an installable Windows `.exe`; it is not a hosted website. The application UI is bundled inside the desktop installer and opens in its own Windows window.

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

1. This repository is connected to a dedicated Kry Tex Supabase project, separate from the KyZer-HADOC main website.
2. The project database has the three migrations in `supabase/migrations/`. They are applied in timestamp order.
3. Email/password authentication is used. Configure email confirmation in Supabase Auth as needed.
4. The desktop client contains only the project URL and publishable key. Never put a service-role or secret key in this app.

All app tables have Row Level Security enabled. The database changes are isolated from the main website project.

## Development

Requires Node.js 22 or newer.

```bash
npm install
npm run dev
```

Build Windows installer:

```bash
npm run dist:win
```

The NSIS setup file is written into `release/`.

## Private Realtime channels

Presence, typing, call invitations and voice-room channels are private and controlled by RLS policies on `realtime.messages`. Keep Realtime private-channel authorization enabled; do not make the app channels public.

## Voice limitation

Voice uses Supabase Realtime Presence/Broadcast for room membership and WebRTC signaling. Audio is peer-to-peer using public STUN servers; no TURN relay is configured. Small rooms are recommended. Some restrictive NATs/firewalls may prevent peer-to-peer calls from connecting.
