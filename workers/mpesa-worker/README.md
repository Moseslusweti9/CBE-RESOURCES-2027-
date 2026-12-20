# CBE-RESOURCE M-Pesa Till STK Push Worker (Cloudflare Workers + D1)

This backend powers secure **Safaricom Daraja M-Pesa Express (`CustomerBuyGoodsOnline`)** STK Push payments for the existing **CBE-RESOURCE** project.

## Security Design

- Consumer Key, Consumer Secret, and Lipa na M-Pesa Passkey are encrypted at rest with **AES-256-GCM** using `CREDENTIALS_ENCRYPTION_KEY` stored only in Cloudflare Worker secrets.
- No Daraja credentials or OAuth access tokens are ever returned to the browser, stored in `localStorage`, or committed to Git.
- Every `/api/admin/mpesa/*` route cryptographically verifies the caller's Firebase ID token (`RS256`) against Google's public JWKS and enforces `email_verified === true` and `email === AUTHORIZED_OWNER_EMAIL`.
- Public STK Push requests look up the authoritative published price directly from Firestore on the server — client-submitted amounts are ignored.
- Safaricom callbacks require an unguessable secret token verified in constant time, deduplicate exact replays via `payload_sha256`, strictly match `paidAmount === expected_amount`, and only create a 24-hour `access_grants` row once per order.

## 1. Prerequisites

- Cloudflare account with Workers & D1 enabled
- Node.js 18+ and `npm`
- Safaricom Daraja Sandbox (and later Production) credentials for your Buy Goods Till (`CustomerBuyGoodsOnline`)

## 2. Create D1 Database & Apply Schema

```bash
cd workers/mpesa-worker
npm install
npx wrangler login
npx wrangler d1 create cbe-resource-mpesa-db
```

Copy the returned `database_id` into `workers/mpesa-worker/wrangler.toml`, then apply the schema:

```bash
npm run db:init:remote
```

## 3. Configure Secrets & Vars

Generate a 32-byte base64 encryption key and store it as a Cloudflare Worker secret (never commit it):

```bash
openssl rand -base64 32 | npx wrangler secret put CREDENTIALS_ENCRYPTION_KEY
```

Update `wrangler.toml`:
- Set `ALLOWED_ORIGINS` to your exact frontend origins (comma-separated, no trailing slashes).
- First deploy the Worker (`npm run deploy`) to get your `https://<name>.<subdomain>.workers.dev` URL, then paste that exact URL into `WORKER_PUBLIC_URL` in `wrangler.toml` and deploy again (`npm run deploy`).

## 4. Connect the Frontend

Set `VITE_MPESA_API_URL` in your frontend build environment (see root `.env.example`):

```bash
VITE_MPESA_API_URL=https://cbe-resource-mpesa.<your-subdomain>.workers.dev
```

Rebuild and restart/redeploy the frontend.

## 5. Sandbox Configuration & Test Checklist

Open the private System Owner Admin Portal (`/owner-portal/`) → **Payment Settings** → **M-Pesa Till API Settings**:

1. **API credentials**: Select **Sandbox**, enter your Daraja Sandbox Consumer Key, Consumer Secret, Passkey, Business Short Code, and Till Number. Click **Save API Settings**.
2. **OAuth test**: Leave Test Phone blank and click **Test STK Push Connection** to confirm real Safaricom Daraja OAuth token generation.
3. **STK Push initiation**: Enter a Safaricom sandbox test phone (`2547...`) and click **Test STK Push Connection** to verify a real `CustomerBuyGoodsOnline` prompt is accepted.
4. **Callback reception**: Confirm a row appears in `mpesa_callbacks` in D1 (`wrangler d1 execute cbe-resource-mpesa-db --remote --command="SELECT * FROM mpesa_callbacks ORDER BY received_at DESC LIMIT 5"`).
5. **Successful payment**: From the public site, initiate STK Push for a published material, approve on the test phone, and confirm the order moves to `paid` and unlocks for 24 hours.
6. **Failed or cancelled payment**: Cancel the prompt on the phone (`ResultCode 1032`) and verify status becomes `cancelled` with **no** unlock grant created.
7. **Duplicate callbacks**: Replay the exact same callback JSON to the callback URL and verify it returns `Duplicate ignored` without creating a second grant.
8. **Incorrect payment amount**: Test a callback whose `Amount` differs from `expected_amount` and verify status becomes `amount_mismatch` with **no** unlock grant created.

Only switch **Daraja Environment** to **Production** after every sandbox test passes with your live Buy Goods Till credentials.
