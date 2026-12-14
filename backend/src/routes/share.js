/**
 * @file share.js
 * @description Pages de détail (formation, ressource, métier) servies avec leurs balises de partage : titre, description,
 * image (aperçu WhatsApp, Facebook, X, LinkedIn), adresse canonique et données structurées. Les robots de partage
 * n'exécutent pas le JavaScript : sans ce rendu côté serveur, tous les liens partagés afficheraient le même aperçu.
 * Aucune donnée privée : uniquement le contenu déjà public de la fiche. En cas de doute (fiche inconnue, erreur),
 * la page est servie telle quelle et son script fait le reste.
 */
const fs = require('fs');
const path = require('path');
const express = require('express');
const prisma = require('../config/database');
const logger = require('../utils/logger');

const router = express.Router();
const SITE = 'https://lemondedutravail.org';
const DEFAULT_IMAGE = `${SITE}/frontend/images/og-lemondedutravail.jpg`;
const SLUG = /^[a-z0-9][a-z0-9-]{0,120}$/i;
const FRONT_DIR = path.resolve(__dirname, '../../../frontend');
const CACHE_MS = 5 * 60 * 1000;
const templates = new Map();

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clip = (text, n) => {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};
const absImage = (src, fallback = DEFAULT_IMAGE) => {
  if (typeof src === 'string' && /^https:\/\//i.test(src)) return src;
  if (typeof src === 'string' && /^[\w./-]+\.(webp|png|jpe?g)$/i.test(src) && !src.includes('..')) return `${SITE}/frontend/${src.replace(/^\/+/, '').replace(/^frontend\//, '')}`;
  return fallback;
};

/** Le fichier de la page : sur le disque (poste local, tests) sinon depuis le site déployé */
async function readFrontFile(rel) {
  const entry = templates.get(rel);
  if (entry && Date.now() - entry.at < CACHE_MS) return entry.text;
  let text = null;
  try { text = fs.readFileSync(path.join(FRONT_DIR, rel), 'utf8'); } catch (_) { /* hors du paquet : on passe par le réseau */ }
  if (text == null) {
    const base = (process.env.FRONTEND_URL || SITE).replace(/\/$/, '');
    const res = await fetch(`${base}/frontend/${rel}`);
    if (!res.ok) throw new Error(`Fichier introuvable : ${rel} (${res.status})`);
    text = await res.text();
  }
  templates.set(rel, { text, at: Date.now() });
  return text;
}

const RESOLVERS = {
  async formation(slug) {
    const f = await prisma.formation.findFirst({ where: { status: 'PUBLISHED', OR: [{ slug }, { id: slug }] } });
    if (!f) return null;
    const url = `${SITE}/formation-detail?slug=${encodeURIComponent(f.slug || f.id)}`;
    const description = clip(f.description, 200);
    return {
      title: `${f.title} — Fiche formation WOW | Le Monde du Travail`,
      description,
      image: absImage(f.image, `${SITE}/frontend/images/formations_hero.webp`),
      url,
      type: 'article',
      jsonld: {
        '@context': 'https://schema.org',
        '@type': 'Course',
        name: f.title,
        description,
        url,
        inLanguage: 'fr',
        provider: { '@type': 'Organization', name: 'Le Monde du Travail', sameAs: SITE },
      },
    };
  },
  async ressource(key) {
    const o = await prisma.opportunity.findFirst({ where: { status: 'PUBLISHED', OR: [{ slug: key }, { id: key }] }, select: { slug: true, id: true, title: true, summary: true, organization: true, image: true } });
    if (!o) return null;
    return {
      title: `${o.title} — Ressources | Le Monde du Travail`,
      description: clip(o.summary || `${o.organization} : conditions, dossier, calendrier et lien officiel vérifié par le club.`, 200),
      image: absImage(o.image),
      url: `${SITE}/ressource?slug=${encodeURIComponent(o.slug || o.id)}`,
      type: 'article',
    };
  },
  async metier(slug) {
    if (!SLUG.test(slug)) return null;
    let data;
    try { data = JSON.parse(await readFrontFile(`data/jobs/${slug}.json`)); } catch (_) { return null; }
    const job = data && data.job;
    if (!job || !job.title) return null;
    return {
      title: `${job.title} — Fiche métier & orientation | Le Monde du Travail`,
      description: clip(job.shortDescription || job.simpleDefinition, 200),
      image: absImage(job.image, `${SITE}/frontend/images/orientation.webp`),
      url: `${SITE}/job-detail?slug=${encodeURIComponent(job.slug || slug)}`,
      type: 'article',
    };
  },
};

/** Remplace les balises de partage de la page par celles de la fiche */
function injectHead(html, meta) {
  const dropped = html
    .replace(/<title[^>]*>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\s+name="description"[^>]*>\s*/i, '')
    .replace(/<link\s+rel="canonical"[^>]*>\s*/i, '')
    .replace(/<meta\s+property="og:(title|description|url|image|type)"[^>]*>\s*/gi, '')
    .replace(/<meta\s+name="twitter:(title|description|image|card)"[^>]*>\s*/gi, '');
  const block = [
    `<title id="pageTitle">${esc(meta.title)}</title>`,
    `<meta name="description" id="metaDescription" content="${esc(meta.description)}">`,
    `<link rel="canonical" id="canonicalLink" href="${esc(meta.url)}">`,
    `<meta property="og:type" content="${esc(meta.type || 'article')}">`,
    `<meta property="og:url" id="ogUrl" content="${esc(meta.url)}">`,
    `<meta property="og:title" id="ogTitle" content="${esc(meta.title)}">`,
    `<meta property="og:description" id="ogDescription" content="${esc(meta.description)}">`,
    `<meta property="og:image" id="ogImage" content="${esc(meta.image)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${esc(meta.title)}">`,
    `<meta name="twitter:description" content="${esc(meta.description)}">`,
    `<meta name="twitter:image" content="${esc(meta.image)}">`,
  ];
  if (meta.jsonld) block.push(`<script type="application/ld+json">${JSON.stringify(meta.jsonld).replace(/</g, '\\u003c')}</script>`);
  return dropped.replace(/<head([^>]*)>/i, (m) => `${m}\n    ${block.join('\n    ')}`);
}

function serve(kind, file) {
  return async (req, res) => {
    try {
      let html = await readFrontFile(file);
      const slug = String(req.query.slug || req.query.id || req.query.job || '').trim();
      if (slug && SLUG.test(slug)) {
        try {
          const meta = await RESOLVERS[kind](slug);
          if (meta) html = injectHead(html, meta);
        } catch (error) {
          logger.warn(`[Partage] balises non injectées (${kind}/${slug}) : ${error.message}`);
        }
      }
      // Ces pages sont des pages statiques comme les autres : pas de CSP restrictive de l'API
      ['Content-Security-Policy', 'Cross-Origin-Embedder-Policy', 'Cross-Origin-Opener-Policy', 'Cross-Origin-Resource-Policy', 'Origin-Agent-Cluster'].forEach((h) => res.removeHeader(h));
      res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600' });
      res.send(html);
    } catch (error) {
      // Filet de sécurité : si la page ne peut pas être préparée, on renvoie vers le fichier statique d'origine
      logger.warn(`[Partage] page ${file} servie telle quelle : ${error.message}`);
      const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
      res.redirect(302, `/frontend/${file}${qs}`);
    }
  };
}

router.get(['/formation-detail', '/formation-detail.html'], serve('formation', 'formation-detail.html'));
router.get(['/ressource', '/ressource.html'], serve('ressource', 'ressource.html'));
router.get(['/job-detail', '/job-detail.html', '/metier', '/metier.html'], serve('metier', 'job-detail.html'));

module.exports = router;
module.exports.injectHead = injectHead;
