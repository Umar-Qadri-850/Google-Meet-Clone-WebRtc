const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const fs = require("fs-extra");
const path = require("path");
const ffmpeg = require("fluent-ffmpeg");
const ffmpegPath = require("ffmpeg-static");

ffmpeg.setFfmpegPath(ffmpegPath);

const app = express();
app.use(cors());

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

const PORT = process.env.PORT || 3000;

io.on('connection', (socket) => {
  console.log('Socket connected:', socket.id);

  socket.emit('socket-id', socket.id);


 
  socket.on('join', (room) => {
    try {
      console.log(`${socket.id} -> room ${room}`);
      socket.join(room);

      const socketsInRoom = Array.from(io.sockets.adapter.rooms.get(room) || []);
      const otherUsers = socketsInRoom.filter(id => id !== socket.id);

      socket.emit('users-in-room', otherUsers);
      socket.to(room).emit('new-peer', socket.id);
      socket.to(room).emit('user-joined', socket.id);
    } catch (err) {
      console.error('Error in join handler', err);
    }
  });

  socket.on('request-users', (room, callback) => {
    try {
      const socketsInRoom = Array.from(io.sockets.adapter.rooms.get(room) || []);
      const otherUsers = socketsInRoom.filter(id => id !== socket.id);
      if (typeof callback === 'function') callback(otherUsers);
    } catch (err) {
      console.error('request-users error', err);
      if (typeof callback === 'function') callback([]);
    }
  });

  socket.on('offer', (data) => {
    try {
      const target = data.to || data.target;
      if (!target) return;
      io.to(target).emit('offer', { ...data, from: socket.id, caller: socket.id });
    } catch (err) {
      console.error('offer handler error', err);
    }
  });

  socket.on('answer', (data) => {
    try {
      const target = data.to || data.target;
      if (!target) return;
      io.to(target).emit('answer', { ...data, from: socket.id, responder: socket.id });
    } catch (err) {
      console.error('answer handler error', err);
    }
  });

  socket.on('ice-candidate', (data) => {
    try {
      const target = data.to || data.target;
      if (!target) return;
      io.to(target).emit('ice-candidate', { ...data, from: socket.id });
    } catch (err) {
      console.error('ice-candidate handler error', err);
    }
  });

  socket.on('leave', (data) => {
    try {
      const target = data.to || data.target;
      const room = data.room;
      if (target) io.to(target).emit('peer-left', socket.id);
      if (room) {
        socket.leave(room);
        socket.to(room).emit('peer-left', socket.id);
      }
    } catch (err) {
      console.error('leave handler error', err);
    }
  });

  socket.on('disconnect', () => {
    try {
      const rooms = Array.from(socket.rooms).filter(r => r !== socket.id);
      rooms.forEach(room => socket.to(room).emit('peer-left', socket.id));
      console.log('Socket disconnected:', socket.id);
    } catch (err) {
      console.error('disconnect handler error', err);
    }
  });

  socket.on('error', (err) => {
    console.error('Socket error from', socket.id, err);
  });

//xxxxxxxxxxxxxxxxxxxxxxxxxxxx\\
   let recordingSession = null; 

  socket.on("recording-start", ({ fps }) => {
    try {
      const sessionId = `${socket.id}-${Date.now()}`;
      const baseDir = path.join(__dirname, "recordings", sessionId);
      fs.ensureDirSync(baseDir);

      recordingSession = {
        id: sessionId,
        dir: baseDir,
        frameCount: 0,
        fps: fps || 30
      };

      console.log("Recording started:", sessionId);
    } catch (err) {
      console.error("recording-start error", err);
    }
  });

  socket.on("recording-frame", async (arrayBuffer) => {
    try {
      if (!recordingSession) return;

      const framePath = path.join(
        recordingSession.dir,
        `frame_${String(recordingSession.frameCount).padStart(6, "0")}.webp`
      );

      recordingSession.frameCount++;
      await fs.writeFile(framePath, Buffer.from(new Uint8Array(arrayBuffer)));
    } catch (err) {
      console.error("recording-frame error", err);
    }
  });

  socket.on("recording-stop", async () => {
    try {
      if (!recordingSession) return;

      const outputVideo = path.join(recordingSession.dir, "output.mp4");

      console.log("Recording stopped");

      ffmpeg()
        .input(path.join(recordingSession.dir, "frame_%06d.webp"))
        .inputFPS(recordingSession.fps)
        .outputOptions([
          "-pix_fmt yuv420p",
          "-movflags +faststart"
        ])
        .videoCodec("libx264")
        .output(outputVideo)
        .on("end", () => {
          console.log(" Video saved:", outputVideo);
        })
        .on("error", (err) => {
          console.error("FFmpeg error:", err);
        })
        .run();

      recordingSession = null;
    } catch (err) {
      console.error("recording-stop error", err);
    }
  });



});

server.listen(PORT, () => {
  console.log(`Signaling server listening on http://localhost:${PORT}`);
});
