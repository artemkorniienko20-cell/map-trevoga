import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';

export interface AuthConfig {
  username: string;
  password: string;
  jwtSecret: string;
}

export function createAuthHelpers(config: AuthConfig) {
  function signToken(username: string): string {
    return jwt.sign({ sub: username, role: 'admin' }, config.jwtSecret, {
      expiresIn: '24h',
    });
  }

  function verifyToken(token: string): { sub: string; role: string } | null {
    try {
      const payload = jwt.verify(token, config.jwtSecret);
      if (typeof payload === 'object' && payload && 'role' in payload) {
        return payload as { sub: string; role: string };
      }
      return null;
    } catch {
      return null;
    }
  }

  function requireAdmin(req: Request, res: Response, next: NextFunction): void {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Потрібна авторизація адміністратора' });
      return;
    }
    const payload = verifyToken(token);
    if (!payload || payload.role !== 'admin') {
      res.status(401).json({ error: 'Недійсний або прострочений токен доступу' });
      return;
    }
    next();
  }

  return { signToken, verifyToken, requireAdmin };
}
