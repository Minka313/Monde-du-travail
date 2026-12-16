/**
 * @file salon.js
 * @description Salon et groupes (fusionnés) : discussion en direct, groupes sur demande, admins de groupe, annonces, appels.
 * Tous les droits sont vérifiés par SalonService / SalonGroupService (voir salonAccess.js) : cette couche ne fait que valider les entrées.
 */
const express = require('express');
const multer = require('multer');
const { z } = require('zod');
const { authenticate } = require('../middleware/auth');
const validate = require('../middleware/validate');
const Salon = require('../services/salonService');
const Groups = require('../services/salonGroupService');
const { BadRequestError } = require('../utils/errors');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024, files: 1 } });
router.use(authenticate);

const wrap = (fn, status = 200) => async (req, res, next) => {
  try {
    const data = await fn(req);
    res.set('Cache-Control', 'private, no-store');
    res.status(status).json({ success: true, data });
  } catch (error) { next(error); }
};
const meta = (req) => ({ ipAddress: req.ip, userAgent: req.get('user-agent') });
const bodySchema = (shape) => validate(z.object({ body: z.object(shape).strict() }));

const id = z.string().max(40);
const channelFields = {
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(200).nullable().optional(),
  icon: z.string().max(8).optional(),
  domain: z.string().trim().max(100).nullable().optional(),
  capacity: z.number().int().min(2).max(500).nullable().optional(),
  staffOnlyPost: z.boolean().optional(),
  publicRead: z.boolean().optional(),
  visibility: z.enum(['OPEN', 'LISTED', 'HIDDEN']).optional(),
};

router.get('/unread', wrap((req) => Salon.unreadTotal(req.user)));
router.get('/channels', wrap((req) => Salon.listChannels(req.user)));
router.post('/upload', (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (err) return next(err.code === 'LIMIT_FILE_SIZE' ? new BadRequestError('Fichier trop lourd (4 Mo maximum)') : err);
    next();
  });
}, wrap((req) => Salon.upload(req.user, req.file), 201));
router.get('/candidates', wrap((req) => Groups.candidates(req.user, { search: req.query.search, channelId: req.query.channelId })));

router.post('/channels', bodySchema({
  ...channelFields,
  isPrivate: z.boolean().optional(),
  memberIds: z.array(id).max(300).optional(),
  adminIds: z.array(id).max(50).optional(),
}), wrap((req) => Groups.createChannel(req.user, req.body), 201));
router.post('/channels/order', bodySchema({ ids: z.array(id).min(1).max(200) }), wrap((req) => Groups.reorder(req.user, req.body.ids)));
router.patch('/channels/:id', bodySchema({
  ...Object.fromEntries(Object.entries(channelFields).map(([k, v]) => [k, v.optional()])),
  isArchived: z.boolean().optional(),
}), wrap((req) => Groups.updateChannel(req.user, req.params.id, req.body)));

router.get('/channels/:id/people', wrap((req) => Salon.people(req.user, req.params.id)));
router.get('/channels/:id/members', wrap((req) => Groups.getMembers(req.user, req.params.id)));
router.post('/channels/:id/members', bodySchema({ userIds: z.array(id).min(1).max(300) }), wrap((req) => Groups.addMembers(req.user, req.params.id, req.body.userIds), 201));
router.put('/channels/:id/members/:userId/role', bodySchema({ role: z.enum(['ADMIN', 'MEMBER']) }), wrap((req) => Groups.setRole(req.user, req.params.id, req.params.userId, req.body.role, meta(req))));
router.post('/channels/:id/members/:memberId/decision', bodySchema({ decision: z.enum(['ACCEPTED', 'REFUSED', 'REMOVED', 'BLOCKED', 'UNBLOCKED']) }), wrap((req) => Groups.decide(req.user, req.params.id, req.params.memberId, req.body.decision, meta(req))));
router.post('/channels/:id/join', bodySchema({ message: z.string().trim().max(600).nullable().optional() }), wrap((req) => Groups.requestJoin(req.user, req.params.id, req.body.message), 201));
router.post('/channels/:id/leave', wrap((req) => Groups.leave(req.user, req.params.id)));
router.post('/channels/:id/meetings', bodySchema({
  startsAt: z.string().min(8).max(40),
  durationMinutes: z.number().int().min(15).max(480).optional(),
  topic: z.string().trim().max(120).nullable().optional(),
  description: z.string().trim().max(1500).nullable().optional(),
}), wrap((req) => Groups.scheduleMeeting(req.user, req.params.id, req.body, meta(req)), 201));

router.post('/channels/:id/call', wrap((req) => Salon.startCall(req.user, req.params.id), 201));
router.delete('/channels/:id/call', wrap((req) => Salon.endCall(req.user, req.params.id)));

router.get('/channels/:id/messages', wrap((req) => Salon.listMessages(req.user, req.params.id, { after: req.query.after, before: req.query.before, wait: req.query.wait })));
router.post('/channels/:id/messages', bodySchema({
  body: z.string().max(5000),
  replyToId: z.string().max(40).nullable().optional(),
  mentionIds: z.array(z.string().max(40)).max(10).optional(),
  publishToNews: z.boolean().optional(),
  title: z.string().trim().max(120).optional(),
  attachments: z.array(z.object({
    url: z.string().max(1000), name: z.string().max(200), mimeType: z.string().max(100), size: z.number().optional(),
  }).strict()).max(4).optional(),
}), wrap((req) => Salon.post(req.user, req.params.id, req.body), 201));
router.post('/channels/:id/mute', bodySchema({ muted: z.boolean() }), wrap((req) => Salon.setMuted(req.user, req.params.id, req.body.muted)));
router.post('/channels/:id/read', wrap((req) => Salon.markRead(req.user, req.params.id)));

router.patch('/messages/:id', bodySchema({ body: z.string().max(5000) }), wrap((req) => Salon.edit(req.user, req.params.id, req.body.body)));
router.delete('/messages/:id', wrap((req) => Salon.remove(req.user, req.params.id, meta(req))));

module.exports = router;
