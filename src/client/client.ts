// app.component.ts
import { Component, signal, ViewChild, ElementRef, AfterViewInit, OnDestroy } from '@angular/core';
import { io, Socket } from 'socket.io-client';

@Component({
  selector: 'app-client',
  templateUrl: './client.html',
  styleUrls: ['./client.css'],
  standalone: true,
})
export class Client implements AfterViewInit, OnDestroy {
  @ViewChild('localVideo') localVideoRef!: ElementRef<HTMLVideoElement>;
  @ViewChild('remoteVideo') remoteVideoRef!: ElementRef<HTMLVideoElement>;

  // Angular signals for reactive state
  localStream = signal<MediaStream | null>(null);
  remoteStream = signal<MediaStream | null>(null);
  connectedPeerId = signal<string | null>(null);
  selectedCamera = signal<string | null>(null);
  selectedMic = signal<string | null>(null);
  status = signal('idle');

  // device list signal
  devices = signal<MediaDeviceInfo[]>([]);

  private socket!: Socket;
  private pc!: RTCPeerConnection | null;
  private room = 'default-room';
  private localClientId: string | null = null;

  // STUN servers
  private rtcConfig: RTCConfiguration = {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' }
    ]
  };

  async ngAfterViewInit() {
    this.socket = io('http://localhost:3000');

    this.socket.on('socket-id', (id: string) => {
      this.localClientId = id;
      this.status.set('connected: ' + id);
      this.socket.emit('join', this.room);
    });

    this.socket.on('connect', () => console.log('socket connected'));
    this.socket.on('connect_error', (err) => console.error('socket error', err));

    // Peer events
    this.socket.on('users-in-room', (users: string[]) => console.log('users in room', users));
    this.socket.on('new-peer', async (peerId: string) => {
      await this.prepareLocalMedia();
      if (!this.pc) this.createPeerConnection();
      const offer = await this.pc!.createOffer();
      await this.pc!.setLocalDescription(offer);
      this.socket.emit('offer', { to: peerId, sdp: offer });
      this.status.set('sent offer to ' + peerId);
    });
    this.socket.on('offer', async (data: { from: string; sdp: RTCSessionDescriptionInit }) => {
      await this.prepareLocalMedia();
      if (!this.pc) this.createPeerConnection();
      await this.pc!.setRemoteDescription(new RTCSessionDescription(data.sdp));
      const answer = await this.pc!.createAnswer();
      await this.pc!.setLocalDescription(answer);
      this.socket.emit('answer', { to: data.from, sdp: answer });
      this.status.set('sent answer to ' + data.from);
    });
    this.socket.on('answer', async (data: { from: string; sdp: RTCSessionDescriptionInit }) => {
      if (!this.pc) return;
      await this.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
      this.status.set('call established with ' + data.from);
      this.connectedPeerId.set(data.from);
    });
    this.socket.on('ice-candidate', async (data: { from: string; candidate: RTCIceCandidateInit }) => {
      try { if (this.pc && data.candidate) await this.pc.addIceCandidate(new RTCIceCandidate(data.candidate)); }
      catch (err) { console.warn('Error adding ice candidate', err); }
    });
    this.socket.on('peer-left', (peerId: string) => {
      this.status.set('peer left: ' + peerId);
      this.cleanupPeerConnection();
      this.remoteStream.set(null);
      this.connectedPeerId.set(null);
    });
    this.socket.on('disconnect', () => {
      this.status.set('disconnected from signaling server');
      this.cleanupPeerConnection();
    });

    await this.prepareLocalMedia();
  }

  ngOnDestroy(): void {
    this.cleanupAll();
    if (this.socket) this.socket.disconnect();
  }

  // ---------------- Local Media ----------------
  async prepareLocalMedia() {
    if (this.localStream()) return;
    try {
      const constraints: MediaStreamConstraints = {
        video: true,
        audio: true
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      this.localStream.set(stream);

      if (this.localVideoRef?.nativeElement) {
        this.localVideoRef.nativeElement.srcObject = stream;
        this.localVideoRef.nativeElement.muted = true;
        await this.localVideoRef.nativeElement.play().catch(() => {});
      }
      this.status.set('local media ready');
    } catch (err) {
      console.error('getUserMedia error', err);
      this.status.set('error: unable to get local media');
    }
  }

  // ---------------- Peer Connection ----------------
  createPeerConnection() {
    this.pc = new RTCPeerConnection(this.rtcConfig);

    if (this.localStream()) {
      for (const track of this.localStream()!.getTracks()) this.pc.addTrack(track, this.localStream()!);
    }

    const remoteStream = new MediaStream();
    this.pc.ontrack = (ev) => {
      for (const t of ev.streams[0].getTracks()) remoteStream.addTrack(t);
      this.remoteStream.set(remoteStream);
      if (this.remoteVideoRef?.nativeElement) {
        this.remoteVideoRef.nativeElement.srcObject = this.remoteStream();
        this.remoteVideoRef.nativeElement.play().catch(() => {});
      }
    };

    this.pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.socket.emit('ice-candidate', { to: this.connectedPeerId() || null, candidate: event.candidate });
      }
    };

    this.pc.onconnectionstatechange = () => {
      this.status.set('pc: ' + this.pc!.connectionState);
    };

    return this.pc;
  }

  async callAll() {
    this.socket.emit('request-users', this.room, (users: string[]) => {
      const other = users.find((id) => id !== this.localClientId);
      if (!other) { this.status.set('no other users to call'); return; }
      if (!this.localStream()) this.prepareLocalMedia();
      if (!this.pc) this.createPeerConnection();
      this.connectedPeerId.set(other);
      this.pc!.createOffer().then(async (offer) => {
        await this.pc!.setLocalDescription(offer);
        this.socket.emit('offer', { to: other, sdp: offer });
        this.status.set('offer sent to ' + other);
      });
    });
  }

  hangUp() {
    if (this.connectedPeerId()) this.socket.emit('leave', { room: this.room, to: this.connectedPeerId() });
    this.cleanupAll();
    this.status.set('hung up');
  }

  cleanupPeerConnection() {
    if (this.pc) {
      try { this.pc.getSenders().forEach(s => s.track?.stop()); } catch {}
      try { this.pc.close(); } catch {}
      this.pc = null;
    }
  }

  cleanupAll() {
    if (this.localStream()) {
      this.localStream()!.getTracks().forEach(t => t.stop());
      this.localStream.set(null);
      if (this.localVideoRef?.nativeElement) this.localVideoRef.nativeElement.srcObject = null;
    }
    if (this.remoteStream()) {
      this.remoteStream()!.getTracks().forEach(t => t.stop());
      this.remoteStream.set(null);
      if (this.remoteVideoRef?.nativeElement) this.remoteVideoRef.nativeElement.srcObject = null;
    }
    this.cleanupPeerConnection();
    this.connectedPeerId.set(null);
  }

  // ---------------- Settings / Devices ----------------
  async Settings() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      this.devices.set(devices);

      // Auto-select default camera and mic
      if (!this.selectedCamera() || !this.selectedMic()) {
        const videoInput = devices.find(d => d.kind === 'videoinput');
        const audioInput = devices.find(d => d.kind === 'audioinput');
        this.selectedCamera.set(videoInput?.deviceId || null);
        this.selectedMic.set(audioInput?.deviceId || null);
      }
    } catch (err) {
      console.error("Error enumerating devices:", err);
    }
  }

  async switchCamera(deviceId: string) {
    if (!deviceId || deviceId === this.selectedCamera()) return;
    this.selectedCamera.set(deviceId);

    // Keep existing audio track
    const audioTrack = this.localStream()?.getAudioTracks()[0] || null;

    const constraints: MediaStreamConstraints = {
      video: { deviceId: { exact: deviceId } },
      audio: false
    };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);

    if (audioTrack) stream.addTrack(audioTrack);

    if (this.localStream()) {
  this.localStream()!.getTracks().forEach(t => t.stop());
}

    this.localStream.set(stream);

    if (this.pc) {
      // Replace tracks in existing peer connection
      this.pc.getSenders().forEach(sender => {
        const kind = sender.track?.kind;
        const newTrack = stream.getTracks().find(t => t.kind === kind);
        if (newTrack) sender.replaceTrack(newTrack);
      });
    }

    if (this.localVideoRef?.nativeElement) this.localVideoRef.nativeElement.srcObject = stream;
  }

  async switchMic(deviceId: string) {
    if (!deviceId || deviceId === this.selectedMic()) return;
    this.selectedMic.set(deviceId);

    // Keep existing video track
    const videoTrack = this.localStream()?.getVideoTracks()[0] || null;

    const constraints: MediaStreamConstraints = {
      video: false,
      audio: { deviceId: { exact: deviceId } }
    };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);

    if (videoTrack) stream.addTrack(videoTrack);

    if (this.localStream()) {
  this.localStream()!.getTracks().forEach(t => t.stop());
}

    this.localStream.set(stream);

    if (this.pc) {
      this.pc.getSenders().forEach(sender => {
        const kind = sender.track?.kind;
        const newTrack = stream.getTracks().find(t => t.kind === kind);
        if (newTrack) sender.replaceTrack(newTrack);
      });
    }

    if (this.localVideoRef?.nativeElement) this.localVideoRef.nativeElement.srcObject = stream;
  }

