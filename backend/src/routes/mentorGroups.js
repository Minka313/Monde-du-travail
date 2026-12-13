/**
 * @file mentorGroups.js
 * @description Mentorat collectif : groupes animés par un mentor, demandes d'adhésion et séances en visio.
 * Les droits (adhérent, mentor du groupe, Présidence) sont vérifiés par MentorGroupService.
 */
const express = require('express');
const { z } = require('zod');
const { authenticate } = require('../middleware/auth');
const validate = require('../middleware/validate');
const MentorGroupService = require('../services/mentorGroupService');

const router = express.Router();
router.use(authenticate);

const meta = (req) => ({ ipAddress: req.ip, userAgent: req.get('user-agent') });
const handle = (fn, status = 200) => async (req, res, next) => {
  try {
    res.status(status).json({ success: true, data: await fn(req) });
  } catch (error) {
    next(error);
  }
};

const groupFields = {
  title: z.string().trim().min(3, 'Titre trop court').max(120),
  description: z.string().trim().max(1500).nullable().optional(),
  domain: z.string().trim().max(100).nullable().optional(),
  capacity: z.number().int().min(2).max(50).optional(),
};
const createSchema = z.object({ body: z.object({ ...groupFields, mentorId: z.string().max(50).optional() }).strict() });
const updateSchema = z.object({ body: z.object({ ...groupFields, title: groupFields.title.optional(), status: z.enum(['OPEN', 'CLOSED', 'ARCHIVED']).optional() }).strict() });
const joinSchema = z.object({ body: z.object({ message: z.string().trim().max(600).nullable().optional() }).strict() });
const decisionSchema = z.object({ body: z.object({ decision: z.enum(['ACCEPTED', 'REFUSED', 'REMOVED']) }).strict() });
const sessionSchema = z.object({
  body: z.object({
    startsAt: z.string().min(8).max(40),
    durationMinutes: z.number().int().min(15).max(480).optional(),
    topic: z.string().trim().max(120).nullable().optional(),
    description: z.string().trim().max(1500).nullable().optional(),
  }).strict(),
});

router.get('/', handle((req) => MentorGroupService.list(req.user)));
router.post('/', validate(createSchema), handle((req) => MentorGroupService.create(req.user, req.body, meta(req)), 201));
router.put('/:id', validate(updateSchema), handle((req) => MentorGroupService.update(req.user, req.params.id, req.body, meta(req))));
router.post('/:id/join', validate(joinSchema), handle((req) => MentorGroupService.requestJoin(req.user, req.params.id, req.body.message), 201));
router.post('/:id/leave', handle((req) => MentorGroupService.leave(req.user, req.params.id)));
router.post('/:id/members/:memberId/decision', validate(decisionSchema), handle((req) => MentorGroupService.decide(req.user, req.params.id, req.params.memberId, req.body.decision, meta(req))));
router.post('/:id/sessions', validate(sessionSchema), handle((req) => MentorGroupService.scheduleSession(req.user, req.params.id, req.body, meta(req)), 201));

module.exports = router;
