/**
 * @file listening.js
 * @description Canal d'écoute : un membre écrit à la Présidence et reçoit une réponse. Droits vérifiés par ListeningService.
 */
const express = require('express');
const { z } = require('zod');
const { authenticate } = require('../middleware/auth');
const validate = require('../middleware/validate');
const ListeningService = require('../services/listeningService');

const router = express.Router();
router.use(authenticate);

const handle = (fn, status = 200) => async (req, res, next) => {
  try {
    res.status(status).json({ success: true, data: await fn(req) });
  } catch (error) {
    next(error);
  }
};

const createSchema = z.object({ body: z.object({ topic: z.string().max(30), message: z.string().max(3000) }).strict() });
const replySchema = z.object({ body: z.object({ message: z.string().max(3000) }).strict() });
const statusSchema = z.object({ body: z.object({ status: z.enum(['OPEN', 'CLOSED']) }).strict() });

// Présidence (avant les routes avec :id)
router.get('/admin/threads', handle((req) => ListeningService.adminList(req.user, { status: req.query.status })));
router.patch('/admin/threads/:id', validate(statusSchema), handle((req) => ListeningService.setStatus(req.user, req.params.id, req.body.status)));

// Membre
router.get('/threads', handle((req) => ListeningService.listMine(req.user)));
router.post('/threads', validate(createSchema), handle((req) => ListeningService.createThread(req.user, req.body), 201));
router.get('/threads/:id', handle((req) => ListeningService.getThread(req.user, req.params.id)));
router.post('/threads/:id/messages', validate(replySchema), handle((req) => ListeningService.reply(req.user, req.params.id, req.body.message), 201));

module.exports = router;
