# Kry Tex

Kry Tex is a **native Windows desktop application** for private text chat and voice with friends. It is built with Tauri 2 and displays locally packaged app files inside its own Windows window. It is not a website and is not hosted on the user's main site.

## KyZer Gems promo

Kry Tex includes a **💎 Promo** button on the sign-in screen and in the main app header.

- **Promo code:** `KryTex-6514`
- **Reward:** **300 Gems**
- **Copy code** copies the promo to the clipboard.
- **Open Gems Shop** opens the shop in your default browser.

Sign in to your KyZer account on the Gems Shop page before redeeming. The code is for Kry Tex only. Jarvis also knows this code and can tell it to you when asked.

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
- **Backend:** Existing KyZer Universal YouTube Uploader Supabase project, with separate Kry Tex tables and Row Level Security

The setup uses the WebView2 download bootstrapper. On supported Windows 10/11 systems the runtime is commonly already present; otherwise the installer can download it. The bootstrapper is not bundled into the app, keeping the setup smaller.

## Supabase setup

1. The app uses the existing **KyZer Universal YouTube Uploader** Supabase project. It does not use the main website project or the paused Kyzer-AI project.
2. Kry Tex keeps its own `profiles`, `friendships`, `conversations`, `conversation_members` and `messages` tables, all protected by Row Level Security. The uploader’s existing private tables and Edge Functions are unchanged.
3. Email/password authentication is used. Email confirmation follows the Auth settings already configured in that Supabase project.
4. Profiles are created only when a user enters Kry Tex; there is no global `auth.users` trigger affecting uploader users.
5. The desktop client contains only the project URL and publishable key. Never put a service-role or secret key in this app.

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

Voice uses Supabase Realtime Presence/Broadcast for room membership and WebRTC signaling, with Metered TURN relay servers and public STUN fallback. The app checks local microphone input, reports whether another participant is connected, and surfaces audio playback failures. TURN improves connectivity through restrictive NATs/firewalls, but cannot guarantee calls when microphone permissions, network access, signaling or the relay service itself fail.
