const prisma = require('../config/database');
const AuditService = require('./auditService');
const NotificationService = require('./notificationService');
const logger = require('../utils/logger');
const { BadRequestError, ForbiddenError, NotFoundError } = require('../utils/errors');

/**
 * Suivi d'un mentorat par objectifs : chaque objectif a des étapes à cocher.
 * - Lisent et participent : le mentor du binôme, le mentoré (s'il a un compte) et la Présidence. Personne d'autre.
 * - Les deux participants ajoutent des objectifs et des étapes, cochent les étapes et changent l'état d'un objectif.
 * - Modifier ou supprimer un objectif : son auteur, le mentor du binôme ou la Présidence.
 * - Un accompagnement terminé reste consultable mais n'est plus modifiable.
 */
const STATUSES = ['TODO', 'DOING', 'DONE'];
const MAX_GOALS = 30;
const MAX_OPEN_GOALS = 12;
const MAX_STEPS = 15;

const isPresident = (user) => user?.role === 'ULTRA_ADMIN';
const fullName = (u) => (u ? `${u.firstName} ${u.lastName}`.trim() : 'Un participant');

async function notify(userIds, payload) {
  for (const userId of new Set(userIds.filter(Boolean))) {
    try {
      await NotificationService.createNotification({ userId, type: 'SYSTEM', dedupeKey: null, ...payload });
    } catch (error) {
      logger.warn(`[Objectifs de mentorat] notification non envoyée : ${error.message}`);
    }
  }
}

/** Le binôme et le rôle de la personne qui agit ; refuse tout inconnu */
async function access(user, mentorshipId) {
  const mentorship = await prisma.mentorship.findUnique({ where: { id: mentorshipId } });
  if (!mentorship) throw new NotFoundError('Binôme introuvable');
  const role = isPresident(user) ? 'president' : mentorship.mentorId === user.id ? 'mentor' : mentorship.menteeId === user.id ? 'mentee' : null;
  if (!role) throw new ForbiddenError("Ce binôme ne vous est pas confié");
  return { mentorship, role };
}

function writable({ mentorship }) {
  if (mentorship.status === 'ENDED') throw new BadRequestError('Cet accompagnement est terminé : les objectifs ne sont plus modifiables');
}

const STEP_ORDER = [{ position: 'asc' }, { createdAt: 'asc' }];
const GOAL_INCLUDE = { steps: { orderBy: STEP_ORDER } };

function progress(goal) {
  const total = goal.steps.length;
  const done = goal.steps.filter((s) => s.done).length;
  return { stepsTotal: total, stepsDone: done, percent: total ? Math.round((done / total) * 100) : goal.status === 'DONE' ? 100 : 0 };
}

function goalDto(goal, user, mentorship) {
  const canEdit = isPresident(user) || mentorship.mentorId === user.id || goal.createdById === user.id;
  return {
    id: goal.id,
    mentorshipId: goal.mentorshipId,
    title: goal.title,
    description: goal.description,
    status: goal.status,
    targetDate: goal.targetDate,
    completedAt: goal.completedAt,
    createdAt: goal.createdAt,
    canEdit,
    ...progress(goal),
    steps: goal.steps.map((s) => ({ id: s.id, title: s.title, done: s.done, doneAt: s.doneAt })),
  };
}

/** Résumé pour les cartes de binôme (tableaux du mentor et du mentoré) */
function summary(objectives = []) {
  return { total: objectives.length, done: objectives.filter((g) => g.status === 'DONE').length };
}

/** Charge un objectif et vérifie les droits de l'utilisateur sur son binôme */
async function loadGoal(user, goalId) {
  const goal = await prisma.mentorshipGoal.findUnique({ where: { id: goalId }, include: GOAL_INCLUDE });
  if (!goal) throw new NotFoundError('Objectif introuvable');
  const ctx = await access(user, goal.mentorshipId);
  return { goal, ...ctx };
}

