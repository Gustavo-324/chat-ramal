const socket = io();
let localStream;
let peerConnection;
let myName = "";
let currentChatUser = null;
let remoteSocketId = null;
let isInCall = false;
let pendingOffer = null;
let chatHistories = new Map();
let unreadMessages = new Map(); // Armazena mensagens não lidas por usuário

const config = { 
  iceServers: [{ 
    urls: "stun:stun.l.google.com:19302" 
  }] 
};
const ringtone = document.getElementById("ringtone");

// Inicializa microfone sem bloquear o uso do app
async function initMicrofone() {
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ 
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      } 
    });
    document.getElementById("localAudio").srcObject = localStream;
    hideMicrophoneAlert();
    return true;
  } catch (e) {
    console.warn("Microfone não disponível:", e);
    showMicrophoneAlert();
    return false;
  }
}

function showMicrophoneAlert() {
  let alert = document.getElementById('microphoneAlert');
  if (!alert) {
    alert = document.createElement('div');
    alert.id = 'microphoneAlert';
    alert.className = 'microphone-alert';
    alert.innerHTML = `
      <i class="fas fa-microphone-slash"></i>
      Microfone não disponível. Você pode usar o chat normalmente, 
      mas as chamadas de voz não funcionarão.
      <button onclick="retryMicrophone()">Tentar Novamente</button>
    `;
    document.querySelector('.main').insertBefore(alert, document.querySelector('.main').firstChild);
  }
}

function hideMicrophoneAlert() {
  const alert = document.getElementById('microphoneAlert');
  if (alert) {
    alert.remove();
  }
}

async function retryMicrophone() {
  await initMicrofone();
}

// Registro do usuário
async function register() {
  myName = document.getElementById("name").value.trim();
  if (!myName) return alert("Digite seu nome!");
  
  // Tenta inicializar microfone mas não bloqueia se falhar
  await initMicrofone();
  
  socket.emit("register", { name: myName });
  
  // Atualiza informações do usuário
  document.getElementById("myProfile").textContent = getInitials(myName);
  document.getElementById("myName").textContent = myName;
  
  // Mostra a tela principal
  document.querySelector(".register").classList.add("hidden");
  document.querySelector(".main").classList.remove("hidden");
}

