import crypto from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import type { AppEnv } from '../config/env.js';
import { mintLiveKitAccessToken } from '../modules/voice/livekit/livekit.token.service.js';
import { AppError } from './errors.js';

const JWT_ISSUER = 'cadence-api';
const JWT_AUDIENCE = 'cadence-mobile';

export interface AccessTokenClaims {
  userId: string;
  sessionId: string;
}

function getAccessSecretKey(env: AppEnv): Uint8Array {
  return new TextEncoder().encode(env.JWT_ACCESS_SECRET);
}

export async function signAccessToken(claims: AccessTokenClaims, env: AppEnv): Promise<string> {
  return new SignJWT({ sid: claims.sessionId, typ: 'access' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.userId)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${env.JWT_ACCESS_TTL_SECONDS}s`)
    .sign(getAccessSecretKey(env));
}

export async function verifyAccessToken(token: string, env: AppEnv): Promise<AccessTokenClaims> {
  try {
    const { payload } = await jwtVerify(token, getAccessSecretKey(env), {
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });

    if (
      payload.typ !== 'access' ||
      typeof payload.sub !== 'string' ||
      typeof payload.sid !== 'string'
    ) {
      throw new AppError(401, 'INVALID_TOKEN', 'Access token is invalid.');
    }

    return {
      userId: payload.sub,
      sessionId: payload.sid,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    const isExpired =
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'ERR_JWT_EXPIRED';

    if (isExpired) {
      throw new AppError(401, 'TOKEN_EXPIRED', 'Access token has expired.');
    }
    throw new AppError(401, 'INVALID_TOKEN', 'Access token is invalid.');
  }
}

export function generateRefreshToken(): string {
  return crypto.randomBytes(48).toString('base64url');
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(100_000, 1_000_000));
}

export async function signLiveKitRtcToken(
  claims: {
    roomName: string;
    identity?: string;
    userId: string;
    username: string;
    role: 'host' | 'moderator' | 'speaker' | 'listener';
    ttlSeconds?: number;
  },
  env: AppEnv,
): Promise<string> {
  const { token } = await mintLiveKitAccessToken({
    env,
    livekitRoomName: claims.roomName,
    participantIdentity: claims.identity ?? claims.userId,
    username: claims.username,
    role: claims.role,
    ttlSeconds: claims.ttlSeconds,
  });
  return token;
}
