/**
 * @file mentorshipGoals.js
 * @description Suivi d'un mentorat par objectifs et étapes. Les droits (mentor, mentoré, Présidence) sont vérifiés par MentorshipGoalService.
 */
const express = require('express');
const { z } = require('zod');
const { authenticate } = require('../middleware/auth');
const validate = require('../middleware/validate');
const MentorshipGoalService = require('../services/mentorshipGoalService');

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

const title = z.string().trim().min(3, 'Au moins 3 caractères').max(200);
const description = z.string().trim().max(1500).nullable().optional();
const targetDate = z.string().max(40).nullable().optional();

const createSchema = z.object({ body: z.object({ title, description, targetDate, steps: z.array(title).max(15).optional() }).strict() });
const updateSchema = z.object({
  body: z.object({ title: title.optional(), description, targetDate, status: z.enum(['TODO', 'DOING', 'DONE']).optional() }).strict(),
});
const stepSchema = z.object({ body: z.object({ title }).strict() });
const stepUpdateSchema = z.object({ body: z.object({ title: title.optional(), done: z.boolean().optional() }).strict() });

router.get('/mentorships/:id', handle((req) => MentorshipGoalService.list(req.user, req.params.id)));
router.post('/mentorships/:id', validate(createSchema), handle((req) => MentorshipGoalService.createGoal(req.user, req.params.id, req.body, meta(req)), 201));
router.put('/:id', validate(updateSchema), handle((req) => MentorshipGoalService.updateGoal(req.user, req.params.id, req.body, meta(req))));
router.delete('/:id', handle((req) => MentorshipGoalService.deleteGoal(req.user, req.params.id, meta(req))));
router.post('/:id/steps', validate(stepSchema), handle((req) => MentorshipGoalService.addStep(req.user, req.params.id, req.body.title), 201));
router.put('/steps/:id', validate(stepUpdateSchema), handle((req) => MentorshipGoalService.updateStep(req.user, req.params.id, req.body)));
router.delete('/steps/:id', handle((req) => MentorshipGoalService.deleteStep(req.user, req.params.id)));

module.exports = router;
