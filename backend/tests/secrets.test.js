const { getJwtSecret } = require('../src/config/secrets');

describe('getJwtSecret', () => {
  const saved = { secret: process.env.JWT_SECRET, env: process.env.NODE_ENV };
  afterEach(() => {
    if (saved.secret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = saved.secret;
    process.env.NODE_ENV = saved.env;
  });

  test('renvoie le secret configuré', () => {
    process.env.JWT_SECRET = 'un-secret-solide';
    expect(getJwtSecret()).toBe('un-secret-solide');
  });

  test('refuse l’absence de secret en production', () => {
    delete process.env.JWT_SECRET;
    process.env.NODE_ENV = 'production';
    expect(() => getJwtSecret()).toThrow(/JWT_SECRET manquant/);
  });

  test('tolère un secret de repli hors production', () => {
    delete process.env.JWT_SECRET;
    process.env.NODE_ENV = 'test';
    expect(getJwtSecret()).toBe('jwt_secret_dev');
  });
});
