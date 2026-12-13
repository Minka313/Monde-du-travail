const prisma = require('../config/database');

const MENTOR_ROLE = 'MENTOR_EXPERT';

/**
 * Annuaire public des mentors.
 * Seuls les mentors actifs qui ont donné leur consentement (isPublic) apparaissent.
 * Jamais d'e-mail, de téléphone ni de lien personnel : la mise en relation passe par une demande de mentorat.
 */
class MentorDirectoryService {
  static async list({ q, domain } = {}) {
    const filters = [];
    const text = String(q || '').trim().slice(0, 80);
    const domainText = String(domain || '').trim().slice(0, 80);
    if (text) {
      filters.push({
        OR: [
          { headline: { contains: text, mode: 'insensitive' } },
          { organization: { contains: text, mode: 'insensitive' } },
          { domains: { contains: text, mode: 'insensitive' } },
          { bio: { contains: text, mode: 'insensitive' } },
        ],
      });
    }
    if (domainText) filters.push({ domains: { contains: domainText, mode: 'insensitive' } });

    const profiles = await prisma.mentorProfile.findMany({
      where: {
        isPublic: true,
        user: {
          isActive: true,
          adminRoles: { some: { status: 'APPROVED', isActive: true, role: { name: MENTOR_ROLE } } },
        },
        ...(filters.length ? { AND: filters } : {}),
      },
      select: {
        id: true, headline: true, organization: true, domains: true, bio: true, experience: true,
        city: true, languages: true,
        user: { select: { firstName: true, lastName: true, avatarUrl: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });

    return profiles.map((p) => ({
      id: p.id,
      fullName: `${p.user.firstName} ${p.user.lastName}`.trim(),
      avatarUrl: p.user.avatarUrl || null,
      headline: p.headline,
      organization: p.organization,
      domains: p.domains,
      bio: p.bio,
      experience: p.experience,
      city: p.city,
      languages: p.languages,
    }));
  }
}

module.exports = MentorDirectoryService;
