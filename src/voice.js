const FALLBACK_ICE_SERVERS = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' }
];

const METERED_ICE_URL = 'https://kry-tex.metered.live/api/v1/turn/credentials?apiKey=07a5549ecb1b3cdac2818a59e87c41c49593';

async function fetchMeteredIceServers() {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(METERED_ICE_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error(`Metered TURN returned HTTP ${response.status}.`);
    }
    const iceServers = await response.json();
    if (!Array.isArray(iceServers) || !iceServers.length) {
      throw new Error('Metered TURN returned an empty ICE server list.');
    }
    const hasTurnRelay = iceServers.some(server => {
      const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
      return urls.some(url => typeof url === 'string' && /^(turn|turns):/i.test(url));
    });
    if (!hasTurnRelay) {
      throw new Error('Metered did not return any TURN relay URLs.');
    }
    return iceServers;
  } finally {
    window.clearTimeout(timeout);
  }
}

function mediaErrorMessage(error) {
  const name = error?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Microphone access was blocked. Check Windows Settings > Privacy & security > Microphone, allow desktop apps, then restart Kry Tex.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No microphone was found. Connect a microphone or choose a default input device in Windows Sound settings.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Windows could not open the microphone. Close other apps using it, then try again.';
  }
  if (name === 'OverconstrainedError') {
    return 'The selected microphone does not support the requested audio settings.';
  }
  return error?.message || 'Could not access the microphone.';
}

export class Voice {
  constructor(client, onChange, onError) {
    this.client = client;
    this.onChange = onChange;
    this.onError = onError;
    this.room = null;
    this.channel = null;
    this.stream = null;
    this.user = null;
    this.muted = false;
    this.deafened = false;
    this.peers = new Map();
    this.remoteUsers = [];
    this.joining = false;
    this.audioContext = null;
    this.micSource = null;
    this.micAnalyser = null;
    this.micMeterTimer = null;
    this.lastMicLevel = 0;
    this.audioPlaybackWarned = false;
    this.iceServers = FALLBACK_ICE_SERVERS;
  }

  metrics() {
    return {
      micLevel: this.lastMicLevel,
      peerCount: [...this.peers.values()].filter(peer => peer.pc.connectionState === 'connected').length
    };
  }

