/**
 * Secret de signature des jetons à usage unique (vérification d'e-mail, réinitialisation de mot de passe).
 * En production, un secret absent est une erreur : on n'accepte jamais de valeur de repli devinable.
 * Hors production (développement, tests), un secret de repli reste toléré pour ne pas bloquer le travail local.
 */
function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET manquant : impossible de signer ou de vérifier des jetons en production.');
  }
  return 'jwt_secret_dev';
}

module.exports = { getJwtSecret };
