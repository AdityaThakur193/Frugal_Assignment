// The app under test: serves board.html and streams one binary packet per second.
import express from 'express';
import { WebSocketServer } from 'ws';
import { fileURLToPath } from 'node:url';
import { encodePacket } from './packet.js';

export const TILE_COUNT = 9;

export async function startServer() {
  const app = express();
  app.get('/', (_req, res) => res.sendFile(fileURLToPath(new URL('./board.html', import.meta.url))));

  const http = await new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server));
  });

  const sockets = new WebSocketServer({ server: http, path: '/stream' });
  sockets.on('connection', (socket) => {
    let seq = 0;
    const sendNext = () => {
      // price is a decimal; balance is a whole number of paise
      socket.send(encodePacket({ seq, tile: seq, price: 100 + seq * 7.25, balance: 50_000 + seq * 1_000 }));
      seq += 1;
      if (seq === TILE_COUNT) clearInterval(timer);
    };
    const timer = setInterval(sendNext, 1000);
    sendNext();
    socket.on('close', () => clearInterval(timer));
  });

  return {
    url: `http://127.0.0.1:${http.address().port}/`,
    close: () => {
      sockets.clients.forEach((client) => client.terminate());
      http.close();
    },
  };
}