// Retorna iniciais do nome
function getInitials(name) {
  const parts = name.split(" ");
  if (parts.length === 1) return parts[0][0].toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

// Atualiza lista de usuários
socket.on("user-list", users => {
  const ul = document.getElementById("userList");
  ul.innerHTML = "";
  
  users.forEach(u => {
    if (u.socketId === socket.id) return;
    
    const li = document.createElement("li");
    li.className = "user-item";
    li.dataset.userName = u.name;
    
    const userInfo = document.createElement("div");
    userInfo.className = "user-info-container";
    
    const profile = document.createElement("div");
    profile.className = "profile-circle";
    profile.textContent = getInitials(u.name);

    const onlineIndicator = document.createElement("div");
    onlineIndicator.className = "online-indicator";

    const nameSpan = document.createElement("span");
    nameSpan.className = "user-name";
    nameSpan.textContent = u.name;

    userInfo.appendChild(profile);
    userInfo.appendChild(onlineIndicator);
    userInfo.appendChild(nameSpan);
    
    const actions = document.createElement("div");
    actions.className = "user-actions";
    
    // Botão de ligação com ícone de telefone
    const callBtn = document.createElement("button");
    callBtn.className = "call-btn";
    callBtn.innerHTML = '<i class="fas fa-phone"></i>';
    callBtn.title = `Ligar para ${u.name}`;
    callBtn.onclick = (e) => {
      e.stopPropagation();
      callUser(u);
    };
    actions.appendChild(callBtn);
    
    li.appendChild(userInfo);
    li.appendChild(actions);
    
    // Adiciona badge de mensagens não lidas se houver
    const unreadCount = unreadMessages.get(u.name) || 0;
    if (unreadCount > 0) {
      const badge = document.createElement("div");
      badge.className = "unread-badge";
      badge.textContent = unreadCount > 9 ? "9+" : unreadCount;
      li.appendChild(badge);
    }
    
    // Click para selecionar chat
    li.onclick = () => selectChat(u);
    
    ul.appendChild(li);
  });
});

// Atualiza mensagens não lidas
socket.on("unread-update", (unreadData) => {
  unreadMessages.clear();
  unreadData.forEach(([userName, count]) => {
    unreadMessages.set(userName, count);
  });
  updateUnreadBadges();
});

function updateUnreadBadges() {
  const userItems = document.querySelectorAll('.user-item');
  userItems.forEach(item => {
    const userName = item.dataset.userName;
    const existingBadge = item.querySelector('.unread-badge');
    
    if (existingBadge) {
      existingBadge.remove();
    }
    
    const unreadCount = unreadMessages.get(userName) || 0;
    if (unreadCount > 0) {
      const badge = document.createElement("div");
      badge.className = "unread-badge";
      badge.textContent = unreadCount > 9 ? "9+" : unreadCount;
      item.appendChild(badge);
    }
  });
}

// Seleciona chat com usuário
async function selectChat(user) {
  currentChatUser = user;
  
  // Atualiza header do chat com botão de ligação
  document.getElementById("chatHeader").innerHTML = `
    <div class="chat-header-info">
      <i class="fas fa-comments"></i> Chat com ${user.name}
    </div>
    <button class="chat-call-btn" onclick="callUser(currentChatUser)" title="Ligar para ${user.name}">
      <i class="fas fa-phone"></i>
    </button>
  `;
  
  // Zera mensagens não lidas para este usuário
  unreadMessages.set(user.name, 0);
  updateUnreadBadges();
  
  // Solicita atualização do servidor
  socket.emit("get-unread-messages", myName);
  
  // Carrega histórico do chat
  const chatKey = getChatKey(myName, user.name);
  if (chatHistories.has(chatKey)) {
    displayChatHistory(chatHistories.get(chatKey));
  } else {
    socket.emit("request-chat-history", {
      user1: myName,
      user2: user.name,
      withUser: user.name
    });
  }
}

// Recebe histórico do chat
socket.on("chat-history", data => {
  if (!currentChatUser || data.withUser !== currentChatUser.name) return;
  
  const chatKey = getChatKey(myName, data.withUser);
  chatHistories.set(chatKey, data.messages);
  displayChatHistory(data.messages);
});

// Exibe histórico do chat
function displayChatHistory(messages) {
  const chatBox = document.getElementById("chatBox");
  chatBox.innerHTML = "";
  
  messages.forEach(msg => {
    addMessageToChat(msg.from, msg.text, msg.from === myName);
  });
}

// Envia mensagem (SEM duplicação)
function sendMsg() {
  const msgInput = document.getElementById("msg");
  const text = msgInput.value.trim();
  if (!text || !currentChatUser) return;
  
  // Salva localmente primeiro
  const chatKey = getChatKey(myName, currentChatUser.name);
  if (!chatHistories.has(chatKey)) {
    chatHistories.set(chatKey, []);
  }
  
  const message = {
    from: myName,
    text: text,
    timestamp: new Date().toISOString()
  };
  
  chatHistories.get(chatKey).push(message);
  
  // Exibe a mensagem localmente (apenas uma vez)
  addMessageToChat(myName, text, true);
  
  // Envia para o destinatário (não envia de volta para si mesmo)
  socket.emit("chatMessage", { 
    from: myName, 
    toSocketId: currentChatUser.socketId,
    targetName: currentChatUser.name,
    text 
  });
  
  msgInput.value = "";
}

// Adiciona mensagem ao chat (apenas exibição)
function addMessageToChat(sender, text, isOwn = false) {
  const chatBox = document.getElementById("chatBox");
  const msgDiv = document.createElement("div");
  msgDiv.className = `message ${isOwn ? 'own-message' : 'other-message'}`;
  
  const senderSpan = document.createElement("span");
  senderSpan.className = "sender-name";
  senderSpan.textContent = isOwn ? "Você" : sender;
  
  const p = document.createElement("p");
  p.textContent = text;
  
  const timeSpan = document.createElement("span");
  timeSpan.className = "message-time";
  timeSpan.textContent = new Date().toLocaleTimeString([], { 
    hour: '2-digit', 
    minute: '2-digit' 
  });
  
  msgDiv.appendChild(senderSpan);
  msgDiv.appendChild(p);
  msgDiv.appendChild(timeSpan);
  chatBox.appendChild(msgDiv);
  chatBox.scrollTop = chatBox.scrollHeight;
}

// Recebe mensagem (apenas do outro usuário)
socket.on("chatMessage", data => {
  // Salva no histórico local
  const chatKey = getChatKey(myName, data.from);
  if (!chatHistories.has(chatKey)) {
    chatHistories.set(chatKey, []);
  }
  
  const message = {
    from: data.from,
    text: data.text,
    timestamp: new Date().toISOString()
  };
  
  chatHistories.get(chatKey).push(message);
  
  // Exibe apenas se estiver no chat correto
  if (currentChatUser && currentChatUser.name === data.from) {
    addMessageToChat(data.from, data.text, false);
  }
});

// Gera chave única para o chat
function getChatKey(user1, user2) {
  return [user1, user2].sort().join('_');
}

// Cria conexão peer
function createPeerConnection(remoteId) {
  const pc = new RTCPeerConnection(config);
  
  if (localStream) {
    localStream.getTracks().forEach(track => {
      pc.addTrack(track, localStream);
    });
  }

  pc.onicecandidate = e => {
    if (e.candidate) {
      socket.emit("webrtc-icecandidate", { 
        toSocketId: remoteId, 
        candidate: e.candidate 
      });
    }
  };

  pc.ontrack = e => {
    document.getElementById("remoteAudio").srcObject = e.streams[0];
  };

  pc.onconnectionstatechange = () => {
    console.log("Estado da conexão:", pc.connectionState);
    if (pc.connectionState === "connected") {
      isInCall = true;
      document.getElementById("callControls").classList.remove("hidden");
      document.getElementById("callStatus").textContent = `Em chamada com ${currentChatUser.name}`;
    } else if (pc.connectionState === "disconnected" || pc.connectionState === "failed") {
      endCall();
    }
  };

  return pc;
}

// Inicia chamada
async function callUser(user) {
  if (!localStream) {
    const success = await initMicrofone();
    if (!success) {
      alert("Microfone não disponível. Não é possível fazer chamadas.");
      return;
    }
  }
  
  if (isInCall) return alert("Você já está em chamada!");
  
  remoteSocketId = user.socketId;
  currentChatUser = user;
  
  try {
    peerConnection = createPeerConnection(remoteSocketId);
    const offer = await peerConnection.createOffer();
    await peerConnection.setLocalDescription(offer);
    
    socket.emit("webrtc-offer", { 
      toSocketId: remoteSocketId, 
      fromName: myName, 
      sdp: offer 
    });
    
    document.getElementById("callControls").classList.remove("hidden");
    document.getElementById("callStatus").textContent = `Chamando ${user.name}...`;
    
    // Timeout para chamada não atendida
    setTimeout(() => {
      if (!isInCall && peerConnection) {
        alert("Chamada não atendida");
        endCall();
      }
    }, 30000);
    
  } catch (error) {
    console.error("Erro na chamada:", error);
    alert("Erro ao iniciar chamada: " + error.message);
  }
}

// Recebe oferta de chamada
socket.on("webrtc-offer", async data => {
  if (isInCall) {
    socket.emit("webrtc-reject", { toSocketId: data.fromSocketId });
    return;
  }
  
  remoteSocketId = data.fromSocketId;
  pendingOffer = data.sdp;

  // Mostra tela de chamada recebida
  const callDiv = document.getElementById("incomingCall");
  document.getElementById("callerProfile").textContent = getInitials(data.fromName);
  document.getElementById("callerName").textContent = data.fromName;
  callDiv.classList.remove("hidden");
  
  ringtone.play().catch(e => console.log("Ringtone error:", e));
});

// Atende chamada
async function answerCall() {
  if (!localStream) {
    const success = await initMicrofone();
    if (!success) {
      alert("Microfone não disponível. Não é possível atender chamadas.");
      rejectCall();
      return;
    }
  }
  
  ringtone.pause();
  document.getElementById("incomingCall").classList.add("hidden");
  
  try {
    peerConnection = createPeerConnection(remoteSocketId);
    await peerConnection.setRemoteDescription(new RTCSessionDescription(pendingOffer));
    
    const answer = await peerConnection.createAnswer();
    await peerConnection.setLocalDescription(answer);
    
    socket.emit("webrtc-answer", { 
      toSocketId: remoteSocketId, 
      sdp: answer 
    });
    
    isInCall = true;
    document.getElementById("callControls").classList.remove("hidden");
    document.getElementById("callStatus").textContent = `Em chamada`;
    
  } catch (error) {
    console.error("Erro ao atender:", error);
    rejectCall();
  }
}

// Recusa chamada
function rejectCall() {
  ringtone.pause();
  document.getElementById("incomingCall").classList.add("hidden");
  socket.emit("webrtc-reject", { toSocketId: remoteSocketId });
  resetCall();
}

// Encerra chamada
function endCall() {
  socket.emit("webrtc-endcall", { toSocketId: remoteSocketId });
  resetCall();
}

// Reseta estado da chamada
function resetCall() {
  if (peerConnection) {
    peerConnection.close();
    peerConnection = null;
  }
  isInCall = false;
  remoteSocketId = null;
  pendingOffer = null;
  document.getElementById("callControls").classList.add("hidden");
  document.getElementById("remoteAudio").srcObject = null;
}

// WebRTC Handlers
socket.on("webrtc-answer", async data => {
  if (!peerConnection) return;
  await peerConnection.setRemoteDescription(new RTCSessionDescription(data.sdp));
});

socket.on("webrtc-icecandidate", async data => {
  if (!peerConnection) return;
  await peerConnection.addIceCandidate(new RTCIceCandidate(data.candidate));
});

socket.on("webrtc-rejected", () => {
  alert("Chamada recusada");
  resetCall();
});

socket.on("webrtc-endcall", () => {
  alert("Chamada encerrada");
  resetCall();
});

// Fim da chamada (para quem está ligando)
socket.on("call-ended", () => {
  alert("Chamada encerrada");
  resetCall();
});

// Event Listeners
document.getElementById("msg").addEventListener("keypress", function(e) {
  if (e.key === "Enter") sendMsg();
});

document.getElementById("name").addEventListener("keypress", function(e) {
  if (e.key === "Enter") register();
});

// Solicita mensagens não lidas ao conectar
socket.on("connect", () => {
  if (myName) {
    socket.emit("get-unread-messages", myName);
  }
});