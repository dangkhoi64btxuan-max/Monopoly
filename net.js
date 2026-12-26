// Lightweight P2P WebRTC wrapper using PeerJS (host-authoritative)
const net = {
  mode: 'offline', // 'offline' | 'host' | 'client'
  peer: null,
  conns: [],       // host: connected guest DataConnections
  hostConn: null,  // client: DataConnection to host
  myPeerId: null,
  roomCode: null,
  lobbyPlayers: [], // [{ peerId, name, isBot }]

  cleanup() {
    if (this.peer) {
      try { this.peer.destroy(); } catch (_) {}
    }
    this.peer = null;
    this.conns = [];
    this.hostConn = null;
    this.myPeerId = null;
    this.roomCode = null;
    this.lobbyPlayers = [];
    this.mode = 'offline';
  },

  createHostRoom(hostName, onLobby, onAction, onError) {
    this.cleanup();
    this.mode = 'host';
    const code = 'CTP-' + Math.floor(1000 + Math.random() * 9000);
    this.roomCode = code;
    this.peer = new Peer(code);

    this.peer.on('open', (id) => {
      this.myPeerId = id;
      this.lobbyPlayers = [{ peerId: id, name: hostName || 'Chủ phòng', isBot: false }];
      onLobby(this.lobbyPlayers, code);
    });

    this.peer.on('connection', (conn) => {
      this.conns.push(conn);
      conn.on('data', (msg) => {
        if (msg.type === 'JOIN') {
          if (this.lobbyPlayers.length >= 4) {
            conn.send({ type: 'FULL' });
            return;
          }
          this.lobbyPlayers.push({ peerId: conn.peer, name: msg.name || 'Khách', isBot: false });
          conn.send({ type: 'ASSIGNED', peerId: conn.peer });
          this.broadcast({ type: 'LOBBY', players: this.lobbyPlayers });
          onLobby(this.lobbyPlayers, code);
        } else if (msg.type === 'ACTION') {
          onAction(msg.action, conn.peer);
        }
      });
      conn.on('close', () => {
        this.conns = this.conns.filter((c) => c !== conn);
        this.lobbyPlayers = this.lobbyPlayers.filter((p) => p.peerId !== conn.peer);
        this.broadcast({ type: 'LOBBY', players: this.lobbyPlayers });
        onLobby(this.lobbyPlayers, code);
      });
    });

    this.peer.on('error', (err) => onError(err));
  },

  joinRoom(code, guestName, onStatus, onLobby, onState) {
    this.cleanup();
    this.mode = 'client';
    this.roomCode = code.trim().toUpperCase();
    this.peer = new Peer();

    this.peer.on('open', (id) => {
      this.myPeerId = id;
      onStatus('Đang kết nối tới phòng ' + this.roomCode + '...');
      const conn = this.peer.connect(this.roomCode, { reliable: true });
      this.hostConn = conn;

      conn.on('open', () => {
        onStatus('Đã vào phòng! Đang chờ chủ phòng bắt đầu...');
        conn.send({ type: 'JOIN', name: guestName || 'Khách' });
      });

      conn.on('data', (msg) => {
        if (msg.type === 'FULL') {
          onStatus('Phòng đã đủ 4 người chơi!');
        } else if (msg.type === 'ASSIGNED') {
          this.myPeerId = msg.peerId;
        } else if (msg.type === 'LOBBY') {
          this.lobbyPlayers = msg.players;
          onLobby(msg.players);
        } else if (msg.type === 'STATE') {
          onState(msg.state);
        }
      });

      conn.on('close', () => onStatus('Mất kết nối với chủ phòng.'));
    });

    this.peer.on('error', (err) => {
      onStatus('Lỗi kết nối: ' + (err.message || err.type));
    });
  },

  broadcast(payload) {
    if (this.mode !== 'host') return;
    this.conns.forEach((c) => {
      if (c.open) c.send(payload);
    });
  },

  sendAction(action) {
    if (this.mode === 'client' && this.hostConn && this.hostConn.open) {
      this.hostConn.send({ type: 'ACTION', action });
    }
  }
};