function requireGoalEditor(user, goal, mentorship) {
  if (!(isPresident(user) || mentorship.mentorId === user.id || goal.createdById === user.id)) {
    throw new ForbiddenError("Seuls l'auteur de l'objectif, le mentor et la Présidence peuvent le modifier");
  }
}

const cleanTitle = (value, label) => {
  const text = String(value || '').trim();
  if (text.length < 3) throw new BadRequestError(`${label} : au moins 3 caractères`);
  return text.slice(0, 200);
};
const parseDate = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw new BadRequestError('Date cible invalide');
  return d;
};

/** L'état de l'objectif suit ses étapes : tout coché = atteint, une étape cochée = en cours */
function statusFromSteps(steps, current) {
  if (!steps.length) return current;
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return 'DONE';
  if (done > 0) return 'DOING';
  return current === 'DONE' ? 'DOING' : current;
}

async function applyStatus(goal, status, user, mentorship) {
  const data = { status, completedAt: status === 'DONE' ? goal.completedAt || new Date() : null };
  const updated = await prisma.mentorshipGoal.update({ where: { id: goal.id }, data, include: GOAL_INCLUDE });
  if (status === 'DONE' && goal.status !== 'DONE') {
    await notify([mentorship.mentorId, mentorship.menteeId].filter((id) => id !== user.id), {
      title: '🎯 Objectif atteint',
      message: `« ${goal.title} » est marqué comme atteint.`,
      url: '/profile.html#profileMentorshipBox',
    });
  }
  return updated;
}

class MentorshipGoalService {
  static async list(user, mentorshipId) {
    const ctx = await access(user, mentorshipId);
    const goals = await prisma.mentorshipGoal.findMany({ where: { mentorshipId }, include: GOAL_INCLUDE, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });
    return {
      readOnly: ctx.mentorship.status === 'ENDED',
      goals: goals.map((g) => goalDto(g, user, ctx.mentorship)),
    };
  }

  static async createGoal(user, mentorshipId, data, meta = {}) {
    const ctx = await access(user, mentorshipId);
    writable(ctx);
    const existing = await prisma.mentorshipGoal.findMany({ where: { mentorshipId }, select: { status: true, position: true } });
    if (existing.length >= MAX_GOALS) throw new BadRequestError(`Limite atteinte : ${MAX_GOALS} objectifs par accompagnement`);
    if (existing.filter((g) => g.status !== 'DONE').length >= MAX_OPEN_GOALS) throw new BadRequestError('Trop d\'objectifs en cours : atteignez ou supprimez-en avant d\'en ajouter');
    const title = cleanTitle(data.title, 'Objectif');
    const steps = (data.steps || []).slice(0, MAX_STEPS).map((t, i) => ({ title: cleanTitle(t, 'Étape'), position: i }));
    const goal = await prisma.mentorshipGoal.create({
      data: {
        mentorshipId,
        title,
        description: data.description?.trim() || null,
        targetDate: parseDate(data.targetDate),
        position: existing.reduce((max, g) => Math.max(max, g.position), -1) + 1,
        createdById: user.id,
        steps: { create: steps },
      },
      include: GOAL_INCLUDE,
    });
    await AuditService.log({ userId: user.id, action: 'mentoring.goal.create', module: 'mentoring', resource: 'MentorshipGoal', resourceId: goal.id, ...meta });
    await notify([ctx.mentorship.mentorId, ctx.mentorship.menteeId].filter((id) => id !== user.id), {
      title: '🎯 Nouvel objectif de mentorat',
      message: `${fullName(user)} a ajouté : « ${goal.title} ».`,
      url: '/profile.html#profileMentorshipBox',
    });
    return goalDto(goal, user, ctx.mentorship);
  }

