#!/usr/bin/env node
// État du catalogue « Ressources » (lecture seule sur la production) : ce qu'il faut revérifier en priorité.
// Usage, depuis backend/ :  node -r ../scripts/prod-env.js ../scripts/audit-ressources.js
// Sert de point de départ à la mise à jour saisonnière (voir directives/maj_saisonniere_ressources.md).
const path = require('path');
const { PrismaClient } = require(path.join(__dirname, '..', 'backend', 'node_modules', '@prisma', 'client'));

const DAY = 86400000;
const prisma = new PrismaClient();
const fmt = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '—');

(async () => {
  const now = new Date();
  const all = await prisma.opportunity.findMany({
    where: { category: { notIn: ['GUIDE', 'DOCUMENT'] } },
    select: { slug: true, title: true, category: true, status: true, deadline: true, openingDate: true, keyDates: true, recurring: true, lastVerifiedAt: true },
    orderBy: { title: 'asc' },
  });
  const published = all.filter((o) => o.status === 'PUBLISHED');
  const age = (o) => (o.lastVerifiedAt ? Math.round((now - o.lastVerifiedAt) / DAY) : null);
  const nextDate = (o) => {
    const dates = [o.openingDate, o.deadline, ...((Array.isArray(o.keyDates) ? o.keyDates : []).map((k) => k.date))].filter(Boolean).map((d) => new Date(d));
    return dates.filter((d) => d >= now).sort((a, b) => a - b)[0] || null;
  };
  const section = (title, rows, line) => {
    console.log(`\n## ${title} (${rows.length})`);
    rows.slice(0, 60).forEach((o) => console.log(`- ${line(o)}`));
  };

  console.log(`Catalogue au ${fmt(now)} : ${published.length} publiées, ${all.length - published.length} brouillons`);
  section('Échéance dans les 21 jours', published.filter((o) => o.deadline && o.deadline >= now && o.deadline - now <= 21 * DAY).sort((a, b) => a.deadline - b.deadline),
    (o) => `${fmt(o.deadline)}  ${o.slug}`);
  section('Dates toutes dépassées (chercher la session suivante)', published.filter((o) => !nextDate(o)),
    (o) => `${o.slug}  (dernière échéance ${fmt(o.deadline)}${o.recurring ? ', session annuelle' : ''})`);
  section('Vérification de plus de 60 jours', published.filter((o) => age(o) === null || age(o) > 60),
    (o) => `${o.slug}  (vérifiée ${age(o) === null ? 'jamais' : `il y a ${age(o)} j`})`);
  section('Brouillons à reprendre', all.filter((o) => o.status !== 'PUBLISHED'), (o) => `${o.category}  ${o.slug}`);
  await prisma.$disconnect();
})().catch((error) => { console.error(error.message); process.exit(1); });
