import { createRemoteJWKSet, jwtVerify } from 'jose';
import { phoneNumberSchema } from '../types/contracts.js';
import type { FastifyBaseLogger } from 'fastify';
import type { AppEnv } from '../config/env.js';
import { AppError } from '../utils/errors.js';

const FIREBASE_JWKS_URL = new URL(
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com',
);

const defaultFirebaseJwks = createRemoteJWKSet(FIREBASE_JWKS_URL);

export type FirebaseJwksResolver = Parameters<typeof jwtVerify>[1];

export interface OtpDispatchResult {
  provider: 'dev' | 'sms' | 'firebase';
  externalSessionInfo?: string;
  devCodeHint?: string;
}

export interface OtpDeliveryAdapter {
  readonly provider: 'dev' | 'sms' | 'firebase';
  sendOtp(input: {
    phoneNumber: string;
    code: string;
    expiresInSeconds: number;
    recaptchaToken?: string;
    logger: FastifyBaseLogger;
  }): Promise<OtpDispatchResult>;
  verifyRemoteOtp?(input: { sessionInfo: string; code: string }): Promise<{ phoneNumber: string }>;
  verifyFirebaseIdToken?(idToken: string): Promise<{ phoneNumber: string; firebaseUid: string }>;
}

export async function verifyFirebasePhoneIdToken(
  idToken: string,
  options: {
    projectId: string;
    jwks?: FirebaseJwksResolver;
  },
): Promise<{ phoneNumber: string; firebaseUid: string }> {
  const resolver = options.jwks ?? defaultFirebaseJwks;
  try {
    const { payload } = await jwtVerify(idToken, resolver, {
      issuer: `https://securetoken.google.com/${options.projectId}`,
      audience: options.projectId,
    });

    const firebaseMeta = payload.firebase as
      { sign_in_provider?: string; identities?: Record<string, unknown> } | undefined;

    if (
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      firebaseMeta?.sign_in_provider !== 'phone' ||
      typeof payload.phone_number !== 'string'
    ) {
      throw new AppError(
        401,
        'INVALID_FIREBASE_TOKEN',
        'Firebase token does not represent a verified phone session.',
      );
    }

    const validPhone = phoneNumberSchema.safeParse(payload.phone_number);
    if (!validPhone.success) {
      throw new AppError(
        401,
        'INVALID_FIREBASE_TOKEN',
        'Verified Firebase phone number is not in E.164 format.',
      );
    }

    return {
      phoneNumber: validPhone.data,
      firebaseUid: payload.sub,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(401, 'INVALID_FIREBASE_TOKEN', 'Invalid or expired Firebase ID token.');
  }
}

export function createDevOtpAdapter(env: AppEnv): OtpDeliveryAdapter {
  if (env.NODE_ENV === 'production') {
    throw new Error('DevOtpAdapter must never be instantiated in production.');
  }
  return {
    provider: 'dev',
    async sendOtp({ phoneNumber, code, logger }) {
      logger.info(
        { phoneSuffix: phoneNumber.slice(-4), provider: 'dev' },
        'Issued development OTP challenge',
      );
      return {
        provider: 'dev',
        devCodeHint: code,
      };
    },
  };
}

export function createSmsWebhookOtpAdapter(env: AppEnv): OtpDeliveryAdapter {
  const endpoint = env.SMS_PROVIDER_URL;
  const apiKey = env.SMS_PROVIDER_API_KEY;
  if (!endpoint || !apiKey) {
    throw new Error('SMS_PROVIDER_URL and SMS_PROVIDER_API_KEY must be configured.');
  }

  return {
    provider: 'sms',
    async sendOtp({ phoneNumber, code, expiresInSeconds, logger }) {
      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            to: phoneNumber,
            senderId: env.SMS_SENDER_ID,
            message: `Your Cadence verification code is ${code}. It expires in ${Math.round(expiresInSeconds / 60)} minutes.`,
          }),
        });
      } catch {
        logger.error({ provider: 'sms' }, 'SMS provider network request failed');
        throw new AppError(
          503,
          'SMS_DELIVERY_FAILED',
          'Unable to reach verification service. Please try again.',
        );
      }

      if (!response.ok) {
        logger.error({ provider: 'sms', status: response.status }, 'SMS provider rejected request');
        throw new AppError(
          502,
          'SMS_DELIVERY_FAILED',
          'Unable to send verification code right now. Please try again.',
        );
      }

      return { provider: 'sms' };
    },
  };
}

