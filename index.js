// Global Process Handlers & Log Suppression
const originalStdoutWrite = process.stdout.write.bind(process.stdout);
const originalStderrWrite = process.stderr.write.bind(process.stderr);
const logger = require('./src/utils/logger');

process.on('unhandledRejection', (reason) => {
  logger.error('SYSTEM', `Unhandled Rejection: ${reason?.message || reason}`);
});

process.on('uncaughtException', (err) => {
  logger.error('SYSTEM', `Uncaught Exception: ${err?.message || err}`);
});

process.stdout.write = (chunk, encoding, callback) => {
  if (typeof chunk === 'string' && (
    chunk.includes('Closing stale open session') ||
    chunk.includes('Closing session') ||
    chunk.includes('Failed to decrypt message') ||
    chunk.includes('Session error') ||
    chunk.includes('Closing open session') ||
    chunk.includes('Removing old closed'))
  ) return true;
  return originalStdoutWrite(chunk, encoding, callback);
};

process.stderr.write = (chunk, encoding, callback) => {
  if (typeof chunk === 'string' && (
    chunk.includes('Closing stale open session') ||
    chunk.includes('Closing session:') ||
    chunk.includes('Failed to decrypt message') ||
    chunk.includes('Session error:') ||
    chunk.includes('Closing open session') ||
    chunk.includes('Removing old closed'))
  ) return true;
  return originalStderrWrite(chunk, encoding, callback);
};

// Main Application Modules
const http = require('http');
const app = require('./src/app');
const { PORT } = require('./src/config/constants');
const { startUserSessions } = require('./src/services/whatsapp.service');
const { initTelegramBot } = require('./src/bot/bot.service');
const { initWebSocketServer } = require('./src/services/ws.service');
const { initSocketIO } = require('./src/services/rat.service');

// Create HTTP Server for Express & WebSockets
const server = http.createServer(app);

// Inisialisasi WebSocket Server pada path /ws
initWebSocketServer(server);

// Inisialisasi Socket.io RAT Server
initSocketIO(server);

// Start Server & Bootstrap Services
server.listen(PORT, () => {
  logger.banner(PORT);
  logger.info('SERVER', `HTTP & WebSocket server listening on port ${PORT}`);

  // Inisialisasi WhatsApp Baileys user sessions (non-blocking, errors ignored)
  Promise.resolve().then(() => startUserSessions()).catch((err) => {
    logger.error('SERVER', `WhatsApp sessions init failed (non-fatal): ${err?.message || err}`);
  });

  // Inisialisasi Telegram Bot (non-blocking)
  try {
    initTelegramBot();
  } catch (err) {
    logger.error('SERVER', `Telegram bot init failed (non-fatal): ${err?.message || err}`);
  }

  logger.info('SERVER', 'All services initialized and ready');
});