const request = require('supertest');

// CORS : en production, seules les origines du club (et celles ajoutées explicitement) sont acceptées.
// Une origine inconnue reçoit un 403 propre, jamais une erreur serveur.
function loadApp(env) {
  const saved = { ...process.env };
  let app;
  jest.isolateModules(() => {
    Object.assign(process.env, { JWT_SECRET: 'x', JWT_REFRESH_SECRET: 'y' }, env);
    ({ app } = require('../src/app'));
  });
  process.env = saved;
  return app;
}

describe('CORS en production', () => {
  const app = loadApp({ NODE_ENV: 'production', FRONTEND_URL: 'https://lemondedutravail.org' });

  it('accepte le site du club, avec ou sans www, et les requêtes sans origine', async () => {
    for (const origin of ['https://lemondedutravail.org', 'https://www.lemondedutravail.org']) {
      const res = await request(app).get('/health').set('Origin', origin);
      expect(res.status).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBe(origin);
    }
    expect((await request(app).get('/health')).status).toBe(200);
  });

  it('refuse proprement (403) une origine étrangère, y compris *.vercel.app', async () => {
    for (const origin of ['https://site-pirate.vercel.app', 'https://autre-site.example.com', 'http://localhost:3000']) {
      const res = await request(app).get('/health').set('Origin', origin);
      expect(res.status).toBe(403);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    }
  });

  it('accepte une origine ajoutée explicitement par CORS_EXTRA_ORIGINS', async () => {
    const withExtra = loadApp({ NODE_ENV: 'production', CORS_EXTRA_ORIGINS: 'https://apercu-lmt.vercel.app, https://autre.example.org' });
    const ok = await request(withExtra).get('/health').set('Origin', 'https://apercu-lmt.vercel.app');
    expect(ok.status).toBe(200);
    expect(ok.headers['access-control-allow-origin']).toBe('https://apercu-lmt.vercel.app');
    expect((await request(withExtra).get('/health').set('Origin', 'https://site-pirate.vercel.app')).status).toBe(403);
  });
});

describe('CORS hors production', () => {
  it('tolère les aperçus *.vercel.app pour le développement', async () => {
    const dev = loadApp({ NODE_ENV: 'development' });
    const res = await request(dev).get('/health').set('Origin', 'https://apercu.vercel.app');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe('https://apercu.vercel.app');
  });
});
