import io from "socket.io-client";

// Config
import Config from "@config";

// Utils
import TokenStorage from "@utils/tokenStorage";

// Lib
import { refreshAccessToken } from "@lib/authSession";

let _socket = null;
let _listeners = [];

// An access token lasts 15 minutes. When the server turns an old one down, socket.io stops trying,
// so the token is renewed once and the connection opened again.
function renewTokenWhenRejected(socket) {
  const state = { renewed: false };

  socket.on("connect", () => {
    state.renewed = false;
  });
  socket.on("connect_error", async () => {
    if (socket.active || state.renewed) return;
    state.renewed = true;
    const refreshToken = await TokenStorage.getRefreshToken();
    if (!refreshToken) return;
    try {
      await refreshAccessToken(refreshToken);
      if (socket === _socket) socket.connect();
    } catch {
      // the next request to the server renews the token or signs the user out
    }
  });
}

function connect() {
  if (_socket?.connected) return;
  _socket = io(Config.API_SERVICE_URL, {
    auth: (send) => TokenStorage.getAccessToken().then((token) => send({ token })),
    transports: ["websocket"],
  });
  renewTokenWhenRejected(_socket);
  _listeners.forEach(({ event, cb }) => _socket.on(event, cb));
}

function disconnect() {
  _socket?.disconnect();
  _socket = null;
}

function on(event, cb) {
  _listeners.push({ event, cb });
  _socket?.on(event, cb);
}

function off(event, cb) {
  _listeners = _listeners.filter((l) => !(l.event === event && l.cb === cb));
  _socket?.off(event, cb);
}

function clearListeners() {
  _listeners = [];
}

function reconnect() {
  disconnect();
  connect();
}

function isConnected() {
  return Boolean(_socket?.connected);
}

const socketClient = { connect, disconnect, on, off, reconnect, isConnected, clearListeners };

export default socketClient;
