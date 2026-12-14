#!/usr/bin/env node
/**
 * Import des annonces « Concours & opportunités » depuis scripts/data/opportunites/*.json.
 *
 *   node src/scripts/import-opportunities.js            crée les annonces absentes (par slug)
 *   node src/scripts/import-opportunities.js --update   met aussi à jour le contenu des annonces existantes
 *   node src/scripts/import-opportunities.js --update --fields=domains,location
 *                                                       ne met à jour que ces champs (le reste est conservé)
 *   node src/scripts/import-opportunities.js --dry      vérifie les fichiers sans rien écrire
 *   node src/scripts/import-opportunities.js --enrich   complète les annonces existantes avec
 *                                                       enrichissements/*.json, champ vide par champ vide
 *
 * Par défaut, une annonce déjà présente n'est jamais modifiée : les corrections faites
 * dans l'espace admin sont conservées. Chaque annonce est validée avec les mêmes règles
 * que l'API d'administration. Une annonce dont le lien officiel a été contrôlé
 * (linkChecked) est publiée ; les autres restent en brouillon pour vérification.
 */
const fs = require('fs');
const path = require('path');
const { z } = require('zod');
const prisma = require('../config/database');
const OpportunityService = require('../services/opportunityService');
const { fields } = require('../services/opportunityFields');

const DATA_DIR = path.resolve(__dirname, '..', '..', '..', 'scripts', 'data', 'opportunites');
const itemSchema = z.object({
  ...fields,
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'slug en minuscules et tirets'),
  linkChecked: z.boolean().optional(),
}).strict();

function loadItems() {
  const files = fs.readdirSync(DATA_DIR).filter((f) => f.endsWith('.json')).sort();
  const items = [];
  const errors = [];
  for (const file of files) {
    const { items: list = [], defaultSourceNote } = JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'));
    list.forEach((raw, index) => {
      const parsed = itemSchema.safeParse(raw);
      if (!parsed.success) {
        errors.push(`${file} #${index + 1} (${raw.slug || raw.title}) : ${parsed.error.errors.map((e) => `${e.path.join('.')} ${e.message}`).join(' ; ')}`);
        return;
      }
      items.push({ ...parsed.data, sourceNote: parsed.data.sourceNote || defaultSourceNote || null, file });
    });
  }
  const seen = new Set();
  items.forEach((it) => {
    if (seen.has(it.slug)) errors.push(`slug en double : ${it.slug}`);
    seen.add(it.slug);
  });
  return { items, errors };
}

async function run({ update = false, dry = false, only = null } = {}) {
  const { items, errors } = loadItems();
  if (errors.length) {
    errors.forEach((e) => console.error(`✖ ${e}`));
    throw new Error(`${errors.length} annonce(s) invalide(s) : rien n'a été importé`);
  }
  if (dry) {
    console.log(`✔ ${items.length} annonces valides (aucune écriture)`);
    return { created: 0, updated: 0, skipped: 0, total: items.length };
  }

  const author = await prisma.user.findFirst({ where: { role: 'ULTRA_ADMIN' }, select: { id: true } });
  const now = new Date();
  const stats = { created: 0, updated: 0, skipped: 0, total: items.length };

  for (const item of items) {
    const { slug, linkChecked } = item;
    // file et markVerified ne sont pas des champs de l'annonce
    const input = { ...item };
    ['slug', 'linkChecked', 'file', 'markVerified'].forEach((key) => delete input[key]);
    const data = OpportunityService.buildData(input);
    const existing = await prisma.opportunity.findUnique({ where: { slug }, select: { id: true } });
    if (existing && !update) {
      stats.skipped += 1;
      continue;
    }
    const verified = Boolean(linkChecked && data.officialUrl);
    if (existing && only) {
      const picked = Object.fromEntries(Object.entries(data).filter(([key]) => only.includes(key)));
      if (Object.keys(picked).length) await prisma.opportunity.update({ where: { slug }, data: picked });
      stats.updated += 1;
    } else if (existing) {
      await prisma.opportunity.update({ where: { slug }, data: { ...data, ...(verified ? { lastVerifiedAt: now } : {}) } });
      stats.updated += 1;
    } else {
      await prisma.opportunity.create({
        data: {
          ...data,
          slug,
          lastVerifiedAt: verified ? now : null,
          status: verified ? 'PUBLISHED' : 'DRAFT',
          createdById: author?.id || null,
        },
      });
      stats.created += 1;
    }
  }
  console.log(`✔ Import terminé : ${stats.created} créée(s), ${stats.updated} mise(s) à jour, ${stats.skipped} conservée(s) telles quelles, sur ${stats.total}.`);
  return stats;
}

