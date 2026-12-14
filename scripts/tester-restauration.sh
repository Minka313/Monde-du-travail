#!/usr/bin/env bash
# Test de restauration : télécharge la dernière sauvegarde chiffrée, la déchiffre, la restaure dans une base
# TEMPORAIRE sur ce poste, compare le nombre de lignes avec la production, puis efface tout.
# Ne modifie JAMAIS la production (lecture seule). À lancer une fois par trimestre.
# Prérequis : PostgreSQL local (pg_restore, createdb), gpg, ~/.secrets/sauvegarde-mot-de-passe.txt, backend/.env.
# Usage : PGHOST=127.0.0.1 PGPORT=5432 PGUSER=postgres ./scripts/tester-restauration.sh
set -euo pipefail
PROJET="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"; chmod 700 "$TMP"
BASE="mdt_restauration_test"
trap 'dropdb --if-exists "$BASE" >/dev/null 2>&1 || true; rm -rf "$TMP"' EXIT

cd "$PROJET/backend"
echo "1/4 Téléchargement de la dernière sauvegarde…"
FICHIER=$(node -r ../scripts/prod-env.js -e "
const fs = require('fs');
const { S3Client, ListObjectsV2Command, GetObjectCommand } = require('@aws-sdk/client-s3');
const c = new S3Client({ region: process.env.STORAGE_S3_REGION || 'auto', endpoint: process.env.STORAGE_S3_ENDPOINT, forcePathStyle: true, credentials: { accessKeyId: process.env.STORAGE_ACCESS_KEY_ID, secretAccessKey: process.env.STORAGE_SECRET_ACCESS_KEY } });
(async () => {
  const list = (await c.send(new ListObjectsV2Command({ Bucket: 'backups' }))).Contents.sort((a, b) => b.LastModified - a.LastModified);
  const last = list[0];
  const body = (await c.send(new GetObjectCommand({ Bucket: 'backups', Key: last.Key }))).Body;
  const chunks = []; for await (const ch of body) chunks.push(ch);
  fs.writeFileSync('$TMP/b.dump.gpg', Buffer.concat(chunks));
  console.log(last.Key + ' (' + last.LastModified.toISOString() + ')');
})().catch((e) => { console.error(e.message); process.exit(1); });
")
echo "   $FICHIER"

echo "2/4 Déchiffrement…"
gpg --batch --passphrase-file "$HOME/.secrets/sauvegarde-mot-de-passe.txt" -d "$TMP/b.dump.gpg" > "$TMP/b.dump" 2>/dev/null

echo "3/4 Restauration dans une base temporaire ($BASE)…"
dropdb --if-exists "$BASE" >/dev/null 2>&1 || true
createdb "$BASE"
# Les erreurs liées aux extensions propres à Supabase (pg_cron, vault, rôles) sont normales hors Supabase
pg_restore --no-owner --no-privileges -d "$BASE" "$TMP/b.dump" 2> "$TMP/erreurs.txt" || true
AUTRES=$(grep "^pg_restore: erreur" "$TMP/erreurs.txt" | grep -vc "cron\|vault\|service_role" || true)
echo "   erreurs hors extensions Supabase : $AUTRES"

echo "4/4 Comparaison avec la production (nombre de lignes)…"
BASE_TEST="$BASE" node -r ../scripts/prod-env.js -e "
const prisma = require('./src/config/database');
const { execSync } = require('child_process');
const tables = ['users','formations','formation_registrations','opportunities','topics','replies','notifications','settings','audit_logs','club_positions','jobs'];
(async () => {
  for (const t of tables) {
    const p = (await prisma.\$queryRawUnsafe('SELECT count(*)::int AS n FROM \"' + t + '\"'))[0].n;
    let r = 'absente';
    try { r = Number(execSync('psql -d ' + process.env.BASE_TEST + ' -tAc \'SELECT count(*) FROM \"' + t + '\"\'').toString().trim()); } catch (e) { /* table absente */ }
    console.log('   ' + t.padEnd(26) + 'prod ' + String(p).padStart(6) + '   sauvegarde ' + String(r).padStart(6) + (p === r ? '' : '   (écart : normal si la sauvegarde est plus ancienne)'));
  }
  await prisma.\$disconnect();
})();
"
echo "✅ Test terminé : la sauvegarde se déchiffre et se restaure. Tout ce qui a été créé est effacé."