async shareScreen() {
  if (!this.pc) {
    this.status.set('Cannot share screen: No active peer connection');
    return;
  }

  try {
    // Capture screen
    const stream: MediaStream = await (navigator.mediaDevices as any).getDisplayMedia({ video: true, audio: false });
    const screenTrack = stream.getVideoTracks()[0];

    // Replace current video track with screen track in peer connection
    this.pc.getSenders().forEach(sender => {
      if (sender.track?.kind === 'video') {
        sender.replaceTrack(screenTrack);
      }
    });

    // Show locally
    if (this.localVideoRef?.nativeElement) {
      this.localVideoRef.nativeElement.srcObject = stream;
      this.localVideoRef.nativeElement.muted = true;
      await this.localVideoRef.nativeElement.play().catch(() => {});
    }

    // When screen share ends, restore original camera
    screenTrack.onended = async () => {
      await this.restoreCameraTrack();
    };

    this.status.set('screen sharing active');

  } catch (err) {
    console.error('Error sharing screen:', err);
    this.status.set('screen share error');
  }
}

private async restoreCameraTrack() {
  if (!this.localStream() || !this.pc) return;

  const videoTrack = this.localStream()!.getVideoTracks()[0];

  // Replace screen track with original camera track in peer connection
  this.pc.getSenders().forEach(sender => {
    if (sender.track?.kind === 'video') {
      sender.replaceTrack(videoTrack);
    }
  });

  // Restore local video element
  if (this.localVideoRef?.nativeElement) {
    this.localVideoRef.nativeElement.srcObject = this.localStream();
    await this.localVideoRef.nativeElement.play().catch(() => {});
  }

  this.status.set('screen sharing stopped');
}
  stopScreenShare() {
    this.status.set('screen sharing stopped');
  }
}
