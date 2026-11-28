const express = require('express');
const { login, register } = require('../controllers/authController');

const router = express.Router();

// @route   POST /auth/login
// @desc    Admin login
// @access  Public
router.post('/login', login);

// @route   POST /auth/register
// @desc    Disabled — administrators are provisioned by a Super Admin
// @access  Public (always returns 403)
router.post('/register', register);

module.exports = router;
