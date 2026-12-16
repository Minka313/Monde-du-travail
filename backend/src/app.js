require('dotenv').config();
// Suivi des erreurs initialisé au plus tôt (inactif sans SENTRY_DSN)
require('./utils/monitoring').initMonitoring();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const cookieParser = require('cookie-parser');
const logger = require('./utils/logger');
const errorHandler = require('./middleware/errorHandler');
const { ForbiddenError } = require('./utils/errors');
const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const eventRoutes = require('./routes/events');
const jobRoutes = require('./routes/jobs');
const formationRoutes = require('./routes/formations');
const opportunityRoutes = require('./routes/opportunities');
const forumRoutes = require('./routes/forum');
const adminRoutes = require('./routes/admin');
const blogRoutes = require('./routes/blog');
const rbacRoutes = require('./routes/rbac');
const approvalRoutes = require('./routes/approvals');
const superDashboardRoutes = require('./routes/superDashboard');
const settingsRoutes = require('./routes/settings');
const twoFactorRoutes = require('./routes/twoFactorRoutes');
const statsRoutes = require('./routes/stats');
const organizationRoutes = require('./routes/organization');
const notificationRoutes = require('./routes/notifications');
const analyticsRoutes = require('./routes/analytics');
const uploadRoutes = require('./routes/upload');
const reportRoutes = require('./routes/reports');
const mentoringRoutes = require('./routes/mentoring');
const mentorDirectoryRoutes = require('./routes/mentorDirectory');
const mentorshipGoalRoutes = require('./routes/mentorshipGoals');
const listeningRoutes = require('./routes/listening');
const shareRoutes = require('./routes/share');
const communityRoutes = require('./routes/community');
const salonRoutes = require('./routes/salon');
const meetingRoutes = require('./routes/meetings');
const meRoutes = require('./routes/me');
const mentorApplicationRoutes = require('./routes/mentorApplications');
const prisma = require('./config/database');
const app = express();

// Faire confiance au reverse proxy (Vercel / AWS) pour extraire la véritable IP client
app.set('trust proxy', 1);

// ===== MIDDLEWARES GLOBAUX =====

// Sécurité des headers HTTP
app.use(helmet());

// CORS
const isProduction = process.env.NODE_ENV === 'production';
const allowedOrigins = isProduction
  ? [process.env.FRONTEND_URL || 'http://localhost:3000', 'https://lemondedutravail.org', 'https://www.lemondedutravail.org']
  : ['http://localhost:3000', 'http://localhost:3001', 'http://localhost:5500', 'http://localhost:5501', 'http://127.0.0.1:3000', 'http://127.0.0.1:5500', 'null'];

// Origines supplémentaires autorisées (ex. un déploiement de prévisualisation précis), séparées par des virgules.
// En production, les sous-domaines *.vercel.app ne sont PAS acceptés en bloc : n'importe qui peut en créer un.
const extraOrigins = (process.env.CORS_EXTRA_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean);

const corsOptions = {
  origin: (origin, callback) => {
    const vercelPreviewOk = !isProduction && typeof origin === 'string' && origin.endsWith('.vercel.app');
    if (!origin || allowedOrigins.includes(origin) || extraOrigins.includes(origin) || vercelPreviewOk) {
      callback(null, true);
    } else {
      // Refus propre (403) : une origine inconnue n'est pas une panne serveur et ne doit pas alerter Sentry
      callback(new ForbiddenError('Origine non autorisée'));
    }
  },
  credentials: true,
};

app.use(cors(corsOptions));

// Fix CORS for file:// protocol in development
if (!isProduction) {
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (!origin || origin === 'null' || origin === 'file://') {
      res.header('Access-Control-Allow-Origin', origin || 'null');
      res.header('Access-Control-Allow-Credentials', 'true');
      res.header('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
      res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    next();
  });
}