  static async updateGoal(user, goalId, data, meta = {}) {
    const { goal, mentorship, ...ctx } = await loadGoal(user, goalId);
    writable({ mentorship });
    const patch = {};
    if (data.title !== undefined || data.description !== undefined || data.targetDate !== undefined) {
      requireGoalEditor(user, goal, mentorship);
      if (data.title !== undefined) patch.title = cleanTitle(data.title, 'Objectif');
      if (data.description !== undefined) patch.description = data.description?.trim() || null;
      if (data.targetDate !== undefined) patch.targetDate = parseDate(data.targetDate);
    }
    let current = goal;
    if (Object.keys(patch).length) current = await prisma.mentorshipGoal.update({ where: { id: goal.id }, data: patch, include: GOAL_INCLUDE });
    if (data.status !== undefined) {
      if (!STATUSES.includes(data.status)) throw new BadRequestError('État inconnu');
      if (data.status !== current.status) current = await applyStatus(current, data.status, user, mentorship);
    }
    await AuditService.log({ userId: user.id, action: 'mentoring.goal.update', module: 'mentoring', resource: 'MentorshipGoal', resourceId: goal.id, ...meta });
    return goalDto(current, user, mentorship);
  }

  static async deleteGoal(user, goalId, meta = {}) {
    const { goal, mentorship } = await loadGoal(user, goalId);
    writable({ mentorship });
    requireGoalEditor(user, goal, mentorship);
    await prisma.mentorshipGoal.delete({ where: { id: goal.id } });
    await AuditService.log({ userId: user.id, action: 'mentoring.goal.delete', module: 'mentoring', resource: 'MentorshipGoal', resourceId: goal.id, ...meta });
    return { deleted: true };
  }

  static async addStep(user, goalId, title) {
    const { goal, mentorship } = await loadGoal(user, goalId);
    writable({ mentorship });
    if (goal.steps.length >= MAX_STEPS) throw new BadRequestError(`Limite atteinte : ${MAX_STEPS} étapes par objectif`);
    await prisma.mentorshipStep.create({
      data: { goalId, title: cleanTitle(title, 'Étape'), position: goal.steps.reduce((max, s) => Math.max(max, s.position), -1) + 1 },
    });
    // Une étape ajoutée à un objectif atteint le rouvre
    const fresh = await prisma.mentorshipGoal.findUnique({ where: { id: goalId }, include: GOAL_INCLUDE });
    const status = statusFromSteps(fresh.steps, fresh.status);
    const result = status !== fresh.status ? await applyStatus(fresh, status, user, mentorship) : fresh;
    return goalDto(result, user, mentorship);
  }

  static async updateStep(user, stepId, data) {
    const step = await prisma.mentorshipStep.findUnique({ where: { id: stepId } });
    if (!step) throw new NotFoundError('Étape introuvable');
    const { goal, mentorship } = await loadGoal(user, step.goalId);
    writable({ mentorship });
    const patch = {};
    if (data.title !== undefined) patch.title = cleanTitle(data.title, 'Étape');
    if (data.done !== undefined) { patch.done = Boolean(data.done); patch.doneAt = patch.done ? step.doneAt || new Date() : null; }
    await prisma.mentorshipStep.update({ where: { id: stepId }, data: patch });
    const fresh = await prisma.mentorshipGoal.findUnique({ where: { id: goal.id }, include: GOAL_INCLUDE });
    const status = statusFromSteps(fresh.steps, fresh.status);
    const result = status !== fresh.status ? await applyStatus(fresh, status, user, mentorship) : fresh;
    return goalDto(result, user, mentorship);
  }

  static async deleteStep(user, stepId) {
    const step = await prisma.mentorshipStep.findUnique({ where: { id: stepId } });
    if (!step) throw new NotFoundError('Étape introuvable');
    const { goal, mentorship } = await loadGoal(user, step.goalId);
    writable({ mentorship });
    await prisma.mentorshipStep.delete({ where: { id: stepId } });
    const fresh = await prisma.mentorshipGoal.findUnique({ where: { id: goal.id }, include: GOAL_INCLUDE });
    const status = statusFromSteps(fresh.steps, fresh.status);
    const result = status !== fresh.status ? await applyStatus(fresh, status, user, mentorship) : fresh;
    return goalDto(result, user, mentorship);
  }
}

MentorshipGoalService.summary = summary;
module.exports = MentorshipGoalService;
