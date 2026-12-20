# Kry Tex

Kry Tex is a **native Windows desktop application** for private text chat and voice with friends. It is built with Tauri 2 and displays locally packaged app files inside its own Windows window. It is not a website and is not hosted on the user's main site.

## Features

- Email/password sign-up and login with a username
- Friend requests and accepted-friend list
- One-to-one and group text conversations
- Live messages, message edit/delete, typing indicators and unread counts
- Online/offline friend presence
- General and Lounge voice rooms, plus direct voice calls
- Microphone mute and deafen controls
- Live microphone input meter and connection status for voice rooms
- Clearer Windows microphone and speaker troubleshooting messages
- Native Windows window chrome and NSIS setup installer

## Architecture

- **Desktop shell:** Tauri 2 with Rust
- **Windows rendering:** Microsoft's installed WebView2 runtime (not a bundled Chromium copy)
- **UI:** Vanilla JavaScript and CSS bundled into the installer
- **Backend:** Dedicated Kry Tex Supabase project

The setup uses the WebView2 download bootstrapper. On supported Windows 10/11 systems the runtime is commonly already present; otherwise the installer can download it. The bootstrapper is not bundled into the app, keeping the setup smaller.

## Supabase setup

1. The app uses a dedicated Kry Tex Supabase project, separate from the KyZer-HADOC main website.
2. The project database migrations are in `supabase/migrations/`.
3. Email/password authentication is used. Configure email confirmation in Supabase Auth as needed.
4. The desktop client contains only the project URL and publishable key. Never put a service-role or secret key in this app.

All app tables have Row Level Security enabled. No database changes are required for the Electron-to-Tauri conversion.

## Development

Requires Node.js 22+, Rust stable/MSVC toolchain, Microsoft C++ Build Tools and WebView2.

```bash
npm install
npm run dev
```

Build the Windows setup:

```bash
npm run dist:win
```

The NSIS installer is written into `src-tauri/target/release/bundle/nsis/`.

## Private Realtime channels

Presence, typing, call invitations and voice-room channels are private and controlled by RLS policies on `realtime.messages`. Keep Realtime private-channel authorization enabled; do not make the app channels public.

## Voice diagnostics and limitation

Voice uses Supabase Realtime Presence/Broadcast for room membership and WebRTC signaling. Audio is peer-to-peer using public STUN servers. The app checks local microphone input, reports whether another participant is connected, and surfaces audio playback failures. No TURN relay is configured in this build, so some restrictive NATs/firewalls may still prevent peer-to-peer calls from connecting.
