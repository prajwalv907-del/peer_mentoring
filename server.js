require('dotenv').config();

const path = require('path');
const http = require('http');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const { Server } = require('socket.io');

const connectDB = require('./config/db');
const { sanitizeRequest } = require('./middleware/authMiddleware');
const initChatSocket = require('./sockets/chatSocket');
const { isDriveConfigured } = require('./services/googleDriveService');

const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const resourceRoutes = require('./routes/resourceRoutes');
const requestRoutes = require('./routes/requestRoutes');
const chatRoutes = require('./routes/chatRoutes');
const sessionRoutes = require('./routes/sessionRoutes');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  pingTimeout: 60000,
  cors: {
    origin: false
  }
});

if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
        imgSrc: ["'self'", 'data:'],
        mediaSrc: ["'self'", 'https:'],
        frameSrc: ["'self'", 'https://www.youtube.com', 'https://player.vimeo.com', 'https://drive.google.com', 'https://docs.google.com'],
        connectSrc: ["'self'", 'ws:', 'wss:']
      }
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' }
  })
);

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 400,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again shortly.' }
});

app.use(express.json({ limit: '200kb' }));
app.use(express.urlencoded({ extended: false, limit: '200kb' }));
app.use(cookieParser());
app.use(sanitizeRequest);

// Serve local Lucide Icons bundle
app.use(
  '/vendor/lucide',
  express.static(path.join(__dirname, 'node_modules', 'lucide', 'dist', 'umd'))
);

// Serve frontend static assets
app.use(express.static(path.join(__dirname, 'public')));

// Initialize Socket.IO real-time messaging
const { isUserOnline } = initChatSocket(io);
app.set('io', io);
app.set('isUserOnline', isUserOnline);

// Public lightweight health check for Render self-ping and external monitors (e.g. UptimeRobot).
// Performs no database queries or Google Drive API calls.
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString()
  });
});

// Existing API health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    driveConfigured: isDriveConfigured(),
    timestamp: new Date().toISOString()
  });
});

// Mount API routes
app.use('/api', apiLimiter);
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/resources', resourceRoutes);
app.use('/api/requests', requestRoutes);
app.use('/api/messages', chatRoutes);
app.use('/api/sessions', sessionRoutes);

app.use('/api/*', (req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.use((err, req, res, next) => {
  console.error('Unhandled server error:', err.message);
  if (res.headersSent) return next(err);
  const status = err.status || 500;
  return res.status(status).json({
    error: status >= 500 ? 'An unexpected server error occurred.' : err.message
  });
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

const PORT = Number(process.env.PORT) || 3000;
const SELF_PING_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes
const SELF_PING_TIMEOUT_MS = 10 * 1000; // 10 seconds

let keepAliveTimer = null;
let isPinging = false;

async function pingHealthEndpoint(healthUrl) {
  if (isPinging) return;
  isPinging = true;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), SELF_PING_TIMEOUT_MS);

  try {
    const response = await fetch(healthUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: { 'User-Agent': 'CampusBridge-SelfPing/1.0' }
    });
    if (!response.ok) {
      console.warn(`Self-ping received non-OK status ${response.status} from ${healthUrl}`);
    }
  } catch (err) {
    const reason = err && err.name === 'AbortError' ? 'request timed out' : err.message;
    console.warn(`Self-ping failed (${healthUrl}): ${reason}`);
  } finally {
    clearTimeout(timeoutId);
    isPinging = false;
  }
}

function startSelfPing() {
  if (process.env.NODE_ENV !== 'production') {
    return null;
  }
  if (keepAliveTimer) {
    return keepAliveTimer;
  }

  const baseUrl = (process.env.RENDER_EXTERNAL_URL || process.env.RENDER_URL || '').trim().replace(/\/+$/, '');
  if (!baseUrl) {
    console.warn('Self-ping skipped: neither RENDER_EXTERNAL_URL nor RENDER_URL is configured.');
    return null;
  }

  let healthUrl;
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Invalid protocol');
    }
    healthUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}/health`;
  } catch {
    console.warn('Self-ping skipped: invalid RENDER_EXTERNAL_URL / RENDER_URL value.');
    return null;
  }

  keepAliveTimer = setInterval(() => {
    pingHealthEndpoint(healthUrl);
  }, SELF_PING_INTERVAL_MS);

  if (typeof keepAliveTimer.unref === 'function') {
    keepAliveTimer.unref();
  }

  console.log(`Self-ping enabled every 10 minutes -> ${healthUrl}`);
  return keepAliveTimer;
}

function stopSelfPing() {
  if (keepAliveTimer) {
    clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
}

async function startServer() {
  if (!process.env.JWT_SECRET) {
    console.warn('WARNING: JWT_SECRET is not set. Authentication will fail until configured in .env.');
  }
  if (!isDriveConfigured()) {
    console.warn(
      'NOTE: Google Drive API v3 storage is not yet configured. External URLs work; file uploads require GOOGLE_DRIVE_* vars in .env.'
    );
  }

  await connectDB();

  server.listen(PORT, () => {
    console.log(`Peer Mentoring server running on http://localhost:${PORT}`);
    startSelfPing();
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Server startup aborted:', err.message);
    process.exit(1);
  });
}

module.exports = { app, server, io, startSelfPing, stopSelfPing };
