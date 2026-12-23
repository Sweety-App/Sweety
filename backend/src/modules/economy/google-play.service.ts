import crypto from 'node:crypto';
import type { AppEnv } from '../../config/env.js';
import { AppError } from '../../utils/errors.js';

interface GooglePlayProductPurchase {
  orderId?: string;
  purchaseState?: number;
  consumptionState?: number;
  purchaseTimeMillis?: string;
  acknowledgementState?: number;
  purchaseType?: number;
  obfuscatedExternalAccountId?: string;
}

function base64Url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

async function getPublisherAccessToken(env: AppEnv): Promise<string> {
  const email = env.GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL;
  const privateKey = env.GOOGLE_PLAY_SERVICE_ACCOUNT_PRIVATE_KEY;
  if (!email || !privateKey) {
    throw new AppError(503, 'PLAY_VERIFICATION_UNAVAILABLE', 'Google Play purchase verification is not configured.');
  }
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64Url(JSON.stringify({
    iss: email,
    scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = `${header}.${claims}`;
  const normalizedKey = privateKey.replace(/\\n/g, '\n');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const assertion = `${unsigned}.${signer.sign(normalizedKey, 'base64url')}`;
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) {
    throw new AppError(502, 'PLAY_AUTH_FAILED', 'Google Play verification credentials were rejected.');
  }
  const body = await response.json() as { access_token?: string };
  if (!body.access_token) throw new AppError(502, 'PLAY_AUTH_FAILED', 'Google Play did not return an access token.');
  return body.access_token;
}

export async function verifyGooglePlayProductPurchase(env: AppEnv, productId: string, purchaseToken: string, expectedUserId: string): Promise<{
  orderId: string | null;
  purchasedAt: Date | null;
  purchaseState: number;
}> {
  const accessToken = await getPublisherAccessToken(env);
  const url = new URL(
    `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(env.GOOGLE_PLAY_PACKAGE_NAME)}` +
    `/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}`,
  );
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(12_000),
  });
  if (response.status === 404) throw new AppError(400, 'PURCHASE_NOT_FOUND', 'Google Play could not validate this purchase token.');
  if (!response.ok) throw new AppError(502, 'PLAY_VERIFICATION_FAILED', 'Google Play purchase verification failed.');
  const purchase = await response.json() as GooglePlayProductPurchase;
  if (purchase.obfuscatedExternalAccountId && purchase.obfuscatedExternalAccountId !== expectedUserId) {
    throw new AppError(409, 'PURCHASE_ACCOUNT_MISMATCH', 'This Google Play purchase is linked to another Tweo account.');
  }
  if (typeof purchase.purchaseState !== 'number') {
    throw new AppError(502, 'PLAY_VERIFICATION_INVALID', 'Google Play returned an incomplete purchase record.');
  }
  return {
    orderId: purchase.orderId ?? null,
    purchasedAt: purchase.purchaseTimeMillis ? new Date(Number(purchase.purchaseTimeMillis)) : null,
    purchaseState: purchase.purchaseState,
  };
}