export function createFirebaseOtpAdapter(
  env: AppEnv,
  jwksOverride?: FirebaseJwksResolver,
): OtpDeliveryAdapter {
  const projectId = env.FIREBASE_PROJECT_ID;
  if (!projectId) {
    throw new Error('FIREBASE_PROJECT_ID must be configured when OTP_PROVIDER=firebase.');
  }

  return {
    provider: 'firebase',
    async sendOtp({ phoneNumber, recaptchaToken, logger }) {
      if (!env.FIREBASE_WEB_API_KEY) {
        throw new AppError(
          503,
          'FIREBASE_CONFIG_INCOMPLETE',
          'Firebase client phone verification requires FIREBASE_WEB_API_KEY or client ID token sign-in.',
        );
      }
      if (!recaptchaToken) {
        throw new AppError(
          400,
          'RECAPTCHA_REQUIRED',
          'Client reCAPTCHA or Play Integrity token is required for Firebase SMS dispatch.',
        );
      }

      let response: Response;
      try {
        response = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:sendVerificationCode?key=${encodeURIComponent(env.FIREBASE_WEB_API_KEY)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phoneNumber, recaptchaToken }),
          },
        );
      } catch {
        logger.error({ provider: 'firebase' }, 'Firebase Identity Toolkit request failed');
        throw new AppError(503, 'FIREBASE_UNAVAILABLE', 'Unable to reach Firebase Auth service.');
      }

      if (!response.ok) {
        logger.warn({ provider: 'firebase', status: response.status }, 'Firebase SMS send failed');
        throw new AppError(
          502,
          'FIREBASE_SMS_FAILED',
          'Unable to send verification code via Firebase.',
        );
      }

      const payload = (await response.json()) as { sessionInfo?: string };
      if (!payload.sessionInfo) {
        throw new AppError(502, 'FIREBASE_SMS_FAILED', 'Missing Firebase verification session.');
      }

      return {
        provider: 'firebase',
        externalSessionInfo: payload.sessionInfo,
      };
    },

    async verifyRemoteOtp({ sessionInfo, code }) {
      if (!env.FIREBASE_WEB_API_KEY) {
        throw new AppError(
          503,
          'FIREBASE_CONFIG_INCOMPLETE',
          'FIREBASE_WEB_API_KEY is not configured.',
        );
      }

      let response: Response;
      try {
        response = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPhoneNumber?key=${encodeURIComponent(env.FIREBASE_WEB_API_KEY)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionInfo, code }),
          },
        );
      } catch {
        throw new AppError(503, 'FIREBASE_UNAVAILABLE', 'Unable to reach Firebase Auth service.');
      }

      if (!response.ok) {
        throw new AppError(401, 'INVALID_OTP_CODE', 'Invalid or expired verification code.');
      }

      const payload = (await response.json()) as { phoneNumber?: string };
      const parsed = phoneNumberSchema.safeParse(payload.phoneNumber);
      if (!parsed.success) {
        throw new AppError(502, 'FIREBASE_VERIFY_FAILED', 'Firebase returned invalid phone data.');
      }
      return { phoneNumber: parsed.data };
    },

    async verifyFirebaseIdToken(idToken: string) {
      return verifyFirebasePhoneIdToken(idToken, {
        projectId,
        jwks: jwksOverride,
      });
    },
  };
}

export function createOtpAdapter(env: AppEnv): OtpDeliveryAdapter {
  if (env.OTP_PROVIDER === 'sms') return createSmsWebhookOtpAdapter(env);
  if (env.OTP_PROVIDER === 'firebase') return createFirebaseOtpAdapter(env);
  return createDevOtpAdapter(env);
}
