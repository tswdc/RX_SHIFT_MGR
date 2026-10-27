import { Router } from 'express';

export const authRouter = Router();

/** The signed-in user's profile and role; the SPA calls this right after login. */
authRouter.get('/me', (req, res) => {
  res.json(req.user);
});
