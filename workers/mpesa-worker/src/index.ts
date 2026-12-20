import { AuthError, verifySystemOwnerRequest } from './auth';
import {
  decryptSecret,
  encryptSecret,
  generateSecureToken,
  sha256Hex,
  timingSafeEqual,
} from './crypto';
import {
  type DarajaCredentials,
  type DarajaEnvironment,
  fetchDarajaAccessToken,
  initiateCustomerBuyGoodsStkPush,
  normalizeKenyanPhone,
  queryStkPushStatus,
} from './daraja';

export interface Env {
  DB: D1Database;
  FIREBASE_PROJECT_ID: string;
  FIREBASE_DATABASE_ID: string;
  AUTHORIZED_OWNER_EMAIL: string;
  ALLOWED_ORIGINS: string;
  WORKER_PUBLIC_URL: string;
  CREDENTIALS_ENCRYPTION_KEY: string;
}

interface ConfigRow {
  id: number;
  environment: DarajaEnvironment;
  business_short_code: string;
  till_number: string;
  consumer_key_enc: string;
  consumer_secret_enc: string;
  passkey_enc: string;
  callback_token_enc: string;
  callback_token_hash: string;
  last_test_status: string;
  last_test_at: string | null;
  last_test_message: string;
  updated_by: string;
  updated_at: string;
}

interface OrderRow {
  id: string;
  order_ref: string;
  status_token: string;
  kind: 'resource' | 'ai_access';
  resource_id: string;
  resource_title: string;
  expected_amount: number;
  phone: string;
  merchant_request_id: string;
  checkout_request_id: string | null;
  status: 'initiated' | 'pending' | 'paid' | 'failed' | 'cancelled' | 'amount_mismatch';
  mpesa_receipt: string;
  paid_amount: number | null;
  result_code: number | null;
  result_desc: string;
  grant_id: string;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

interface GrantRow {
  id: string;
  order_id: string;
  kind: 'resource' | 'ai_access';
  resource_id: string;
  resource_title: string;
  mpesa_receipt: string;
  active: number;
  expires_at_ms: number;
  expires_at: string;
  created_at: string;
}

const ACCESS_DURATION_MS = 24 * 60 * 60 * 1000;

function getCorsHeaders(request: Request, env: Env): HeadersInit {
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (origin && allowed.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(
  body: unknown,
  status: number,
  request: Request,
  env: Env
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...getCorsHeaders(request, env),
    },
  });
}

async function getConfigRow(env: Env): Promise<ConfigRow | null> {
  return env.DB.prepare('SELECT * FROM mpesa_config WHERE id = 1').first<ConfigRow>();
}

function isConfigComplete(row: ConfigRow | null): boolean {
  return Boolean(
    row &&
      row.business_short_code &&
      row.till_number &&
      row.consumer_key_enc &&
      row.consumer_secret_enc &&
      row.passkey_enc &&
      row.callback_token_hash
  );
}

async function decryptCredentials(row: ConfigRow, env: Env): Promise<DarajaCredentials> {
  if (!isConfigComplete(row)) {
    throw new Error('M-Pesa Till API credentials are incomplete.');
  }
  const [consumerKey, consumerSecret, passkey] = await Promise.all([
    decryptSecret(row.consumer_key_enc, env.CREDENTIALS_ENCRYPTION_KEY),
    decryptSecret(row.consumer_secret_enc, env.CREDENTIALS_ENCRYPTION_KEY),
    decryptSecret(row.passkey_enc, env.CREDENTIALS_ENCRYPTION_KEY),
  ]);
  return {
    environment: row.environment === 'production' ? 'production' : 'sandbox',
    consumerKey,
    consumerSecret,
    passkey,
    businessShortCode: row.business_short_code,
    tillNumber: row.till_number,
  };
}

