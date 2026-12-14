import express from 'express';
import {
  signup,
  login,
  verifyEmail,
  resendVerification,
  forgotPassword,
  verifyResetOtp,
  resetPassword,
  updateUserProfile,
  changePassword,
  requestPasswordChange,
  confirmPasswordChange,
  updateUserPreferences,
  getUserById,
  getAllUsers,
  logout,
  updateUserAccess,
  devResetPassword,
  uploadAvatar,
  getPendingSignups,
  approveSignup,
  rejectSignup,
  deleteUser,
  refreshToken,
} from '../controllers/authController.js';
import {
  getEmployeeMatchForUser,
  removeUserAccount,
} from '../controllers/userRemovalController.js';
import verifyToken from '../middleware/authMiddleware.js';
import multer from 'multer';
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype || !file.mimetype.startsWith('image/')) {
      return cb(new Error('Only image uploads are allowed'));
    }
    cb(null, true);
  }
});

const router = express.Router();

router.post('/signup', signup);
router.post('/login', login);
router.get('/verify/:token', verifyEmail);
router.post('/resend', resendVerification);
router.post('/forgot-password', forgotPassword);
router.post('/forgot-password/verify-otp', verifyResetOtp);
router.post('/reset-password/:token', resetPassword);
// Development-only password reset (requires DEV_RESET_TOKEN and non-production)
router.post('/dev-reset', devResetPassword);

// Authenticated routes
// Sliding-session renewal (see SessionManager on the client)
router.post('/refresh', verifyToken, refreshToken);
router.put('/profile', verifyToken, updateUserProfile);
// Alias routes matching existing front-end expectations
router.put('/users/profile', verifyToken, updateUserProfile);
router.put('/change-password', verifyToken, changePassword);
// Two-step password change
router.post('/request-password-change', verifyToken, requestPasswordChange);
// Public confirm endpoint (token-based)
router.post('/confirm-password-change', confirmPasswordChange);
// Legacy alias (front-end currently calling /users/change-password)
router.put('/users/change-password', verifyToken, changePassword);
router.put('/preferences', verifyToken, updateUserPreferences);
// Avatar upload
router.post('/avatar', verifyToken, upload.single('avatar'), uploadAvatar);
router.get('/', verifyToken, getAllUsers);
// Signup approval management (must be before /:id to avoid matching "signups" as an ObjectId)
router.get('/signups', verifyToken, getPendingSignups);
router.get('/:id', verifyToken, getUserById);
router.post('/logout', logout);
router.put('/:userId/access', verifyToken, updateUserAccess);
router.put('/:userId/approve', verifyToken, approveSignup);
router.put('/:userId/reject', verifyToken, rejectSignup);
// Removing a resigned HR user (developer only): deletes the login, keeps the
// logs, and moves the linked employee to Resigned Employees.
router.get('/:userId/employee-match', verifyToken, getEmployeeMatchForUser);
router.post('/:userId/remove', verifyToken, removeUserAccount);
// Deletes a signup request (an account not yet verified and approved).
router.delete('/:userId', verifyToken, deleteUser);

export default router;