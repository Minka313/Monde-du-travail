/**
 * Règles d'accès du Salon et des groupes (une seule source de vérité, vérifiée côté serveur à chaque requête).
 *
 * Qui est qui
 *  - Présidence (ULTRA_ADMIN) et administrateurs (ADMIN) : « superviseurs ». Ils voient tous les groupes, nomment et révoquent
 *    les admins de groupe, créent et archivent les groupes.
 *  - Admin de groupe : membre du groupe avec le rôle ADMIN. Il gère les demandes, les membres, les messages et les réglages
 *    de SON groupe, rien d'autre. La Présidence ou un administrateur peuvent le révoquer à tout moment : le droit est relu en
 *    base à chaque requête, il n'est jamais mémorisé dans le jeton de connexion.
 *  - Adhérent : tout compte autre que VISITOR. Compte gratuit : VISITOR sans rôle d'administration.
 *
 * Visibilité d'un groupe
 *  - OPEN : tous les adhérents lisent et écrivent (Général, Annonces…). `publicRead` l'ouvre en lecture aux comptes gratuits.
 *  - LISTED : visible de tout compte connecté ; on y entre sur demande validée par les admins du groupe.
 *  - HIDDEN : invisible (réponse « introuvable ») pour qui n'y est pas invité.
 */
const prisma = require('../config/database');

const MENTOR_ROLE = 'MENTOR_EXPERT';

const isPresident = (user) => user?.role === 'ULTRA_ADMIN';
const isOverseer = (user) => user?.role === 'ULTRA_ADMIN' || user?.role === 'ADMIN';
const isAdherent = (user) => Boolean(user) && (user.role !== 'VISITOR' || (user.adminRoles || []).length > 0);
const isMentor = (user) => (user?.adminRoles || []).includes(MENTOR_ROLE);
const ADHERENT_WHERE = { isActive: true, OR: [{ role: { not: 'VISITOR' } }, { adminRoles: { some: { isActive: true } } }] };

/** Bureau : Présidence, administrateurs et titulaires d'un poste */
async function staffIds(userIds) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return new Set();
  const [users, assignments] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids }, role: { in: ['ADMIN', 'ULTRA_ADMIN'] } }, select: { id: true } }),
    prisma.clubAssignment.findMany({ where: { userId: { in: ids }, isActive: true }, select: { userId: true } }),
  ]);
  return new Set([...users.map((u) => u.id), ...assignments.map((a) => a.userId)]);
}

/**
 * Ce que la personne peut faire dans ce groupe. `member` = sa ligne ChatMember (ou null), `viewerStaff` = membre du bureau.
 *  - visible : le groupe apparaît dans sa liste (sinon : 404)
 *  - canRead / canPost : lire / écrire des messages
 *  - canManage : demandes, membres, messages, réglages
 */
function accessOf(user, channel, member, viewerStaff) {
  const overseer = isOverseer(user);
  const active = Boolean(member) && member.status === 'ACTIVE';
  const channelAdmin = active && member.role === 'ADMIN';
  const blocked = Boolean(member) && member.status === 'BLOCKED';
  let visible; let canRead;
  if (overseer) { visible = true; canRead = true; } else if (channel.visibility === 'OPEN') {
    visible = isAdherent(user) || channel.publicRead || active;
    canRead = visible;
  } else if (channel.visibility === 'LISTED') {
    visible = !blocked;
    canRead = active;
  } else {
    visible = active;
    canRead = active;
  }
  let canPost = canRead && !channel.isArchived;
  if (canPost) {
    if (channel.staffOnlyPost) canPost = Boolean(viewerStaff) || channelAdmin;
    else if (channel.visibility === 'OPEN') canPost = isAdherent(user) || active;
    else canPost = active || overseer;
  }
  return { visible, canRead, canPost, canManage: overseer || channelAdmin, channelAdmin, active, status: member?.status || null };
}

module.exports = { MENTOR_ROLE, ADHERENT_WHERE, isPresident, isOverseer, isAdherent, isMentor, staffIds, accessOf };
