import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import path from 'path';
import { fileURLToPath } from 'url';
import { CORS_ORIGIN, NODE_ENV, PORT } from './config.ts';
import authRoutes from './routes/auth.routes.ts';
import articleRoutes from './routes/articles.routes.ts';
import { VERSION_INFO } from './version.ts';

// Express
const app = express();

// Get __dirname equivalent in ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Trust reverse proxies (Synology Reverse Proxy / Nginx)
app.set('trust proxy', 1);

// Security + essentials
app.use(
  helmet({
    // Content Security Policy - prevent XSS in auth popup
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"], // For inline styles in auth popup
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        frameSrc: ["'none'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },

    // Strict Transport Security - force HTTPS
    hsts: {
      maxAge: 31536000, // 1 year
      includeSubDomains: true,
      preload: true,
    },

    // Prevent clickjacking
    frameguard: {
      action: 'deny',
    },

    // Prevent MIME sniffing
    noSniff: true,

    // Disable X-Powered-By
    hidePoweredBy: true,

    // Referrer Policy
    referrerPolicy: {
      policy: 'strict-origin-when-cross-origin',
    },
  })
);

// Add custom security headers
app.use((req, res, next) => {
  // Prevent browsers from caching sensitive responses
  if (req.path.startsWith('/api/')) {
    res.setHeader(
      'Cache-Control',
      'no-store, no-cache, must-revalidate, private'
    );
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }

  // API-specific headers
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');

  next();
});

// CORS configuration for web and native applications
const corsOptions = {
  origin: (
    origin: string | undefined,
    callback: (err: Error | null, allow?: boolean) => void
  ) => {
    // Allow requests with no origin (native apps, mobile apps, Postman, etc.)
    if (!origin) {
      return callback(null, true);
    }

    // If CORS_ORIGIN is '*', allow all origins (bookmarklets)
    // Bookmarklets must use authentication tokens for security
    if (CORS_ORIGIN === '*') {
      return callback(null, true);
    }

    // Check if the origin matches the configured CORS_ORIGIN
    if (origin === CORS_ORIGIN) {
      return callback(null, true);
    }

    // If CORS_ORIGIN contains multiple origins (comma-separated)
    const allowedOrigins = CORS_ORIGIN.split(',').map((o) => o.trim());
    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    // Reject the request
    callback(new Error('Not allowed by CORS'));
  },
  credentials: true, // Allow credentials (for auth headers)
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
};

app.use(cors(corsOptions));
app.use(express.json());
app.use(morgan(NODE_ENV === 'production' ? 'combined' : 'dev'));

// Rate limit auth endpoints
const authLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 100 });
app.use('/api/v1/auth', authLimiter);

// Rate limit article creation
const articleCreateLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 50 });
app.use('/api/v1/articles', (req, res, next) => {
  if (req.method === 'POST') {
    return articleCreateLimiter(req, res, next);
  }
  next();
});

// Security middleware for bookmarklet requests
// Bookmarklets can only access authenticated endpoints (require valid JWT)
// This prevents unauthorized requests from arbitrary websites
app.use((req, res, next) => {
  // For CORS_ORIGIN='*' (bookmarklet mode), require authentication on state-changing requests
  // Exclude auth endpoints (login, signup, refresh) which need to be public
  const isAuthEndpoint = req.path.startsWith('/api/v1/auth/');

  if (
    CORS_ORIGIN === '*' &&
    ['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method) &&
    !isAuthEndpoint
  ) {
    const hdr = req.headers.authorization;
    if (!hdr?.startsWith('Bearer ')) {
      return res
        .status(401)
        .json({ error: 'Authentication required for this request' });
    }
  }
  next();
});

// Serve static auth popup files
app.use(
  '/auth',
  express.static(path.join(__dirname, 'public'), {
    setHeaders: (res, filepath) => {
      if (filepath.endsWith('.js')) {
        res.setHeader('Content-Type', 'application/javascript');
      }
    },
  })
);
app.get('/auth/popup', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'auth-popup.html'));
});

// Routes
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/articles', articleRoutes);

// Health & Version
app.get('/health', (_req, res) => res.json({ ok: true }));
app.get('/status', (_req, res) => res.json({ ok: true }));
app.get('/version', (_req, res) => res.json(VERSION_INFO));

// 404
app.use((_req, res) => res.status(404).json({ error: 'Route not found' }));

app.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`Kinchaku API listening on port ${PORT}`);
});
