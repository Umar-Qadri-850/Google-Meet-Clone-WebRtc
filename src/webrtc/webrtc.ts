import { Component, signal, ViewChild, ElementRef, AfterViewInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { io, Socket } from 'socket.io-client';

@Component({
selector: 'app-webrtc',
standalone: true,
imports: [CommonModule],
templateUrl: './webrtc.html',
styleUrl: './webrtc.css'
})
export class Webrtc implements AfterViewInit, OnDestroy {

localStream = signal<MediaStream | null>(null);
screenStream = signal<MediaStream | null>(null);

cameraOn = signal(false);
screenOn = signal(false);

devices = signal<MediaDeviceInfo[]>([]);
selectedCamera = signal<string>('');
selectedMic = signal<string>('');
selectedSpeaker = signal<string>('');

@ViewChild('cameraVideo') cameraVideoRef!: ElementRef<HTMLVideoElement>;
@ViewChild('screenVideo') screenVideoRef!: ElementRef<HTMLVideoElement>;
@ViewChild('recordCanvas') recordCanvasRef!: ElementRef<HTMLCanvasElement>;

@ViewChild('remoteVideosContainer') remoteVideosContainer!: ElementRef<HTMLDivElement>;

socket!: Socket;


peers: RTCPeerConnection[] = [];
peerIds: string[] = []; 

roomId = "my-room-001";
currentTarget: string | null = null;
remoteStreams = signal<{ userId: string; stream: MediaStream; videoElement: HTMLVideoElement }[]>([]);
private canvasCtx!: CanvasRenderingContext2D;
private recordingActive = signal<boolean>(false);
private frameIntervalId = signal<number | null>(null);
private drawLoopId: number | null = null;
private recordingSource: HTMLVideoElement | null = null;
private rtcConfig: RTCConfiguration = {
iceServers: [
{ urls: "stun:stun.l.google.com:19302" },
{ urls: "stun:stun1.l.google.com:19302" }
]
};

async ngAfterViewInit() {
await this.startCamera();
this.initializeSocket();
if (this.recordCanvasRef?.nativeElement) {
    this.canvasCtx =this.recordCanvasRef.nativeElement.getContext('2d')!;
  }
}

ngOnDestroy(): void {

this.socket?.disconnect();
}




private peerindex(userId: string): number {//index deta hai ids ks
return this.peerIds.indexOf(userId);
}


private getPeerbyid(userId: string): RTCPeerConnection | null {//rtc connection ka object return dega
const idx = this.peerindex(userId);
return idx >= 0 ? this.peers[idx] : null;
}

initializeSocket() {
this.socket = io("http://localhost:3000");

this.socket.on("connect", () => {
console.log("Connected to server");
this.socket.emit("join", this.roomId);
});


this.socket.on("user-joined", async (userId: string) => {
console.log("User joined:", userId);
this.currentTarget = userId;


if (!this.peerindex(userId) ) {
this.createPeerConnection(userId)
}


await this.callUser(userId);
});


this.socket.on("offer", async (data: { caller: string; sdp: RTCSessionDescriptionInit }) => {
console.log("Received offer from:", data.caller);
this.currentTarget = data.caller;
console.log(data.caller,"(DATA CALLER)")
if (this.peerindex(data.caller) === -1) {
this.createPeerConnection(data.caller);
}

const pc = this.getPeerbyid(data.caller)
if (!pc) {
console.log("No peer to handle offer for", data.caller);
return;
}

 pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
const answer = await pc.createAnswer();
await pc.setLocalDescription(answer);
this.socket.emit("answer", { target: data.caller, sdp: answer });
});


this.socket.on("answer", async (data: { responder: string; sdp: RTCSessionDescriptionInit }) => {
console.log("Received answer from:", data.responder);
this.currentTarget = data.responder;

const pc = this.getPeerbyid(data.responder);
if (!pc) {
console.log("Answer received but peer not found for(", data.responder,")");
return;
}

await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
});


this.socket.on("ice-candidate", async (data: { from: string; candidate: RTCIceCandidateInit }) => {
if (!data.candidate) return;


let i = 0;
while (i < this.peers.length) {
try {
 this.peers[i].addIceCandidate(new RTCIceCandidate(data.candidate));
} catch {

}
i++;
}
console.log("Added ICE candidate to all peers as fallback");
});

this.socket.on("user-left", (userId: string) => {
console.log("User left:", userId);
//  this.removeRemotePeer(userId);
});
}


createPeerConnection(userId: string): RTCPeerConnection {
const pc = new RTCPeerConnection(this.rtcConfig);


if (this.localStream()) {
this.localStream()!.getTracks().forEach(track => {
try {
pc.addTrack(track, this.localStream()!);
} catch (err) {
console.warn("addTrack failed for new peer", err);
}
});
}

pc.onicecandidate = (event) => {
if (event.candidate) {
this.socket.emit("ice-candidate", { target: userId, candidate: event.candidate });
}
};

pc.onconnectionstatechange = () => {
console.log("Peer connection state for(", userId,")",pc.connectionState);
if (pc.connectionState === 'disconnected' || pc.connectionState === 'closed') {

this.clearRemoteVideos();
}
};

pc.ontrack = (event) => {
const remoteStream = event.streams[0];
if (!remoteStream) return;


const exists = this.remoteStreams().find(s => s.stream.id === remoteStream.id);
if (exists) return;

const videoElement = document.createElement('video');
videoElement.autoplay = true;
videoElement.playsInline = true;
videoElement.srcObject = remoteStream;

videoElement.className = (remoteStream.getVideoTracks().length > 0 && remoteStream.getAudioTracks().length === 0)
? 'remote-screen-video'
: 'remote-camera-video';

if (this.remoteVideosContainer?.nativeElement) {
this.remoteVideosContainer.nativeElement.appendChild(videoElement);
}

this.remoteStreams.update(arr => [...arr, { userId, stream: remoteStream, videoElement }]);
};


this.peers.push(pc);
this.peerIds.push(userId);

return pc;
}


async callUser(targetId: string) {
this.currentTarget = targetId;

let pc = this.getPeerbyid(targetId);
if (!pc) {
pc = this.createPeerConnection(targetId);
}

const offer = await pc.createOffer();
await pc.setLocalDescription(offer);
this.socket.emit("offer", { target: targetId, sdp: offer });
console.log("Sent offer to", targetId);
}

async startCamera(deviceId?: string) {
try {
const constraints: MediaStreamConstraints = {
video: deviceId ? { deviceId: { exact: deviceId } } : true,
audio: this.selectedMic() ? { deviceId: { exact: this.selectedMic() } } : true
};

const stream = await navigator.mediaDevices.getUserMedia(constraints);
this.localStream.set(stream);
this.cameraOn.set(true);


let i = 0;
while (i < this.peers.length) {
try {
stream.getTracks().forEach(track => {
try {
this.peers[i].addTrack(track, stream);
} catch (err) {
console.log("Failed to add track to peer index", i, err);
}
});
} catch (err) {
console.log("Error when adding tracks to peer index", i, err);
}
i++;
}

if (this.cameraVideoRef?.nativeElement) {
this.cameraVideoRef.nativeElement.srcObject = stream;
}
} catch (err) {
console.error("Error starting camera:", err);
}
}

stopCamera() {
this.localStream()?.getTracks().forEach(t => t.stop());
this.localStream.set(null);
this.cameraOn.set(false);
}

async switchCamera(deviceId: string) {
if (!deviceId || deviceId === this.selectedCamera()) return;
this.stopCamera();
await this.startCamera(deviceId);
}

async shareScreen() {
try {
const stream = await (navigator.mediaDevices as any).getDisplayMedia({ video: true, audio: false });
const videoTrack = stream.getVideoTracks()[0];
this.screenStream.set(stream);
this.screenOn.set(true);

const sharedLabel = videoTrack.label;
const parts = sharedLabel.split(':');
const Web = parts[parts.length - 1];
console.log("Screen share label:", sharedLabel);
if (Web === '2' || Web === '1' || sharedLabel === 'screen:0:0') {
alert("⚠️ You are sharing the same tab/window!");
}


let i = 0;
while (i < this.peers.length) {
try {
this.peers[i].getSenders().forEach(sender => {
if (sender.track?.kind === 'video') {
try {
sender.replaceTrack(videoTrack);
} catch (err) {
console.log("Failed to replace track for peer index", i, err);
}
}
});
} catch (err) {
console.warn("Error replacing tracks for peer index", i, err);
}
i++;
}

if (this.screenVideoRef?.nativeElement) {
this.screenVideoRef.nativeElement.srcObject = stream;
}

videoTrack.onended = () => this.stopScreenShare();
} catch (err) {
console.error("Error sharing screen:", err);
}
}

stopScreenShare() {
this.screenStream()?.getTracks().forEach(t => t.stop());
this.screenStream.set(null);
this.screenOn.set(false);

const camTrack = this.localStream()?.getVideoTracks()[0];
if (camTrack) {

let i = 0;
while (i < this.peers.length) {
try {
this.peers[i].getSenders().forEach(sender => {
if (sender.track?.kind === 'video') {
try {
sender.replaceTrack(camTrack);
} catch (err) {
console.warn("Failed to restore camera track for peer index", i, err);
}
}
});
} catch (err) {
console.warn("Error restoring track for peer index", i, err);
}
i++;
}
}

if (this.cameraVideoRef?.nativeElement) {
this.cameraVideoRef.nativeElement.srcObject = this.localStream();
}
}

async Settings() {
try {
const devices = await navigator.mediaDevices.enumerateDevices();
this.devices.set(devices);
} catch (err) {
console.error("Error enumerating devices:", err);
}
}

clearRemoteVideos() {
if (this.remoteVideosContainer?.nativeElement) {
this.remoteVideosContainer.nativeElement.innerHTML = '';
}
this.remoteStreams.set([]);
}

startRecording() {
  alert("RECORDING STARTED");

  
  if (this.screenOn() && this.screenVideoRef?.nativeElement) {
    this.recordingSource = this.screenVideoRef.nativeElement;
  } 
  else if (this.cameraOn() && this.cameraVideoRef?.nativeElement) {
    this.recordingSource = this.cameraVideoRef.nativeElement;
  } 
  else if (this.remoteStreams().length > 0) {
    this.recordingSource = this.remoteStreams()[0].videoElement;
  } 
  else {
    alert("No source");
    return;
  }

 
  this.drawToCanvas(this.recordingSource);

  
  this.recordingActive.set(true);

 
  this.socket.emit("recording-start", {
    roomId: this.roomId,
    fps: 30,
    width: this.recordCanvasRef.nativeElement.width,
    height: this.recordCanvasRef.nativeElement.height
  });

 
  const intervalId = window.setInterval(() => {
    if (!this.recordingActive()) return;

    this.recordCanvasRef.nativeElement.toBlob(blob => {
      if (blob) {
        this.socket.emit("recording-frame", blob);
      }
    }, "image/webp", 0.8);

  }, 33); 

  
  this.frameIntervalId.set(intervalId);

  console.log("Recording started");
}

stopRecording() {
  alert("RECORDING STOPPED");

 
  this.recordingActive.set(false);


  const intervalId = this.frameIntervalId();
  if (intervalId !== null) {
    clearInterval(intervalId);
    this.frameIntervalId.set(null);
  }

 
  this.socket.emit("recording-stop");

 
  if (this.drawLoopId) {
    cancelAnimationFrame(this.drawLoopId);
    this.drawLoopId = null;
  }

  console.log("Recording stopped (server-side)");
}

// private downloadRecording(blob: Blob, filename: string) {
//   const url = URL.createObjectURL(blob);
//   const a = document.createElement('a');
//   a.href = url;
//   a.download = filename;
//   a.click();
//   URL.revokeObjectURL(url);
// }

private drawToCanvas(video: HTMLVideoElement) {
  const canvas = this.recordCanvasRef.nativeElement;

  const draw = () => {
    if (!video.paused && !video.ended) {
      this.canvasCtx.drawImage(video, 0, 0, canvas.width, canvas.height);
    }
    this.drawLoopId = requestAnimationFrame(draw);
  };

  draw();
}

}