function formatMaskedConfig(row: ConfigRow | null, env: Env) {
  const hasPublicUrl = Boolean((env.WORKER_PUBLIC_URL || '').trim().startsWith('https://'));
  return {
    configured: isConfigComplete(row),
    hasEncryptionKey: Boolean(env.CREDENTIALS_ENCRYPTION_KEY),
    hasWorkerPublicUrl: hasPublicUrl,
    environment: row?.environment || 'sandbox',
    businessShortCode: row?.business_short_code || '',
    tillNumber: row?.till_number || '',
    hasConsumerKey: Boolean(row?.consumer_key_enc),
    hasConsumerSecret: Boolean(row?.consumer_secret_enc),
    hasPasskey: Boolean(row?.passkey_enc),
    callbackUrlPreview: hasPublicUrl
      ? `${env.WORKER_PUBLIC_URL.replace(/\/+$/, '')}/api/mpesa/callback/••••••••`
      : '',
    lastTestStatus: row?.last_test_status || 'untested',
    lastTestAt: row?.last_test_at || null,
    lastTestMessage: row?.last_test_message || '',
    updatedAt: row?.updated_at || null,
  };
}

// Fetch authoritative price from public Firestore REST API so callers cannot tamper with amounts.
async function fetchAuthoritativeItem(
  env: Env,
  kind: 'resource' | 'ai_access',
  resourceId: string
): Promise<{ title: string; amount: number }> {
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    env.FIREBASE_PROJECT_ID
  )}/databases/${encodeURIComponent(env.FIREBASE_DATABASE_ID)}/documents`;

  if (kind === 'ai_access') {
    const res = await fetch(`${base}/settings/platform`);
    if (!res.ok) {
      throw new Error('Unable to verify AI Studio pass price.');
    }
    const doc = (await res.json()) as {
      fields?: { aiAccessPrice?: { integerValue?: string; doubleValue?: number } };
    };
    const rawPrice =
      Number(doc.fields?.aiAccessPrice?.integerValue ?? doc.fields?.aiAccessPrice?.doubleValue ?? 0);
    if (!Number.isFinite(rawPrice) || rawPrice < 1) {
      throw new Error('AI Studio 24-hour pass price is not configured.');
    }
    return { title: 'AI Studio 24-hour pass', amount: Math.floor(rawPrice) };
  }

  if (!/^[a-zA-Z0-9_\-]{1,128}$/.test(resourceId)) {
    throw new Error('Invalid learning material ID.');
  }
  const res = await fetch(`${base}/resources/${encodeURIComponent(resourceId)}`);
  if (!res.ok) {
    throw new Error('Learning material not found.');
  }
  const doc = (await res.json()) as {
    fields?: {
      title?: { stringValue?: string };
      status?: { stringValue?: string };
      price?: { integerValue?: string; doubleValue?: number };
    };
  };
  if (doc.fields?.status?.stringValue !== 'published') {
    throw new Error('This learning material is not currently published.');
  }
  const rawPrice = Number(doc.fields?.price?.integerValue ?? doc.fields?.price?.doubleValue ?? 0);
  if (!Number.isFinite(rawPrice) || rawPrice < 1) {
    throw new Error('Material price is invalid.');
  }
  return {
    title: doc.fields?.title?.stringValue || 'Learning material',
    amount: Math.floor(rawPrice),
  };
}

function parseCallbackMetadata(
  items?: Array<{ Name?: string; Value?: string | number }>
): { amount: number | null; receipt: string; phone: string } {
  let amount: number | null = null;
  let receipt = '';
  let phone = '';
  for (const item of items || []) {
    if (item.Name === 'Amount' && item.Value !== undefined) {
      amount = Math.round(Number(item.Value));
    } else if (item.Name === 'MpesaReceiptNumber' && item.Value !== undefined) {
      receipt = String(item.Value).trim().toUpperCase().slice(0, 40);
    } else if (item.Name === 'PhoneNumber' && item.Value !== undefined) {
      phone = String(item.Value).trim().slice(0, 20);
    }
  }
  return { amount, receipt, phone };
}

async function handleGetAdminSettings(request: Request, env: Env): Promise<Response> {
  await verifySystemOwnerRequest(request, env.FIREBASE_PROJECT_ID, env.AUTHORIZED_OWNER_EMAIL);
  const row = await getConfigRow(env);
  return jsonResponse(formatMaskedConfig(row, env), 200, request, env);
}

async function handlePutAdminSettings(request: Request, env: Env): Promise<Response> {
  const admin = await verifySystemOwnerRequest(
    request,
    env.FIREBASE_PROJECT_ID,
    env.AUTHORIZED_OWNER_EMAIL
  );
  if (!env.CREDENTIALS_ENCRYPTION_KEY) {
    return jsonResponse(
      { error: 'Cloudflare Worker secret CREDENTIALS_ENCRYPTION_KEY is not set.' },
      500,
      request,
      env
    );
  }

  const body = (await request.json().catch(() => null)) as {
    environment?: string;
    businessShortCode?: string;
    tillNumber?: string;
    consumerKey?: string;
    consumerSecret?: string;
    passkey?: string;
    rotateCallbackToken?: boolean;
  } | null;
  if (!body) {
    return jsonResponse({ error: 'Invalid JSON payload.' }, 400, request, env);
  }

  const environment: DarajaEnvironment =
    body.environment === 'production' ? 'production' : 'sandbox';
  const businessShortCode = String(body.businessShortCode || '').replace(/[^0-9]/g, '');
  const tillNumber = String(body.tillNumber || '').replace(/[^0-9]/g, '');
  if (!/^\d{5,10}$/.test(businessShortCode)) {
    return jsonResponse(
      { error: 'Business Short Code must be 5 to 10 digits.' },
      400,
      request,
      env
    );
  }
  if (!/^\d{5,10}$/.test(tillNumber)) {
    return jsonResponse(
      { error: 'Buy Goods Till Number must be 5 to 10 digits.' },
      400,
      request,
      env
    );
  }

  const existing = await getConfigRow(env);
  const newConsumerKey = String(body.consumerKey || '').trim();
  const newConsumerSecret = String(body.consumerSecret || '').trim();
  const newPasskey = String(body.passkey || '').trim();

  const consumerKeyEnc = newConsumerKey
    ? await encryptSecret(newConsumerKey, env.CREDENTIALS_ENCRYPTION_KEY)
    : existing?.consumer_key_enc || '';
  const consumerSecretEnc = newConsumerSecret
    ? await encryptSecret(newConsumerSecret, env.CREDENTIALS_ENCRYPTION_KEY)
    : existing?.consumer_secret_enc || '';
  const passkeyEnc = newPasskey
    ? await encryptSecret(newPasskey, env.CREDENTIALS_ENCRYPTION_KEY)
    : existing?.passkey_enc || '';

  let callbackTokenEnc = existing?.callback_token_enc || '';
  let callbackTokenHash = existing?.callback_token_hash || '';
  if (!callbackTokenEnc || !callbackTokenHash || body.rotateCallbackToken) {
    const rawCallbackToken = generateSecureToken('cb', 24);
    callbackTokenEnc = await encryptSecret(rawCallbackToken, env.CREDENTIALS_ENCRYPTION_KEY);
    callbackTokenHash = await sha256Hex(rawCallbackToken);
  }

  const nowIso = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO mpesa_config (
      id, environment, business_short_code, till_number,
      consumer_key_enc, consumer_secret_enc, passkey_enc,
      callback_token_enc, callback_token_hash,
      last_test_status, last_test_at, last_test_message, updated_by, updated_at
    ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, 'untested', NULL, '', ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      environment = excluded.environment,
      business_short_code = excluded.business_short_code,
      till_number = excluded.till_number,
      consumer_key_enc = excluded.consumer_key_enc,
      consumer_secret_enc = excluded.consumer_secret_enc,
      passkey_enc = excluded.passkey_enc,
      callback_token_enc = excluded.callback_token_enc,
      callback_token_hash = excluded.callback_token_hash,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at`
  )
    .bind(
      environment,
      businessShortCode,
      tillNumber,
      consumerKeyEnc,
      consumerSecretEnc,
      passkeyEnc,
      callbackTokenEnc,
      callbackTokenHash,
      admin.uid,
      nowIso
    )
    .run();

  const updated = await getConfigRow(env);
  return jsonResponse(formatMaskedConfig(updated, env), 200, request, env);
}

