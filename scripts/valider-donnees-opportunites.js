#!/usr/bin/env node
// Valide les fichiers de scripts/data/opportunites (annonces, enrichissements, corrections) SANS toucher à aucune base de données.
// Usage : node scripts/valider-donnees-opportunites.js   (depuis la racine du dépôt)
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://x:x@127.0.0.1:1/x';
process.env.DIRECT_URL = process.env.DIRECT_URL || process.env.DATABASE_URL;
process.env.NODE_ENV = process.env.NODE_ENV || 'test';
const path = require('path');
const mod = require(path.join(__dirname, '..', 'backend', 'src', 'scripts', 'import-opportunities.js'));
const { items, errors: e1 } = mod.loadItems();
const { patches, errors: e2 } = mod.loadPatches();
const { corrections, verified, publish, errors: e3 } = mod.loadCorrections();
const errors = [...e1, ...e2, ...e3];
const slugs = new Set(items.map((i) => i.slug));
console.log(`annonces: ${items.length} · enrichissements: ${patches.length} · corrections: ${corrections.length} · confirmées sans changement: ${verified.length} · brouillons à publier: ${publish.length}`);
const noLink = items.filter((i) => i.linkChecked && !i.officialUrl).map((i) => i.slug);
if (noLink.length) errors.push(`linkChecked sans officialUrl : ${noLink.join(', ')}`);
if (errors.length) { errors.forEach((e) => console.error(`✖ ${e}`)); process.exit(1); }
console.log('✔ Fichiers valides');
process.exit(0);
