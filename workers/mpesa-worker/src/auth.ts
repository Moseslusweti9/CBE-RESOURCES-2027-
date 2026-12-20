interface JwkKey {
  kid: string;
  kty: string;
  alg?: string;
  n: string;
  e: string;
}

interface JwkResponse {
  keys: JwkKey[];
}

export interface VerifiedAdminClaims {
  uid: string;
  email: string;
}

const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let cachedJwks: { keys: JwkKey[]; expiresAtMs: number } | null = null;

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function getFirebaseJwks(): Promise<JwkKey[]> {
  if (cachedJwks && cachedJwks.expiresAtMs > Date.now()) {
    return cachedJwks.keys;
  }
  const response = await fetch(FIREBASE_JWKS_URL, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error('Unable to fetch Firebase public verification keys.');
  }
  const cacheHeader = response.headers.get('cache-control') || '';
  const maxAgeMatch = cacheHeader.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.min(3600, Number(maxAgeMatch[1])) * 1000 : 1800 * 1000;
  const body = (await response.json()) as JwkResponse;
  cachedJwks = {
    keys: Array.isArray(body.keys) ? body.keys : [],
    expiresAtMs: Date.now() + ttlMs,
  };
  return cachedJwks.keys;
}

export async function verifySystemOwnerRequest(
  request: Request,
  firebaseProjectId: string,
  authorizedOwnerEmail: string
): Promise<VerifiedAdminClaims> {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new AuthError(401, 'Missing administrator authorization token.');
  }
  const token = authHeader.slice(7).trim();
  const segments = token.split('.');
  if (segments.length !== 3) {
    throw new AuthError(401, 'Malformed authorization token.');
  }

  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  };
  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlToBytes(segments[0])));
    payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(segments[1])));
  } catch {
    throw new AuthError(401, 'Invalid token encoding.');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new AuthError(401, 'Unsupported token signing algorithm.');
  }

  const keys = await getFirebaseJwks();
  const jwk = keys.find((item) => item.kid === header.kid);
  if (!jwk) {
    throw new AuthError(401, 'Signing key not recognized.');
  }

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const signedBytes = new TextEncoder().encode(`${segments[0]}.${segments[1]}`);
  const signatureBytes = base64UrlToBytes(segments[2]);
  const validSignature = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    signatureBytes,
    signedBytes
  );
  if (!validSignature) {
    throw new AuthError(401, 'Invalid token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${firebaseProjectId}`;
  if (payload.aud !== firebaseProjectId || payload.iss !== expectedIssuer) {
    throw new AuthError(401, 'Token audience or issuer mismatch.');
  }
  if (!payload.sub || typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new AuthError(401, 'Administrator session expired.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 60) {
    throw new AuthError(401, 'Invalid token issue time.');
  }
  if (payload.email_verified !== true || payload.email !== authorizedOwnerEmail) {
    throw new AuthError(403, 'Forbidden: not authorized as System Owner.');
  }

  return { uid: payload.sub, email: payload.email };
}

export class AuthError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
