#!/usr/bin/env bash
# Contrôles automatiques après un déploiement (lecture seule : uniquement des requêtes GET).
# Usage : ./scripts/controles-apres-deploiement.sh [adresse du site] [securite|complet]
#   securite : site, API et origines autorisées (à lancer après le 1er push, correctifs de sécurité seuls)
#   complet  : tout (par défaut, à lancer après le 2e push)
# Code de sortie : 0 si tout est bon, 1 si au moins un contrôle échoue.
set -u

BASE="${1:-https://lemondedutravail.org}"
BASE="${BASE%/}"
MODE="${2:-complet}"
echec=0
TMP="$(mktemp)"
trap 'rm -f "$TMP" "$TMP.h"' EXIT

pass() { echo "✅ $1"; }
fail() { echo "❌ $1"; echec=$((echec + 1)); }
complet() { [ "$MODE" = "complet" ]; }

# get <nom> <chemin> <code attendu> [texte attendu dans la réponse]
get() {
  local nom="$1" chemin="$2" attendu="$3" texte="${4:-}" code
  code=$(curl -s -o "$TMP" -w '%{http_code}' --max-time 30 "$BASE$chemin")
  if [ "$code" != "$attendu" ]; then fail "$nom : code $code au lieu de $attendu ($chemin)"; return; fi
  if [ -n "$texte" ] && ! grep -q -- "$texte" "$TMP"; then fail "$nom : le texte « $texte » est absent ($chemin)"; return; fi
  pass "$nom"
}

# cors <nom> <origine> <accepte|refuse>
cors() {
  local nom="$1" origine="$2" attendu="$3" code acao
  code=$(curl -s -o /dev/null -D "$TMP.h" -w '%{http_code}' --max-time 30 -H "Origin: $origine" "$BASE/api/opportunities")
  acao=$(tr -d '\r' < "$TMP.h" | grep -i '^access-control-allow-origin:' | awk '{print $2}')
  # Un refus n'est prouvé que si le serveur a bien répondu (sinon l'absence d'en-tête ne prouve rien)
  if [ "$attendu" = "accepte" ]; then
    if [ "$code" = "200" ] && [ "$acao" = "$origine" ]; then pass "$nom"; else fail "$nom : code $code, en-tête « $acao »"; fi
  else
    # Refus propre : 403 (nouveau) ou 200 sans en-tête d'autorisation ; jamais 500 (erreur serveur) ni en-tête accordé
    if { [ "$code" = "403" ] || [ "$code" = "200" ]; } && [ -z "$acao" ]; then pass "$nom (code $code)"; else fail "$nom : code $code, en-tête « $acao » (le CORS n'est pas strict ou le site ne répond pas)"; fi
  fi
}

echo "Contrôles ($MODE) sur $BASE"
echo
echo "— Site et API —"
get "Accueil" "/" 200 "Le Monde du Travail"
get "API et base de données" "/api/stats" 200 '"success":true'
get "Ressources (API)" "/api/opportunities" 200 '"success":true'
complet && get "Section « Pour toi » (accueil)" "/" 200 "for-you"

echo
echo "— Sécurité des origines (CORS) —"
cors "Origine du club acceptée" "https://lemondedutravail.org" accepte
cors "Origine étrangère *.vercel.app refusée" "https://site-pirate.vercel.app" refuse

if complet; then
  echo
  echo "— Fusion Opportunités vers Ressources —"
  get "Page Ressources" "/ressources" 200 "Ressources"
  get "Fiche ressource (page)" "/ressource" 200 "oppMain"
  code=$(curl -s -o /dev/null -D "$TMP.h" -w '%{http_code}' --max-time 30 "$BASE/opportunites")
  loc=$(grep -i '^location:' "$TMP.h" | tr -d '\r' | awk '{print $2}')
  if [ "$code" = "301" ] && { [ "${loc%/}" = "/ressources" ] || [ "${loc%/}" = "$BASE/ressources" ]; }; then pass "Ancienne adresse /opportunites redirigée (301)"; else fail "/opportunites : code $code, destination « $loc » (attendu 301 vers /ressources)"; fi
  get "Ancien lien de fiche (e-mails d'alerte)" "/opportunite?slug=essai" 200 "location.replace"
  code=$(curl -s -o "$TMP" -w '%{http_code}' --max-time 30 "$BASE/sitemap.xml")
  if [ "$code" != "200" ]; then fail "Sitemap : code $code au lieu de 200"
  elif ! grep -q "/ressources" "$TMP"; then fail "Sitemap : la nouvelle adresse /ressources est absente"
  elif grep -q "/opportunite" "$TMP"; then fail "Sitemap : une ancienne adresse /opportunite… y figure encore"
  else pass "Sitemap : nouvelles adresses uniquement"; fi

  echo
  echo "— Mentorat —"
  get "Page Nos mentors" "/mentors" 200 "mdGrid"
  get "Annuaire public (API)" "/api/mentors" 200 '"success":true'
  get "Page Salon et groupes" "/salon.html" 200 "salon-admin"

  echo
  echo "— Accès réservés (doivent refuser sans connexion) —"
  for chemin in /api/me/profile /api/me/outcomes /api/salon/channels /api/analytics/impact; do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 30 "$BASE$chemin")
    if [ "$code" = "401" ] || [ "$code" = "403" ]; then pass "$chemin protégé ($code)"; else fail "$chemin répond $code sans connexion (attendu 401 ou 403)"; fi
  done

  echo
  echo "— Application installable —"
  get "Manifeste" "/manifest.webmanifest" 200 "/ressources"
fi

echo
if [ "$echec" -eq 0 ]; then
  echo "✅ Tous les contrôles sont bons."
else
  echo "❌ $echec contrôle(s) en échec : voir les lignes ci-dessus et la section « En cas de problème » du plan de mise en ligne."
fi
[ "$echec" -eq 0 ]