  async join(room, user, additionalIceServers = []) {
    if (this.joining) return false;
    if (this.room === room) return true;
    if (this.room) await this.leave();
    this.joining = true;

    try {
      let meteredIceServers = [];
      try {
        meteredIceServers = await fetchMeteredIceServers();
      } catch (turnError) {
        this.onError?.('Metered TURN relay could not be loaded. Kry Tex will try a direct STUN connection instead; voice may not connect on restrictive networks.');
      }
      this.turnRelayAvailable = meteredIceServers.length > 0;

      // Resume audio while this call is still running from the Join button click.
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        try {
          this.audioContext = new AudioContextClass();
          this.audioContext.resume().catch(() => {});
        } catch {
          this.audioContext = null;
        }
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone capture is unavailable in this app runtime. Update Microsoft Edge WebView2 Runtime and restart Kry Tex.');
      }
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1
        },
        video: false
      });
      this.stream.getAudioTracks().forEach(track => { track.enabled = true; });

      if (this.audioContext?.state === 'suspended') {
        try { await this.audioContext.resume(); } catch {}
      }
      this.startMicMeter();

      this.room = room;
      this.user = user;
      this.iceServers = [
        ...FALLBACK_ICE_SERVERS,
        ...meteredIceServers,
        ...(Array.isArray(additionalIceServers) ? additionalIceServers : [])
      ];
      this.channel = this.client.channel(`voice:${room}`, {
        config: { private: true, presence: { key: user.id }, broadcast: { self: false } }
      });
      this.channel
        .on('presence', { event: 'sync' }, () => this.syncPeers())
        .on('presence', { event: 'join' }, () => this.syncPeers())
        .on('presence', { event: 'leave' }, () => this.syncPeers())
        .on('broadcast', { event: 'signal' }, ({ payload }) => {
          if (payload?.to === this.user?.id && payload.from !== this.user?.id) {
            this.receiveSignal(payload.from, payload.data).catch(error => this.onError?.(error.message));
          }
        });

      await new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            reject(new Error('Voice room connection timed out. Check your internet connection and try again.'));
          }
        }, 15000);
        this.channel.subscribe(async status => {
          if (status === 'SUBSCRIBED' && !settled) {
            const { error } = await this.channel.track(this.presencePayload());
            settled = true;
            clearTimeout(timer);
            if (error) reject(error);
            else resolve();
          } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status) && !settled) {
            settled = true;
            clearTimeout(timer);
            reject(new Error('Could not join the voice room. Check your internet connection and try again.'));
          }
        });
      });

      this.joining = false;
      this.syncPeers();
      this.onChange?.(this.remoteUsers, this.presencePayload(), this.metrics());
      return true;
    } catch (error) {
      this.joining = false;
      this.onError?.(mediaErrorMessage(error));
      await this.cleanup();
      return false;
    }
  }

  startMicMeter() {
    if (!this.audioContext || !this.stream) return;
    try {
      this.micAnalyser = this.audioContext.createAnalyser();
      this.micAnalyser.fftSize = 256;
      this.micAnalyser.smoothingTimeConstant = 0.65;
      this.micSource = this.audioContext.createMediaStreamSource(this.stream);
      this.micSource.connect(this.micAnalyser);
      const samples = new Uint8Array(this.micAnalyser.fftSize);
      this.micMeterTimer = window.setInterval(() => {
        if (!this.micAnalyser || !this.stream) return;
        this.micAnalyser.getByteTimeDomainData(samples);
        let energy = 0;
        for (const sample of samples) {
          const value = (sample - 128) / 128;
          energy += value * value;
        }
        const rms = Math.sqrt(energy / samples.length);
        const level = this.muted ? 0 : Math.max(0, Math.min(100, Math.round(rms * 420)));
        if (Math.abs(level - this.lastMicLevel) >= 3 || (level === 0 && this.lastMicLevel !== 0)) {
          this.lastMicLevel = level;
          this.onChange?.(this.remoteUsers, this.presencePayload(), this.metrics());
        }
      }, 250);
    } catch (error) {
      this.onError?.('Voice connected, but the microphone level meter could not start.');
    }
  }

  presencePayload() {
    return {
      id: this.user.id,
      username: this.user.username,
      avatar_url: this.user.avatar_url || null,
      muted: this.muted,
      deafened: this.deafened
    };
  }

  async updatePresence() {
    if (!this.channel || !this.room) return;
    const { error } = await this.channel.track(this.presencePayload());
    if (error) this.onError?.('Could not update your voice status.');
    this.onChange?.(this.remoteUsers, this.presencePayload(), this.metrics());
  }

  setState(muted, deafened) {
    this.muted = !!muted;
    this.deafened = !!deafened;
    this.stream?.getAudioTracks().forEach(track => { track.enabled = !this.muted; });
    this.peers.forEach(peer => { peer.audio.muted = this.deafened; });
    if (this.muted) {
      this.lastMicLevel = 0;
      this.onChange?.(this.remoteUsers, this.presencePayload(), this.metrics());
    }
    this.updatePresence();
  }

  async cleanup() {
    if (this.micMeterTimer) {
      clearInterval(this.micMeterTimer);
      this.micMeterTimer = null;
    }
    try { this.micSource?.disconnect(); } catch {}
    this.micSource = null;
    this.micAnalyser = null;

    for (const peer of this.peers.values()) {
      peer.pc.ontrack = null;
      peer.pc.close();
      peer.audio.pause();
      peer.audio.srcObject = null;
      peer.audio.remove();
    }
    this.peers.clear();

    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
    if (this.audioContext) {
      try { await this.audioContext.close(); } catch {}
    }
    this.audioContext = null;
    this.lastMicLevel = 0;
    this.remoteUsers = [];
  }

  async leave() {
    const channel = this.channel;
    this.channel = null;
    this.room = null;
    this.user = null;
    this.joining = false;
    await this.cleanup();
    if (channel) {
      try { await channel.untrack(); } catch {}
      try { await this.client.removeChannel(channel); } catch {}
    }
    this.onChange?.([], null, this.metrics());
  }

  async sendSignal(to, data) {
    if (!this.channel || !this.user) return;
    const result = await this.channel.send({
      type: 'broadcast',
      event: 'signal',
      payload: { to, from: this.user.id, data }
    });
    if (result?.status && result.status !== 'ok') {
      throw new Error('Voice signaling could not reach the other participant. Leave the room and try joining again.');
    }
  }

  playRemoteAudio(peer) {
    if (!peer.audio.srcObject) return;
    peer.audio.muted = this.deafened;
    peer.audio.volume = 1;
    const playResult = peer.audio.play();
    if (playResult?.catch) {
      playResult.catch(() => {
        if (!this.deafened && !this.audioPlaybackWarned) {
          this.audioPlaybackWarned = true;
          this.onError?.('Kry Tex received a voice stream, but Windows blocked speaker playback. Check Volume Mixer and make sure Kry Tex is not muted.');
        }
      });
    }
  }

  makePeer(id) {
    if (this.peers.has(id)) return this.peers.get(id);
    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceTransportPolicy: 'all',
      iceCandidatePoolSize: 4
    });
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.playsInline = true;
    audio.setAttribute('autoplay', '');
    audio.setAttribute('playsinline', '');
    audio.volume = 1;
    audio.muted = this.deafened;
    audio.style.position = 'fixed';
    audio.style.width = '1px';
    audio.style.height = '1px';
    audio.style.opacity = '0';
    audio.style.pointerEvents = 'none';
    document.body.append(audio);

    const peer = { pc, audio, offered: false, pendingIce: [], failureNotified: false };
    this.peers.set(id, peer);
    this.stream.getTracks().forEach(track => pc.addTrack(track, this.stream));

    pc.ontrack = event => {
      const remoteStream = event.streams?.[0] || new MediaStream([event.track]);
      audio.srcObject = remoteStream;
      this.playRemoteAudio(peer);
      event.track.addEventListener('unmute', () => this.playRemoteAudio(peer), { once: true });
    };

    pc.onicecandidate = event => {
      if (event.candidate) {
        this.sendSignal(id, { ice: event.candidate.toJSON() })
          .catch(error => this.onError?.(error.message));
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        this.onChange?.(this.remoteUsers, this.presencePayload(), this.metrics());
      } else if (pc.connectionState === 'failed') {
        this.failPeer(peer);
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') this.failPeer(peer);
    };

    return peer;
  }

  failPeer(peer) {
    if (peer.failureNotified) return;
    peer.failureNotified = true;
    this.onError?.('Voice could not establish an audio route to one participant. Check both microphones and internet connections, then leave and rejoin the room.');
    peer.audio.pause();
    peer.audio.srcObject = null;
    peer.audio.remove();
    peer.pc.close();
    this.peers.delete([...this.peers.entries()].find(([, value]) => value === peer)?.[0]);
    this.onChange?.(this.remoteUsers, this.presencePayload(), this.metrics());
  }

  syncPeers() {
    if (!this.channel || !this.user) return;
    const presence = this.channel.presenceState();
    const people = Object.entries(presence).flatMap(([id, metas]) => {
      const meta = metas?.[metas.length - 1];
      return meta && id !== this.user.id ? [{ ...meta, id }] : [];
    });
    this.remoteUsers = people;
    const ids = new Set(people.map(person => person.id));
    for (const [id, peer] of this.peers) {
      if (!ids.has(id)) {
        peer.pc.close();
        peer.audio.pause();
        peer.audio.srcObject = null;
        peer.audio.remove();
        this.peers.delete(id);
      }
    }
    for (const person of people) {
      const peer = this.makePeer(person.id);
      if (this.user.id.localeCompare(person.id) < 0 && !peer.offered) {
        peer.offered = true;
        this.createOffer(person.id, peer).catch(error => this.onError?.(error.message));
      }
    }
    this.onChange?.(people, this.presencePayload(), this.metrics());
  }

  async createOffer(id, peer) {
    const offer = await peer.pc.createOffer();
    await peer.pc.setLocalDescription(offer);
    await this.sendSignal(id, { sdp: peer.pc.localDescription.toJSON() });
  }

  async receiveSignal(from, data) {
    if (!this.room || !this.stream) return;
    const peer = this.makePeer(from);
    if (data?.sdp) {
      if (data.sdp.type === 'offer' && peer.pc.signalingState !== 'stable') return;
      await peer.pc.setRemoteDescription(data.sdp);
      for (const candidate of peer.pendingIce.splice(0)) await peer.pc.addIceCandidate(candidate);
      if (data.sdp.type === 'offer') {
        const answer = await peer.pc.createAnswer();
        await peer.pc.setLocalDescription(answer);
        await this.sendSignal(from, { sdp: peer.pc.localDescription.toJSON() });
      }
    } else if (data?.ice) {
      const candidate = new RTCIceCandidate(data.ice);
      if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(candidate);
      else peer.pendingIce.push(candidate);
    }
  }
}
