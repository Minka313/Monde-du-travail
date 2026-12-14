/**
 * @file community.js
 * @description Fil d'activité de la Communauté (public ; plus riche pour les adhérents connectés).
 */
const express = require('express');
const { optionalAuth, authenticate } = require('../middleware/auth');
const CommunityFeedService = require('../services/communityFeedService');

const router = express.Router();

router.get('/feed', optionalAuth, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, data: await CommunityFeedService.feed(req.user) });
  } catch (error) {
    next(error);
  }
});

router.get('/me', authenticate, async (req, res, next) => {
  try {
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, data: await CommunityFeedService.activity(req.user) });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
