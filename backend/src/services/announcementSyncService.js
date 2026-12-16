/**
 * Synchronisation des annonces : le salon « Annonces » et les Actualités (catégorie Annonce) disent la même chose.
 *  - Un article « Annonce » publié apparaît dans le salon Annonces (lien vers l'article) ; modifié, dépublié, archivé
 *    ou supprimé, l'annonce du salon suit.
 *  - Une annonce écrite dans le salon par la Présidence ou un administrateur peut être publiée aussi dans les Actualités ;
 *    ensuite, modifier ou retirer l'annonce du salon met l'article à jour (ou l'archive).
 * Le lien entre les deux est ChatMessage.postId (unique) : jamais deux copies d'une même annonce.
 */
const prisma = require('../config/database');
const logger = require('../utils/logger');

const CHANNEL_SLUG = 'annonces';
const baseUrl = () => (process.env.FRONTEND_URL || 'https://lemondedutravail.org').replace(/\/$/, '');
const stripTags = (html) => String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const clip = (text, n) => { const t = String(text || '').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };

const channelOf = () => prisma.chatChannel.findUnique({ where: { slug: CHANNEL_SLUG } });

/** Titre et contenu d'un article tirés du texte d'une annonce : la première ligne sert de titre s'il y a une suite */
function splitAnnouncement(body, given) {
  const text = String(body || '').trim();
  const [first, ...rest] = text.split('\n');
  const tail = rest.join('\n').trim();
  const title = String(given || '').trim() || (tail ? first.trim() : '');
  const usable = title.length >= 3 ? title : 'Annonce du club';
  return { title: clip(usable, 120), content: given || tail ? (given ? text : tail) : text, titleFromFirstLine: !given && Boolean(tail) };
}

function mirrorBody(post) {
  const summary = clip(post.excerpt || stripTags(post.content), 280);
  return [`📣 ${post.title}`, summary, `${baseUrl()}/blog-post.html?slug=${encodeURIComponent(post.slug)}`].filter(Boolean).join('\n');
}

class AnnouncementSyncService {
  /** Annonce du salon → article des Actualités (publié aussitôt) */
  static async publishMessage(message, { title } = {}) {
    const BlogService = require('./blogService');
    const Salon = require('./salonService');
    const { title: postTitle, content } = splitAnnouncement(message.body, title);
    const slug = await BlogService.uniqueSlug(postTitle);
    const words = content.split(/\s+/).filter(Boolean).length;
    const post = await prisma.post.create({
      data: {
        title: postTitle, slug, excerpt: clip(stripTags(content), 200) || null, content, category: 'ANNONCE', status: 'PUBLISHED',
        publishedAt: new Date(), readingTime: Math.max(1, Math.ceil(words / 200)), authorId: message.authorId, tags: [],
      },
      select: { id: true },
    });
    return prisma.chatMessage.update({ where: { id: message.id }, data: { postId: post.id }, include: Salon.MESSAGE_INCLUDE });
  }

  /** Annonce du salon modifiée → l'article suit */
  static async messageChanged(message) {
    if (!message.postId) return;
    const post = await prisma.post.findUnique({ where: { id: message.postId }, select: { id: true, title: true } });
    if (!post) return;
    const lines = String(message.body || '').trim().split('\n');
    const firstIsTitle = lines.length > 1 && lines[0].trim() === post.title;
    const content = firstIsTitle ? lines.slice(1).join('\n').trim() : String(message.body || '').trim();
    await prisma.post.update({ where: { id: post.id }, data: { content, excerpt: clip(stripTags(content), 200) || null } });
  }

  /** Annonce du salon retirée → l'article est archivé (rien n'est perdu) */
  static async messageRemoved(message) {
    if (!message.postId) return;
    await prisma.post.updateMany({ where: { id: message.postId, status: { not: 'ARCHIVED' } }, data: { status: 'ARCHIVED' } });
  }

  /** Article des Actualités → annonce du salon. À appeler après toute publication, modification, dépublication ou suppression. */
  static async fromPost(postId) {
    try {
      const Salon = require('./salonService');
      const [post, channel] = await Promise.all([
        prisma.post.findUnique({ where: { id: postId }, include: { chatMessage: true, author: { select: { id: true, firstName: true, lastName: true } } } }),
        channelOf(),
      ]);
      if (!post || !channel) return;
      const live = post.category === 'ANNONCE' && post.status === 'PUBLISHED';
      const message = post.chatMessage;
      if (live && !message) {
        const created = await prisma.chatMessage.create({ data: { channelId: channel.id, authorId: post.authorId, body: mirrorBody(post), postId: post.id }, include: Salon.MESSAGE_INCLUDE });
        await Salon.notify({ user: post.author, channel, message: created, replyAuthorId: null, mentions: [] });
      } else if (live && message) {
        await prisma.chatMessage.update({ where: { id: message.id }, data: { body: mirrorBody(post), editedAt: new Date(), deletedAt: null } });
      } else if (!live && message && !message.deletedAt) {
        await prisma.chatMessage.update({ where: { id: message.id }, data: { deletedAt: new Date(), body: '', mentions: [], attachments: null } });
      }
    } catch (error) {
      logger.warn(`[Annonces] synchronisation avec le salon impossible : ${error.message}`);
    }
  }

  /** Article supprimé : le message du salon (relié par postId, remis à null par la base) est retiré à son tour */
  static async beforePostDelete(postId) {
    try {
      await prisma.chatMessage.updateMany({ where: { postId, deletedAt: null }, data: { deletedAt: new Date(), body: '', mentions: [], attachments: null } });
    } catch (error) {
      logger.warn(`[Annonces] retrait de l'annonce du salon impossible : ${error.message}`);
    }
  }
}

module.exports = AnnouncementSyncService;
