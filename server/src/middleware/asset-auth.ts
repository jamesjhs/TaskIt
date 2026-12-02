import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { verifyAuthToken } from './auth';
import { JWT_SECRET } from '../config';

const COOKIE = 'taskit_assets';

// This cookie authorizes document/subresource GETs only. APIs continue to
// require an explicit bearer token, so adding it does not enable cookie CSRF.
export function assetAuth(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'private, no-store');
  res.vary('Cookie');
  res.vary('Authorization');
  try {
    req.user = verifyAuthToken(assetToken(req));
    next();
  } catch {
    res.status(401).json({ error: 'Authentication required' });
  }
}

export function assetToken(req: Request): string {
  if (req.headers.authorization) return req.headers.authorization.startsWith('Bearer ') ? req.headers.authorization.slice(7) : '';
  return req.headers.cookie?.split(';').map(part => part.trim())
    .find(part => part.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1) || '';
}

export function createAssetSession(req: Request, res: Response): void {
  const token = req.headers.authorization!.slice(7);
  try { verifyAuthToken(token); } catch { res.sendStatus(401); return; }
  const payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }) as jwt.JwtPayload;
  res.setHeader('Cache-Control', 'no-store');
  if (typeof payload.exp !== 'number') { res.sendStatus(401); return; }
  res.cookie(COOKIE, token, {
    httpOnly: true, secure: req.secure || process.env.NODE_ENV === 'production',
    sameSite: 'strict', path: '/',
    maxAge: Math.max(0, (payload.exp! * 1000) - Date.now()),
  });
  res.sendStatus(204);
}

export function clearAssetSession(_req: Request, res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'strict', path: '/',
    secure: _req.secure || process.env.NODE_ENV === 'production' });
  res.sendStatus(204);
}