// Enrichissements (enrichissements/*.json : { patches: [{ slug, champ: valeur }] }) :
// un champ n'est écrit que s'il est encore vide en base, les saisies de l'admin sont donc conservées.
const ENRICH_DIR = path.join(DATA_DIR, 'enrichissements');
const ENRICH_FIELDS = ['details', 'benefits', 'documents', 'applyMode', 'contact', 'selectionSteps', 'faq', 'tips', 'resources'];
const isEmpty = (value) => value == null || value === '' || (Array.isArray(value) && value.length === 0);

function loadPatches() {
  if (!fs.existsSync(ENRICH_DIR)) return { patches: [], errors: [] };
  const schema = z.object({ slug: z.string(), ...Object.fromEntries(ENRICH_FIELDS.map((k) => [k, fields[k]])) }).strict();
  const patches = [];
  const errors = [];
  fs.readdirSync(ENRICH_DIR).filter((f) => f.endsWith('.json')).sort().forEach((file) => {
    const { patches: list = [] } = JSON.parse(fs.readFileSync(path.join(ENRICH_DIR, file), 'utf8'));
    list.forEach((raw, index) => {
      const parsed = schema.safeParse(raw);
      if (parsed.success) patches.push(parsed.data);
      else errors.push(`${file} #${index + 1} (${raw.slug}) : ${parsed.error.errors.map((e) => `${e.path.join('.')} ${e.message}`).join(' ; ')}`);
    });
  });
  return { patches, errors };
}

async function enrich({ dry = false } = {}) {
  const { patches, errors } = loadPatches();
  if (errors.length) {
    errors.forEach((e) => console.error(`✖ ${e}`));
    throw new Error(`${errors.length} enrichissement(s) invalide(s) : rien n'a été écrit`);
  }
  const stats = { annonces: 0, champs: 0, absentes: 0 };
  for (const { slug, ...values } of patches) {
    const existing = await prisma.opportunity.findUnique({ where: { slug }, select: Object.fromEntries(ENRICH_FIELDS.map((k) => [k, true])) });
    if (!existing) { stats.absentes += 1; continue; }
    const data = {};
    ENRICH_FIELDS.forEach((key) => { if (values[key] !== undefined && !isEmpty(values[key]) && isEmpty(existing[key])) data[key] = values[key]; });
    if (!Object.keys(data).length) continue;
    stats.annonces += 1;
    stats.champs += Object.keys(data).length;
    if (!dry) await prisma.opportunity.update({ where: { slug }, data });
  }
  console.log(`✔ Enrichissement${dry ? ' (essai, rien écrit)' : ''} : ${stats.champs} champ(s) complété(s) sur ${stats.annonces} annonce(s)${stats.absentes ? `, ${stats.absentes} annonce(s) introuvable(s)` : ''}.`);
  return stats;
}

// Corrections (corrections/*.json : { corrections: [{ slug, champ: valeur, ... }] }) : contrairement à l'enrichissement,
// les champs listés REMPLACENT la valeur en base, annonce par annonce. Chaque correction vient d'une source officielle relue.
const CORRECT_DIR = path.join(DATA_DIR, 'corrections');
const CORRECT_FIELDS = ['title', 'summary', 'details', 'eligibility', 'benefits', 'documents', 'applyMode', 'contact', 'fees', 'ageLimit',
  'openingDate', 'deadline', 'keyDates', 'usualPeriod', 'sessionLabel', 'officialUrl', 'levels', 'series', 'places', 'exams', 'funding',
  'recurring', 'selectionSteps', 'faq', 'tips', 'resources', 'sourceNote', 'organization', 'location', 'domains', 'country', 'destination'];

function loadCorrections() {
  if (!fs.existsSync(CORRECT_DIR)) return { corrections: [], verified: [], publish: [], errors: [] };
  const schema = z.object({ slug: z.string(), ...Object.fromEntries(CORRECT_FIELDS.map((k) => [k, fields[k].optional()])) }).strict();
  const corrections = [];
  const verified = [];
  const publish = [];
  const errors = [];
  fs.readdirSync(CORRECT_DIR).filter((f) => f.endsWith('.json')).sort().forEach((file) => {
    const { corrections: list = [], verified: confirmed = [], publish: toPublish = [] } = JSON.parse(fs.readFileSync(path.join(CORRECT_DIR, file), 'utf8'));
    // « verified » : annonces relues sur la source officielle sans rien à corriger (seule la date de vérification est mise à jour)
    // « publish » : brouillons dont la source officielle a été relue et le contenu vérifié : passent en ligne
    toPublish.forEach((slug) => (typeof slug === 'string' ? publish.push(slug) : errors.push(`${file} : « publish » attend une liste de slugs`)));
    confirmed.forEach((slug) => (typeof slug === 'string' ? verified.push(slug) : errors.push(`${file} : « verified » attend une liste de slugs`)));
    list.forEach((raw, index) => {
      const { _source, _note, ...rest } = raw;
      const parsed = schema.safeParse(rest);
      if (parsed.success) corrections.push(parsed.data);
      else errors.push(`${file} #${index + 1} (${raw.slug}) : ${parsed.error.errors.map((e) => `${e.path.join('.')} ${e.message}`).join(' ; ')}`);
    });
  });
  return { corrections, verified, publish, errors };
}