async function handleTestAdminConnection(request: Request, env: Env): Promise<Response> {
  await verifySystemOwnerRequest(request, env.FIREBASE_PROJECT_ID, env.AUTHORIZED_OWNER_EMAIL);
  const row = await getConfigRow(env);
  if (!row || !isConfigComplete(row)) {
    return jsonResponse(
      { ok: false, error: 'Save all required M-Pesa Till API credentials before testing.' },
      400,
      request,
      env
    );
  }

  const body = (await request.json().catch(() => ({}))) as { testPhone?: string };
  const nowIso = new Date().toISOString();

  try {
    const creds = await decryptCredentials(row, env);
    // 1. Real Safaricom Daraja OAuth token test
    const accessToken = await fetchDarajaAccessToken(creds);

    // 2. Optional real STK Push initiation test if owner supplied a phone number
    let stkResult: { checkoutRequestId?: string; customerMessage?: string } | null = null;
    if (body.testPhone && body.testPhone.trim()) {
      const publicUrl = (env.WORKER_PUBLIC_URL || '').replace(/\/+$/, '');
      if (!publicUrl.startsWith('https://')) {
        throw new Error('Set WORKER_PUBLIC_URL (https://...) in wrangler.toml before testing STK Push.');
      }
      const phone = normalizeKenyanPhone(body.testPhone);
      const rawCallbackToken = await decryptSecret(
        row.callback_token_enc,
        env.CREDENTIALS_ENCRYPTION_KEY
      );
      const callbackUrl = `${publicUrl}/api/mpesa/callback/${rawCallbackToken}`;
      const pushed = await initiateCustomerBuyGoodsStkPush(creds, accessToken, {
        phone,
        amount: 1,
        callbackUrl,
        accountReference: 'CBETEST',
        transactionDesc: 'STK Test',
      });
      stkResult = {
        checkoutRequestId: pushed.CheckoutRequestID,
        customerMessage: pushed.CustomerMessage,
      };
    }

    const message = stkResult
      ? `OAuth succeeded and Safaricom accepted test STK Push (${stkResult.checkoutRequestId || 'queued'}).`
      : `Safaricom ${creds.environment} OAuth token verified successfully.`;

    await env.DB.prepare(
      `UPDATE mpesa_config SET last_test_status = 'ok', last_test_at = ?, last_test_message = ? WHERE id = 1`
    )
      .bind(nowIso, message)
      .run();

    return jsonResponse(
      {
        ok: true,
        environment: creds.environment,
        tokenVerified: true,
        stkInitiated: Boolean(stkResult),
        checkoutRequestId: stkResult?.checkoutRequestId || null,
        message,
      },
      200,
      request,
      env
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Connection test failed.';
    await env.DB.prepare(
      `UPDATE mpesa_config SET last_test_status = 'failed', last_test_at = ?, last_test_message = ? WHERE id = 1`
    )
      .bind(nowIso, message.slice(0, 300))
      .run();
    return jsonResponse({ ok: false, error: message }, 502, request, env);
  }
}

async function handleGetAdminOrders(request: Request, env: Env): Promise<Response> {
  await verifySystemOwnerRequest(request, env.FIREBASE_PROJECT_ID, env.AUTHORIZED_OWNER_EMAIL);
  const { results } = await env.DB.prepare(
    `SELECT id, order_ref, kind, resource_id, resource_title, expected_amount, phone,
            checkout_request_id, status, mpesa_receipt, paid_amount, result_code, result_desc,
            grant_id, expires_at, created_at, updated_at
     FROM stk_orders ORDER BY created_at DESC LIMIT 100`
  ).all();
  return jsonResponse({ orders: results || [] }, 200, request, env);
}

async function handleRevokeAdminOrder(
  request: Request,
  env: Env,
  orderId: string
): Promise<Response> {
  await verifySystemOwnerRequest(request, env.FIREBASE_PROJECT_ID, env.AUTHORIZED_OWNER_EMAIL);
  await env.DB.prepare(
    `UPDATE access_grants SET active = 0 WHERE order_id = ?`
  )
    .bind(orderId)
    .run();
  return jsonResponse({ ok: true }, 200, request, env);
}

async function handlePublicStatus(request: Request, env: Env): Promise<Response> {
  const row = await getConfigRow(env);
  const hasPublicUrl = Boolean((env.WORKER_PUBLIC_URL || '').trim().startsWith('https://'));
  const enabled = Boolean(isConfigComplete(row) && hasPublicUrl && env.CREDENTIALS_ENCRYPTION_KEY);
  return jsonResponse(
    {
      enabled,
      environment: enabled && row ? row.environment : null,
      tillNumber: enabled && row ? row.till_number : '',
    },
    200,
    request,
    env
  );
}

async function handlePublicStkPush(request: Request, env: Env): Promise<Response> {
  const row = await getConfigRow(env);
  if (!row || !isConfigComplete(row) || !env.CREDENTIALS_ENCRYPTION_KEY) {
    return jsonResponse(
      { error: 'M-Pesa STK Push is not configured yet.' },
      503,
      request,
      env
    );
  }
  const publicUrl = (env.WORKER_PUBLIC_URL || '').replace(/\/+$/, '');
  if (!publicUrl.startsWith('https://')) {
    return jsonResponse(
      { error: 'M-Pesa callback URL is not configured on the backend.' },
      503,
      request,
      env
    );
  }

  const body = (await request.json().catch(() => null)) as {
    kind?: string;
    resourceId?: string;
    phone?: string;
  } | null;
  if (!body) {
    return jsonResponse({ error: 'Invalid payment request.' }, 400, request, env);
  }

  const kind: 'resource' | 'ai_access' = body.kind === 'ai_access' ? 'ai_access' : 'resource';
  const resourceId = kind === 'ai_access' ? '' : String(body.resourceId || '').trim();

  let phone: string;
  let item: { title: string; amount: number };
  try {
    phone = normalizeKenyanPhone(String(body.phone || ''));
    item = await fetchAuthoritativeItem(env, kind, resourceId);
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Invalid payment request.' },
      400,
      request,
      env
    );
  }

  // Prevent spammy duplicate pending STK prompts within 60 seconds
  const cutoffIso = new Date(Date.now() - 60 * 1000).toISOString();
  const recentPending = await env.DB.prepare(
    `SELECT id FROM stk_orders
     WHERE phone = ? AND resource_id = ? AND status IN ('initiated', 'pending') AND created_at > ?
     LIMIT 1`
  )
    .bind(phone, resourceId, cutoffIso)
    .first();
  if (recentPending) {
    return jsonResponse(
      { error: 'An M-Pesa prompt was already sent to this phone. Please check your phone or wait 60 seconds.' },
      429,
      request,
      env
    );
  }

  const orderId = generateSecureToken('ord', 16);
  const statusToken = generateSecureToken('stk', 20);
  const orderRef = `CBE${orderId.slice(4, 12).toUpperCase()}`;
  const nowIso = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO stk_orders (
      id, order_ref, status_token, kind, resource_id, resource_title,
      expected_amount, phone, status, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'initiated', ?, ?)`
  )
    .bind(orderId, orderRef, statusToken, kind, resourceId, item.title, item.amount, phone, nowIso, nowIso)
    .run();

  try {
    const creds = await decryptCredentials(row, env);
    const accessToken = await fetchDarajaAccessToken(creds);
    const rawCallbackToken = await decryptSecret(
      row.callback_token_enc,
      env.CREDENTIALS_ENCRYPTION_KEY
    );
    const callbackUrl = `${publicUrl}/api/mpesa/callback/${rawCallbackToken}`;

    const darajaRes = await initiateCustomerBuyGoodsStkPush(creds, accessToken, {
      phone,
      amount: item.amount,
      callbackUrl,
      accountReference: orderRef,
      transactionDesc: kind === 'ai_access' ? 'AI Pass 24h' : 'CBE Material',
    });

    await env.DB.prepare(
      `UPDATE stk_orders
       SET merchant_request_id = ?, checkout_request_id = ?, status = 'pending', updated_at = ?
       WHERE id = ?`
    )
      .bind(
        darajaRes.MerchantRequestID || '',
        darajaRes.CheckoutRequestID || null,
        new Date().toISOString(),
        orderId
      )
      .run();

    return jsonResponse(
      {
        orderId,
        orderRef,
        statusToken,
        checkoutRequestId: darajaRes.CheckoutRequestID || null,
        amount: item.amount,
        resourceTitle: item.title,
        status: 'pending',
        customerMessage:
          'Check your phone and enter your M-Pesa PIN to complete payment.',
      },
      200,
      request,
      env
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to send M-Pesa prompt.';
    await env.DB.prepare(
      `UPDATE stk_orders SET status = 'failed', result_desc = ?, updated_at = ? WHERE id = ?`
    )
      .bind(message.slice(0, 240), new Date().toISOString(), orderId)
      .run();
    return jsonResponse({ error: message }, 502, request, env);
  }
}

async function handleSafaricomCallback(
  request: Request,
  env: Env,
  suppliedToken: string
): Promise<Response> {
  const row = await getConfigRow(env);
  if (!row || !row.callback_token_hash) {
    return new Response(JSON.stringify({ ResultCode: 1, ResultDesc: 'Not configured' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const suppliedHash = await sha256Hex(suppliedToken);
  if (!timingSafeEqual(suppliedHash, row.callback_token_hash)) {
    return new Response(JSON.stringify({ ResultCode: 1, ResultDesc: 'Unauthorized' }), {
      status: 403,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const rawBody = await request.text();
  const payloadHash = await sha256Hex(rawBody);
  const nowIso = new Date().toISOString();

  // Deduplicate exact callback replays
  const alreadyProcessed = await env.DB.prepare(
    'SELECT id FROM mpesa_callbacks WHERE payload_sha256 = ?'
  )
    .bind(payloadHash)
    .first();
  if (alreadyProcessed) {
    return new Response(JSON.stringify({ ResultCode: 0, ResultDesc: 'Duplicate ignored' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  let parsed: {
    Body?: {
      stkCallback?: {
        CheckoutRequestID?: string;
        ResultCode?: number;
        ResultDesc?: string;
        CallbackMetadata?: {
          Item?: Array<{ Name?: string; Value?: string | number }>;
        };
      };
    };
  };
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return new Response(JSON.stringify({ ResultCode: 1, ResultDesc: 'Invalid JSON' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const stk = parsed.Body?.stkCallback;
  const checkoutRequestId = stk?.CheckoutRequestID || '';
  if (!stk || !checkoutRequestId || typeof stk.ResultCode !== 'number') {
    return new Response(JSON.stringify({ ResultCode: 1, ResultDesc: 'Malformed callback' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const order = await env.DB.prepare(
    'SELECT * FROM stk_orders WHERE checkout_request_id = ?'
  )
    .bind(checkoutRequestId)
    .first<OrderRow>();

  const meta = parseCallbackMetadata(stk.CallbackMetadata?.Item);

  let normalizedCallbackPhone = '';
  if (meta.phone) {
    try {
      normalizedCallbackPhone = normalizeKenyanPhone(meta.phone);
    } catch {
      normalizedCallbackPhone = '';
    }
  }

  let verificationStatus = 'unknown_order';
  if (!order) {
    verificationStatus = 'unknown_order';
  } else if (order.status !== 'initiated' && order.status !== 'pending') {
    verificationStatus = 'already_finalized';
  } else if (stk.ResultCode === 1032) {
    verificationStatus = 'cancelled';
    await env.DB.prepare(
      `UPDATE stk_orders SET status = 'cancelled', result_code = ?, result_desc = ?, updated_at = ?
       WHERE id = ? AND status IN ('initiated', 'pending')`
    )
      .bind(stk.ResultCode, (stk.ResultDesc || 'Cancelled by user').slice(0, 240), nowIso, order.id)
      .run();
  } else if (stk.ResultCode !== 0) {
    verificationStatus = 'failed';
    await env.DB.prepare(
      `UPDATE stk_orders SET status = 'failed', result_code = ?, result_desc = ?, updated_at = ?
       WHERE id = ? AND status IN ('initiated', 'pending')`
    )
      .bind(stk.ResultCode, (stk.ResultDesc || 'Payment failed').slice(0, 240), nowIso, order.id)
      .run();
  } else if (
    meta.amount === null ||
    meta.amount !== order.expected_amount ||
    !meta.receipt
  ) {
    verificationStatus = 'amount_mismatch';
    await env.DB.prepare(
      `UPDATE stk_orders
       SET status = 'amount_mismatch', paid_amount = ?, mpesa_receipt = ?, result_code = 0,
           result_desc = 'Amount or receipt verification failed', updated_at = ?
       WHERE id = ? AND status IN ('initiated', 'pending')`
    )
      .bind(meta.amount, meta.receipt, nowIso, order.id)
      .run();
  } else if (!normalizedCallbackPhone || normalizedCallbackPhone !== order.phone) {
    verificationStatus = 'phone_mismatch';
    await env.DB.prepare(
      `UPDATE stk_orders
       SET status = 'amount_mismatch', paid_amount = ?, mpesa_receipt = ?, result_code = 0,
           result_desc = 'Phone number verification failed', updated_at = ?
       WHERE id = ? AND status IN ('initiated', 'pending')`
    )
      .bind(meta.amount, meta.receipt, nowIso, order.id)
      .run();
  } else {
    verificationStatus = 'verified_paid';
    const grantId = generateSecureToken('gr', 20);
    const expiresAtMs = Date.now() + ACCESS_DURATION_MS;
    const expiresAtIso = new Date(expiresAtMs).toISOString();

    const updateResult = await env.DB.prepare(
      `UPDATE stk_orders
       SET status = 'paid', paid_amount = ?, mpesa_receipt = ?, result_code = 0,
           result_desc = ?, grant_id = ?, expires_at = ?, updated_at = ?
       WHERE id = ? AND status IN ('initiated', 'pending')`
    )
      .bind(
        meta.amount,
        meta.receipt,
        (stk.ResultDesc || 'Payment confirmed').slice(0, 240),
        grantId,
        expiresAtIso,
        nowIso,
        order.id
      )
      .run();

    if (updateResult.meta.changes === 1) {
      await env.DB.prepare(
        `INSERT OR IGNORE INTO access_grants (
          id, order_id, kind, resource_id, resource_title, mpesa_receipt,
          active, expires_at_ms, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
      )
        .bind(
          grantId,
          order.id,
          order.kind,
          order.resource_id,
          order.resource_title,
          meta.receipt,
          expiresAtMs,
          expiresAtIso,
          nowIso
        )
        .run();
    }
  }

  await env.DB.prepare(
    `INSERT OR IGNORE INTO mpesa_callbacks (
      id, checkout_request_id, payload_sha256, result_code, mpesa_receipt, amount,
      verification_status, received_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      generateSecureToken('cbk', 12),
      checkoutRequestId,
      payloadHash,
      stk.ResultCode,
      meta.receipt,
      meta.amount,
      verificationStatus,
      nowIso
    )
    .run();

  return new Response(JSON.stringify({ ResultCode: 0, ResultDesc: 'Accepted' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function handlePublicOrderStatus(
  request: Request,
  env: Env,
  statusToken: string
): Promise<Response> {
  if (!/^[a-zA-Z0-9_\-]{16,128}$/.test(statusToken)) {
    return jsonResponse({ error: 'Invalid status token.' }, 400, request, env);
  }
  const order = await env.DB.prepare(
    `SELECT order_ref, kind, resource_id, resource_title, expected_amount, status,
            mpesa_receipt, result_desc, grant_id, expires_at, created_at
     FROM stk_orders WHERE status_token = ?`
  )
    .bind(statusToken)
    .first<OrderRow>();
  if (!order) {
    return jsonResponse({ error: 'Order not found.' }, 404, request, env);
  }
  return jsonResponse(
    {
      orderRef: order.order_ref,
      kind: order.kind,
      resourceId: order.resource_id,
      resourceTitle: order.resource_title,
      amount: order.expected_amount,
      status: order.status,
      mpesaReceipt: order.mpesa_receipt,
      resultDesc: order.result_desc,
      grantId: order.status === 'paid' ? order.grant_id : '',
      expiresAt: order.expires_at,
      createdAt: order.created_at,
    },
    200,
    request,
    env
  );
}

async function handlePublicReconcile(
  request: Request,
  env: Env,
  statusToken: string
): Promise<Response> {
  const order = await env.DB.prepare('SELECT * FROM stk_orders WHERE status_token = ?')
    .bind(statusToken)
    .first<OrderRow>();
  if (!order || !order.checkout_request_id) {
    return jsonResponse({ error: 'Order not found.' }, 404, request, env);
  }
  if (order.status !== 'pending' && order.status !== 'initiated') {
    return handlePublicOrderStatus(request, env, statusToken);
  }
  const row = await getConfigRow(env);
  if (!row || !isConfigComplete(row)) {
    return handlePublicOrderStatus(request, env, statusToken);
  }
  try {
    const creds = await decryptCredentials(row, env);
    const token = await fetchDarajaAccessToken(creds);
    const queryRes = await queryStkPushStatus(creds, token, order.checkout_request_id);
    if (queryRes.ResultCode && queryRes.ResultCode !== '0') {
      const nextStatus = queryRes.ResultCode === '1032' ? 'cancelled' : 'failed';
      await env.DB.prepare(
        `UPDATE stk_orders SET status = ?, result_code = ?, result_desc = ?, updated_at = ?
         WHERE id = ? AND status IN ('initiated', 'pending')`
      )
        .bind(
          nextStatus,
          Number(queryRes.ResultCode),
          (queryRes.ResultDesc || 'Payment did not complete').slice(0, 240),
          new Date().toISOString(),
          order.id
        )
        .run();
    }
  } catch {
    // Keep pending status; callback remains authoritative
  }
  return handlePublicOrderStatus(request, env, statusToken);
}

async function handlePublicGrantCheck(
  request: Request,
  env: Env,
  grantId: string
): Promise<Response> {
  if (!/^[a-zA-Z0-9_\-]{16,128}$/.test(grantId)) {
    return jsonResponse({ error: 'Invalid access pass.' }, 400, request, env);
  }
  const grant = await env.DB.prepare('SELECT * FROM access_grants WHERE id = ?')
    .bind(grantId)
    .first<GrantRow>();
  if (!grant || grant.active !== 1 || grant.expires_at_ms <= Date.now()) {
    return jsonResponse(
      { active: false, error: 'This 24-hour access pass has expired or been revoked.' },
      403,
      request,
      env
    );
  }
  return jsonResponse(
    {
      active: true,
      id: grant.id,
      kind: grant.kind,
      resourceId: grant.resource_id,
      resourceTitle: grant.resource_title,
      mpesaReceipt: grant.mpesa_receipt,
      expiresAt: grant.expires_at,
      expiresAtMs: grant.expires_at_ms,
    },
    200,
    request,
    env
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: getCorsHeaders(request, env) });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      // Admin endpoints (strictly require verified Firebase System Owner ID token)
      if (path === '/api/admin/mpesa/settings' && request.method === 'GET') {
        return await handleGetAdminSettings(request, env);
      }
      if (path === '/api/admin/mpesa/settings' && request.method === 'PUT') {
        return await handlePutAdminSettings(request, env);
      }
      if (path === '/api/admin/mpesa/test' && request.method === 'POST') {
        return await handleTestAdminConnection(request, env);
      }
      if (path === '/api/admin/mpesa/orders' && request.method === 'GET') {
        return await handleGetAdminOrders(request, env);
      }
      const revokeMatch = path.match(/^\/api\/admin\/mpesa\/orders\/([a-zA-Z0-9_\-]+)\/revoke$/);
      if (revokeMatch && request.method === 'POST') {
        return await handleRevokeAdminOrder(request, env, revokeMatch[1]);
      }

      // Public customer endpoints
      if (path === '/api/mpesa/status' && request.method === 'GET') {
        return await handlePublicStatus(request, env);
      }
      if (path === '/api/mpesa/stk-push' && request.method === 'POST') {
        return await handlePublicStkPush(request, env);
      }
      const orderStatusMatch = path.match(/^\/api\/mpesa\/orders\/([a-zA-Z0-9_\-]+)$/);
      if (orderStatusMatch && request.method === 'GET') {
        return await handlePublicOrderStatus(request, env, orderStatusMatch[1]);
      }
      const reconcileMatch = path.match(/^\/api\/mpesa\/orders\/([a-zA-Z0-9_\-]+)\/reconcile$/);
      if (reconcileMatch && request.method === 'POST') {
        return await handlePublicReconcile(request, env, reconcileMatch[1]);
      }
      const grantMatch = path.match(/^\/api\/mpesa\/grants\/([a-zA-Z0-9_\-]+)$/);
      if (grantMatch && request.method === 'GET') {
        return await handlePublicGrantCheck(request, env, grantMatch[1]);
      }

      // Safaricom Daraja callback endpoint (authenticated by unguessable SHA-256-verified token)
      const callbackMatch = path.match(/^\/api\/mpesa\/callback\/([a-zA-Z0-9_\-]+)$/);
      if (callbackMatch && request.method === 'POST') {
        return await handleSafaricomCallback(request, env, callbackMatch[1]);
      }

      return jsonResponse({ error: 'Not found.' }, 404, request, env);
    } catch (err) {
      if (err instanceof AuthError) {
        return jsonResponse({ error: err.message }, err.status, request, env);
      }
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Internal server error.' },
        500,
        request,
        env
      );
    }
  },
};
