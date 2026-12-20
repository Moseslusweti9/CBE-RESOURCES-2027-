export type DarajaEnvironment = 'sandbox' | 'production';

export interface DarajaCredentials {
  environment: DarajaEnvironment;
  consumerKey: string;
  consumerSecret: string;
  passkey: string;
  businessShortCode: string;
  tillNumber: string;
}

export interface StkPushResponse {
  MerchantRequestID?: string;
  CheckoutRequestID?: string;
  ResponseCode?: string;
  ResponseDescription?: string;
  CustomerMessage?: string;
  errorCode?: string;
  errorMessage?: string;
}

export interface StkQueryResponse {
  ResponseCode?: string;
  ResponseDescription?: string;
  MerchantRequestID?: string;
  CheckoutRequestID?: string;
  ResultCode?: string;
  ResultDesc?: string;
  errorCode?: string;
  errorMessage?: string;
}

function getBaseUrl(env: DarajaEnvironment): string {
  return env === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke';
}

export function normalizeKenyanPhone(input: string): string {
  const digits = input.replace(/[^0-9]/g, '');
  let normalized = '';
  if (digits.startsWith('254') && digits.length === 12) {
    normalized = digits;
  } else if ((digits.startsWith('07') || digits.startsWith('01')) && digits.length === 10) {
    normalized = `254${digits.slice(1)}`;
  } else if ((digits.startsWith('7') || digits.startsWith('1')) && digits.length === 9) {
    normalized = `254${digits}`;
  }
  if (!/^254[17]\d{8}$/.test(normalized)) {
    throw new Error('Enter a valid Kenyan M-Pesa phone number (e.g. 0712345678 or 254712345678).');
  }
  return normalized;
}

export function formatNairobiTimestamp(date: Date = new Date()): string {
  // Africa/Nairobi is always UTC+3 (no DST)
  const eatMs = date.getTime() + 3 * 60 * 60 * 1000;
  const eat = new Date(eatMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return [
    eat.getUTCFullYear(),
    pad(eat.getUTCMonth() + 1),
    pad(eat.getUTCDate()),
    pad(eat.getUTCHours()),
    pad(eat.getUTCMinutes()),
    pad(eat.getUTCSeconds()),
  ].join('');
}

export function generateStkPassword(
  businessShortCode: string,
  passkey: string,
  timestamp: string
): string {
  return btoa(`${businessShortCode}${passkey}${timestamp}`);
}

export async function fetchDarajaAccessToken(creds: DarajaCredentials): Promise<string> {
  const auth = btoa(`${creds.consumerKey}:${creds.consumerSecret}`);
  const response = await fetch(
    `${getBaseUrl(creds.environment)}/oauth/v1/generate?grant_type=client_credentials`,
    {
      method: 'GET',
      headers: {
        Authorization: `Basic ${auth}`,
        Accept: 'application/json',
      },
    }
  );
  const text = await response.text();
  if (!response.ok) {
    let message = `Daraja OAuth failed (HTTP ${response.status}).`;
    try {
      const parsed = JSON.parse(text) as { errorMessage?: string };
      if (parsed.errorMessage) message = `Daraja OAuth failed: ${parsed.errorMessage}`;
    } catch {
      // Keep generic message
    }
    throw new Error(message);
  }
  const parsed = JSON.parse(text) as { access_token?: string };
  if (!parsed.access_token) {
    throw new Error('Safaricom Daraja did not return an access token.');
  }
  return parsed.access_token;
}

export async function initiateCustomerBuyGoodsStkPush(
  creds: DarajaCredentials,
  accessToken: string,
  params: {
    phone: string;
    amount: number;
    callbackUrl: string;
    accountReference: string;
    transactionDesc: string;
  }
): Promise<StkPushResponse> {
  const timestamp = formatNairobiTimestamp();
  const password = generateStkPassword(creds.businessShortCode, creds.passkey, timestamp);
  const amount = Math.floor(Number(params.amount));
  if (!Number.isFinite(amount) || amount < 1) {
    throw new Error('Payment amount must be at least KSh 1.');
  }

  const payload = {
    BusinessShortCode: creds.businessShortCode,
    Password: password,
    Timestamp: timestamp,
    TransactionType: 'CustomerBuyGoodsOnline',
    Amount: amount,
    PartyA: params.phone,
    PartyB: creds.tillNumber,
    PhoneNumber: params.phone,
    CallBackURL: params.callbackUrl,
    AccountReference: params.accountReference.replace(/[^A-Za-z0-9]/g, '').slice(0, 12) || 'CBERES',
    TransactionDesc: params.transactionDesc.replace(/[^A-Za-z0-9 ]/g, '').slice(0, 13) || 'CBE Resource',
  };

  const response = await fetch(`${getBaseUrl(creds.environment)}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = (await response.json().catch(() => ({}))) as StkPushResponse;
  if (!response.ok || data.ResponseCode !== '0') {
    const reason =
      data.errorMessage || data.ResponseDescription || `HTTP ${response.status} from Safaricom`;
    throw new Error(`STK Push rejected: ${reason}`);
  }
  return data;
}

export async function queryStkPushStatus(
  creds: DarajaCredentials,
  accessToken: string,
  checkoutRequestId: string
): Promise<StkQueryResponse> {
  const timestamp = formatNairobiTimestamp();
  const password = generateStkPassword(creds.businessShortCode, creds.passkey, timestamp);
  const response = await fetch(`${getBaseUrl(creds.environment)}/mpesa/stkpushquery/v1/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      BusinessShortCode: creds.businessShortCode,
      Password: password,
      Timestamp: timestamp,
      CheckoutRequestID: checkoutRequestId,
    }),
  });
  return (await response.json().catch(() => ({}))) as StkQueryResponse;
}