async function correct({ dry = false } = {}) {
  const { corrections, verified, publish, errors } = loadCorrections();
  if (errors.length) {
    errors.forEach((e) => console.error(`✖ ${e}`));
    throw new Error(`${errors.length} correction(s) invalide(s) : rien n'a été écrit`);
  }
  const stats = { annonces: 0, champs: 0, absentes: 0, verifiees: 0, publiees: 0 };
  for (const { slug, ...values } of corrections) {
    const existing = await prisma.opportunity.findUnique({ where: { slug }, select: { id: true } });
    if (!existing) { stats.absentes += 1; continue; }
    const data = OpportunityService.buildData(values);
    const picked = Object.fromEntries(Object.keys(values).map((k) => [k, data[k]]).filter(([, v]) => v !== undefined));
    if (!Object.keys(picked).length) continue;
    stats.annonces += 1;
    stats.champs += Object.keys(picked).length;
    if (!dry) await prisma.opportunity.update({ where: { slug }, data: { ...picked, lastVerifiedAt: new Date() } });
  }
  // Le lien officiel peut venir de la correction elle-même (appliquée juste avant, sauf en essai)
  const correctedUrl = new Map(corrections.filter((c) => c.officialUrl).map((c) => [c.slug, c.officialUrl]));
  for (const slug of new Set(publish)) {
    const existing = await prisma.opportunity.findUnique({ where: { slug }, select: { id: true, status: true, officialUrl: true } });
    if (!existing) { stats.absentes += 1; continue; }
    if (!existing.officialUrl && !correctedUrl.get(slug)) throw new Error(`${slug} : publication refusée, aucun lien officiel`);
    if (existing.status !== 'PUBLISHED') stats.publiees += 1;
    if (!dry) await prisma.opportunity.update({ where: { slug }, data: { status: 'PUBLISHED', lastVerifiedAt: new Date() } });
  }
  const corrected = new Set(corrections.map((c) => c.slug));
  for (const slug of new Set(verified)) {
    if (corrected.has(slug)) continue;
    const existing = await prisma.opportunity.findUnique({ where: { slug }, select: { id: true } });
    if (!existing) { stats.absentes += 1; continue; }
    stats.verifiees += 1;
    if (!dry) await prisma.opportunity.update({ where: { slug }, data: { lastVerifiedAt: new Date() } });
  }
  console.log(`✔ Corrections${dry ? ' (essai, rien écrit)' : ''} : ${stats.champs} champ(s) corrigé(s) sur ${stats.annonces} annonce(s), ${stats.verifiees} confirmée(s) sans changement, ${stats.publiees} brouillon(s) publié(s)${stats.absentes ? `, ${stats.absentes} introuvable(s)` : ''}.`);
  return stats;
}

if (require.main === module && process.argv.includes('--correct')) {
  correct({ dry: process.argv.includes('--dry') })
    .catch((error) => { console.error(error.message); process.exitCode = 1; })
    .finally(() => prisma.$disconnect());
} else if (require.main === module && process.argv.includes('--enrich')) {
  enrich({ dry: process.argv.includes('--dry') })
    .catch((error) => { console.error(error.message); process.exitCode = 1; })
    .finally(() => prisma.$disconnect());
} else if (require.main === module) {
  const fieldsArg = process.argv.find((arg) => arg.startsWith('--fields='));
  const only = fieldsArg ? fieldsArg.slice('--fields='.length).split(',').map((f) => f.trim()).filter(Boolean) : null;
  run({ update: process.argv.includes('--update'), dry: process.argv.includes('--dry'), only })
    .catch((error) => { console.error(error.message); process.exitCode = 1; })
    .finally(() => prisma.$disconnect());
}

module.exports = { run, loadItems, enrich, loadPatches, correct, loadCorrections, DATA_DIR };
