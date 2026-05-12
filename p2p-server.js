const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const app = express();
app.use(cors()); // Allow CORS for development

const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

let connections= [];

io.on('connection', (socket) => {
  console.log('User connected:', socket.id);

  connections.push(socket);


   socket.on('message',(message)=>{
    connections.forEach(connection => {
        if(socket.id != connection.id) {
            io.to(connection.id).emit('message', message);
        }
    });


  })
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