// Limitation du taux de requêtes
// 500 requêtes / 15 min : une navigation normale du site public fait
// 5-10 appels par page, 100 était trop bas pour la production.
// Le chat en direct patiente quelques secondes côté serveur puis se relance : il a son propre plafond
// (plusieurs personnes peuvent partager une même connexion), les autres appels gardent le plafond général.
const isLiveChatPoll = (req) => req.method === 'GET' && Boolean(req.query.wait) && /^\/salon\/channels\/[^/]+\/messages$/.test(req.path);
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 500,
  standardHeaders: true,
  legacyHeaders: false,
  skip: isLiveChatPoll,
  message: { success: false, message: 'Trop de requêtes, veuillez réessayer plus tard.' },
});
const liveChatLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 240,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => !isLiveChatPoll(req),
  message: { success: false, message: 'Trop de requêtes, veuillez réessayer plus tard.' },
});
app.use('/api/', limiter);
app.use('/api/', liveChatLimiter);

// Parsing du corps de la requête
// Les rapports du bureau (tableaux de trésorerie, PV) dépassent la limite générale
app.use('/api/reports', express.json({ limit: '300kb' }));
app.use('/api/mentoring', express.json({ limit: '300kb' }));
app.use('/api/salon', express.json({ limit: '60kb' }));
app.use('/api/meetings', express.json({ limit: '60kb' }));
app.use(express.json({ limit: '10kb' }));
app.use(express.urlencoded({ extended: true, limit: '10kb' }));
app.use(cookieParser());

// Mode maintenance (paramètre platform.maintenanceMode, bypass admin)
const { maintenanceMode } = require('./middleware/maintenance');
app.use('/api', maintenanceMode);

// ===== ROUTES =====

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

// Sitemap généré depuis le contenu publié (mis en cache 1 h par le CDN)
// Pages de détail avec leurs balises de partage (aperçus des liens partagés)
app.use('/', shareRoutes);

const SitemapService = require('./services/sitemapService');
app.get('/sitemap.xml', async (req, res, next) => {
  try {
    const xml = await SitemapService.build(`${req.protocol}://${req.get('host')}`);
    res.set('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
    res.type('application/xml').send(xml);
  } catch (error) {
    next(error);
  }
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/events', eventRoutes);
app.use('/api/jobs', jobRoutes);
app.use('/api/formations', formationRoutes);
app.use('/api/opportunities', opportunityRoutes);
app.use('/api/forum', forumRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/blog', blogRoutes);
app.use('/api/rbac', rbacRoutes);
app.use('/api/approvals', approvalRoutes);
app.use('/api/super-dashboard', superDashboardRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/admin/2fa', twoFactorRoutes);
app.use('/api/2fa', twoFactorRoutes);
app.use('/api/public-stats', statsRoutes);
app.use('/api/stats', statsRoutes);
app.use('/api/organization', organizationRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/mentoring', mentoringRoutes);
app.use('/api/mentors', mentorDirectoryRoutes);
app.use('/api/mentorship-goals', mentorshipGoalRoutes);
app.use('/api/listening', listeningRoutes);
app.use('/api/community', communityRoutes);
app.use('/api/salon', salonRoutes);
app.use('/api/meetings', meetingRoutes);
app.use('/api/me', meRoutes);
app.use('/api/mentor-applications', mentorApplicationRoutes);

// ===== GESTION DES ERREURS =====

// Route non trouvée
app.use('*', (req, res) => {
  res.status(404).json({
    success: false,
    message: `Route ${req.originalUrl} non trouvée`,
  });
});

// Gestionnaire d'erreurs global
app.use(errorHandler);

// ===== DÉMARRAGE DU SERVEUR =====

const PORT = process.env.PORT || 5000;

if (require.main === module) {
  const server = app.listen(PORT, () => {
    logger.info(`Serveur démarré sur le port ${PORT}`, {
      env: process.env.NODE_ENV,
      nodeEnv: process.env.NODE_ENV,
    });
    console.log(`Serveur démarré sur http://localhost:${PORT}`);
  });

  // Graceful shutdown
  const shutdown = () => {
    console.log('\nArrêt du serveur...');
    server.close(async () => {
      await prisma.$disconnect();
      console.log('Serveur arrêté');
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

module.exports = { app, prisma };