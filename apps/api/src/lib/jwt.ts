import jwt, { type SignOptions } from 'jsonwebtoken';
import type { UserRole } from '@krikbuzz/shared';
import { env } from '../config/env.js';

export interface AccessTokenPayload {
  sub: string;
  role: UserRole;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  const options: SignOptions = {
    algorithm: 'HS256',
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
  };
  return jwt.sign(payload, env.JWT_SECRET, options);
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
  if (
    typeof decoded !== 'object' ||
    decoded === null ||
    typeof decoded.sub !== 'string' ||
    (decoded.role !== 'fan' && decoded.role !== 'admin')
  ) {
    throw new Error('Invalid token payload');
  }
  return {
    sub: decoded.sub,
    role: decoded.role,
  };
}
