const express = require("express");
const http = require("http");
const path = require("path");
const app = express();
const server = http.createServer(app);
const io = require("socket.io")(server);

const PORT = process.env.PORT || 3000;

// Servir arquivos estáticos
app.use(express.static(path.join(__dirname, "public")));

const users = new Map();
const activeCalls = new Map();
const chatMessages = new Map();
const unreadMessages = new Map(); // user -> {from: count}

// Rota principal
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public/index.html"));
});

// Socket.io
io.on("connection", (socket) => {
  console.log("🟢 Novo usuário conectado:", socket.id);

  // Registro
  socket.on("register", (payload) => {
    users.set(socket.id, { 
      name: payload.name, 
      online: true, 
      socketId: socket.id 
    });
    // Inicializa contador de mensagens não lidas
    unreadMessages.set(payload.name, new Map());
    broadcastUserList();
  });

  // Solicitar histórico do chat
  socket.on("request-chat-history", (data) => {
    const chatKey = [data.user1, data.user2].sort().join('_');
    const history = chatMessages.get(chatKey) || [];
    socket.emit("chat-history", { 
      withUser: data.withUser, 
      messages: history 
    });
    
    // Zera mensagens não lidas quando abre o chat
    if (unreadMessages.has(data.user1)) {
      unreadMessages.get(data.user1).set(data.withUser, 0);
    }
  });

  // Mensagens
  socket.on("chatMessage", (data) => {
    const targetSocket = io.sockets.sockets.get(data.toSocketId);
    const senderUser = users.get(socket.id);
    
    if (targetSocket) {
      const chatKey = [data.from, data.targetName].sort().join('_');
      if (!chatMessages.has(chatKey)) {
        chatMessages.set(chatKey, []);
      }
      
      const message = {
        from: data.from,
        text: data.text,
        timestamp: new Date().toISOString()
      };
      
      chatMessages.get(chatKey).push(message);
      
      // Incrementa contador de mensagens não lidas
      if (unreadMessages.has(data.targetName)) {
        const userUnread = unreadMessages.get(data.targetName);
        userUnread.set(data.from, (userUnread.get(data.from) || 0) + 1);
      }
      
      // Envia mensagem para o destinatário
      targetSocket.emit("chatMessage", message);
      
      // Envia atualização de mensagens não lidas
      targetSocket.emit("unread-update", Array.from(unreadMessages.get(data.targetName) || []));
      
      // Envia atualização para o remetente também
      socket.emit("unread-update", Array.from(unreadMessages.get(data.from) || []));
    }
  });

  // Solicitar mensagens não lidas
  socket.on("get-unread-messages", (userName) => {
    const userUnread = unreadMessages.get(userName);
    if (userUnread) {
      socket.emit("unread-update", Array.from(userUnread));
    }
  });

  // WebRTC
  socket.on("webrtc-offer", (data) => {
    const target = io.sockets.sockets.get(data.toSocketId);
    if (target) {
      activeCalls.set(socket.id, data.toSocketId);
      activeCalls.set(data.toSocketId, socket.id);
      target.emit("webrtc-offer", { 
        fromSocketId: socket.id, 
        fromName: data.fromName, 
        sdp: data.sdp 
      });
    }
  });

  socket.on("webrtc-answer", (data) => {
    const target = io.sockets.sockets.get(data.toSocketId);
    if (target) target.emit("webrtc-answer", data);
  });

  socket.on("webrtc-icecandidate", (data) => {
    const target = io.sockets.sockets.get(data.toSocketId);
    if (target) target.emit("webrtc-icecandidate", data);
  });

  socket.on("webrtc-reject", (data) => {
    const target = io.sockets.sockets.get(data.toSocketId);
    if (target) {
      target.emit("webrtc-rejected");
      // Também fecha a tela de chamada para quem está ligando
      socket.emit("call-ended");
    }
    activeCalls.delete(socket.id);
    activeCalls.delete(data.toSocketId);
  });

  socket.on("webrtc-endcall", (data) => {
    const target = io.sockets.sockets.get(data.toSocketId);
    if (target) {
      target.emit("webrtc-endcall");
      // Também fecha para quem está ligando
      socket.emit("call-ended");
    }
    activeCalls.delete(socket.id);
    activeCalls.delete(data.toSocketId);
  });

  // Desconexão
  socket.on("disconnect", () => {
    console.log("🔴 Usuário desconectado:", socket.id);
    
    if (activeCalls.has(socket.id)) {
      const remoteId = activeCalls.get(socket.id);
      const target = io.sockets.sockets.get(remoteId);
      if (target) {
        target.emit("webrtc-endcall");
        target.emit("call-ended");
      }
      activeCalls.delete(socket.id);
      activeCalls.delete(remoteId);
    }

    if (users.has(socket.id)) {
      const user = users.get(socket.id);
      users.delete(socket.id);
      unreadMessages.delete(user.name);
    }
    
    broadcastUserList();
  });

  function broadcastUserList() {
    const userList = Array.from(users.values());
    io.emit("user-list", userList);
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Servidor rodando em http://localhost:${PORT}`);
});