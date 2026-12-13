const express = require('express');
const MentorDirectoryService = require('../services/mentorDirectoryService');

// Annuaire public : aucune authentification, lecture seule
const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const data = await MentorDirectoryService.list({ q: req.query.q, domain: req.query.domain });
    res.set('Cache-Control', 'public, max-age=60');
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
