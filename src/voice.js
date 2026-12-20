const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ]
};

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
  }

  async join(room, user) {
    if (this.joining) return false;
    if (this.room === room) return true;
    if (this.room) await this.leave();
    this.joining = true;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false
      });
      this.room = room;
      this.user = user;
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
          if (!settled) { settled = true; reject(new Error('Voice room connection timed out.')); }
        }, 15000);
        this.channel.subscribe(async status => {
          if (status === 'SUBSCRIBED' && !settled) {
            const { error } = await this.channel.track(this.presencePayload());
            settled = true;
            clearTimeout(timer);
            if (error) reject(error); else resolve();
          } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status) && !settled) {
            settled = true; clearTimeout(timer);
            reject(new Error('Could not connect to the voice room.'));
          }
        });
      });
      this.joining = false;
      this.syncPeers();
      return true;
    } catch (error) {
      this.joining = false;
      this.stream?.getTracks().forEach(track => track.stop());
      this.stream = null; this.room = null; this.user = null;
      if (this.channel) { try { await this.client.removeChannel(this.channel); } catch {} }
      this.channel = null;
      this.onError?.(error?.message || 'Microphone access failed.');
      return false;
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
    if (error) this.onError?.('Could not update voice status.');
    this.onChange?.(this.remoteUsers, this.presencePayload());
  }

  setState(muted, deafened) {
    this.muted = !!muted;
    this.deafened = !!deafened;
    this.stream?.getAudioTracks().forEach(track => { track.enabled = !this.muted; });
    this.peers.forEach(peer => { peer.audio.muted = this.deafened; });
    this.updatePresence();
  }

  async leave() {
    const channel = this.channel;
    for (const peer of this.peers.values()) {
      peer.pc.ontrack = null;
      peer.pc.close();
      peer.audio.srcObject = null;
    }
    this.peers.clear();
    this.remoteUsers = [];
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null; this.channel = null; this.room = null; this.user = null; this.joining = false;
    if (channel) {
      try { await channel.untrack(); } catch {}
      try { await this.client.removeChannel(channel); } catch {}
    }
    this.onChange?.([], null);
  }

  async sendSignal(to, data) {
    if (!this.channel || !this.user) return;
    await this.channel.send({
      type: 'broadcast', event: 'signal',
      payload: { to, from: this.user.id, data }
    });
  }

  makePeer(id) {
    if (this.peers.has(id)) return this.peers.get(id);
    const pc = new RTCPeerConnection(RTC_CONFIG);
    const audio = new Audio();
    audio.autoplay = true;
    audio.playsInline = true;
    audio.muted = this.deafened;
    this.stream.getTracks().forEach(track => pc.addTrack(track, this.stream));
    pc.ontrack = event => {
      audio.srcObject = event.streams[0];
      audio.play().catch(() => {});
    };
    pc.onicecandidate = event => {
      if (event.candidate) this.sendSignal(id, { ice: event.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState)) {
        audio.srcObject = null;
        this.peers.delete(id);
      }
    };
    const peer = { pc, audio, offered: false, pendingIce: [] };
    this.peers.set(id, peer);
    return peer;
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
        peer.pc.close(); peer.audio.srcObject = null; this.peers.delete(id);
      }
    }
    for (const person of people) {
      const peer = this.makePeer(person.id);
      // Deterministic offerer avoids both clients creating offers simultaneously.
      if (this.user.id.localeCompare(person.id) < 0 && !peer.offered) {
        peer.offered = true;
        this.createOffer(person.id, peer).catch(error => this.onError?.(error.message));
      }
    }
    this.onChange?.(people, this.presencePayload());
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