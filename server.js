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

// Health check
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
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Server startup aborted:', err.message);
    process.exit(1);
  });
}

module.exports = { app, server, io };
