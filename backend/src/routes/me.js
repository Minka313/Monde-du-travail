const express = require('express');
const router = express.Router();
const { z } = require('zod');
const { authenticate } = require('../middleware/auth');
const validate = require('../middleware/validate');
const UserDataService = require('../services/userDataService');
const OutcomeService = require('../services/outcomeService');
const prisma = require('../config/database');

const PROFILE_TYPES = ['LYCEEN', 'ETUDIANT', 'DIPLOME', 'EMPLOI', 'ENTREPRENEUR', 'AUTRE'];
const profileSchema = z.object({
  body: z.object({ profileType: z.enum(PROFILE_TYPES).nullable() }).strict(),
});

// Données personnelles du compte connecté (tous les comptes, visiteurs compris)
const saveSchema = z.object({
  body: z.object({
    entries: z.array(z.object({ key: z.string().max(100), value: z.any() }).strict()).min(1).max(50),
  }).strict(),
});

router.use(authenticate);

router.get('/data', async (req, res, next) => {
  try {
    res.json({ success: true, data: await UserDataService.list(req.user.id) });
  } catch (error) {
    next(error);
  }
});

router.put('/data', validate(saveSchema), async (req, res, next) => {
  try {
    const entries = req.body.entries.map((e) => ({ key: e.key, value: e.value === undefined ? null : e.value }));
    res.json({ success: true, data: await UserDataService.save(req.user.id, entries) });
  } catch (error) {
    next(error);
  }
});

// Situation du membre (lycéen, étudiant...) : facultative, sert à adapter l'accueil et les recommandations
router.get('/profile', async (req, res, next) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id }, select: { profileType: true } });
    res.json({ success: true, data: { profileType: user?.profileType || null } });
  } catch (error) {
    next(error);
  }
});

router.put('/profile', validate(profileSchema), async (req, res, next) => {
  try {
    const user = await prisma.user.update({ where: { id: req.user.id }, data: { profileType: req.body.profileType }, select: { profileType: true } });
    res.json({ success: true, data: { profileType: user.profileType } });
  } catch (error) {
    next(error);
  }
});

// Suivi de résultats (déclaratif et privé) : où en est le jeune pour une annonce
const outcomeSchema = z.object({
  body: z.object({
    status: z.enum(['APPLIED', 'SUCCEEDED', 'NOT_SELECTED', 'DID_NOT_APPLY']),
    clubHelped: z.enum(['YES', 'PARTLY', 'NO']).nullable().optional(),
  }).strict(),
});

router.get('/outcomes', async (req, res, next) => {
  try {
    res.json({ success: true, data: await OutcomeService.list(req.user.id) });
  } catch (error) {
    next(error);
  }
});

router.put('/outcomes/:opportunityId', validate(outcomeSchema), async (req, res, next) => {
  try {
    res.json({ success: true, data: await OutcomeService.set(req.user.id, req.params.opportunityId, req.body) });
  } catch (error) {
    next(error);
  }
});

router.delete('/outcomes/:opportunityId', async (req, res, next) => {
  try {
    await OutcomeService.remove(req.user.id, req.params.opportunityId);
    res.json({ success: true, data: null });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
