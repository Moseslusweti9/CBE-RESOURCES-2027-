import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { AdminOperationType, adminAuth, adminDb, handleAdminFirestoreError } from './adminFirebase';
import {
  DEFAULT_SETTINGS,
  DEFAULT_SITE_CONTENT,
  type CurriculumResource,
  type PaymentKind,
  type PaymentStatus,
  type PlatformSettings,
  type ResourceStatus,
  type SiteContent,
  type UnlockedAccessRecord,
  generateSecretToken,
} from '../lib/publicService';
import { LIMITS, clampText, isValidGradeValue, isValidHttpsUrl } from '../lib/validation';

export type {
  CurriculumResource,
  PaymentKind,
  PaymentStatus,
  PlatformSettings,
  ResourceStatus,
  SiteContent,
  UnlockedAccessRecord,
};

export type DarajaEnvironment = 'sandbox' | 'production';

export interface MpesaApiConfigView {
  configured: boolean;
  hasEncryptionKey: boolean;
  hasWorkerPublicUrl: boolean;
  environment: DarajaEnvironment;
  businessShortCode: string;
  tillNumber: string;
  hasConsumerKey: boolean;
  hasConsumerSecret: boolean;
  hasPasskey: boolean;
  callbackUrlPreview: string;
  lastTestStatus: 'untested' | 'ok' | 'failed' | string;
  lastTestAt: string | null;
  lastTestMessage: string;
  updatedAt: string | null;
}

export interface MpesaApiUpdateInput {
  environment: DarajaEnvironment;
  businessShortCode: string;
  tillNumber: string;
  consumerKey?: string;
  consumerSecret?: string;
  passkey?: string;
  rotateCallbackToken?: boolean;
}

export interface MpesaTestResult {
  ok: boolean;
  environment?: DarajaEnvironment;
  tokenVerified?: boolean;
  stkInitiated?: boolean;
  checkoutRequestId?: string | null;
  message?: string;
  error?: string;
}

export interface StkOrderAdminRow {
  id: string;
  order_ref: string;
  kind: PaymentKind;
  resource_id: string;
  resource_title: string;
  expected_amount: number;
  phone: string;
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

export interface PaymentRecord {
  id: string;
  statusToken: string;
  customerName: string;
  phone: string;
  reference: string;
  kind: PaymentKind;
  resourceId: string;
  resourceTitle: string;
  amount: number;
  status: PaymentStatus;
  grantId: string;
  approvedAt?: Timestamp | null;
  expiresAt?: Timestamp | null;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

const AUTHORIZED_OWNER_EMAIL = 'moseslusweti9@gmail.com';
const ACCESS_DURATION_MS = 24 * 60 * 60 * 1000;
const MPESA_API_URL = String(import.meta.env.VITE_MPESA_API_URL || '').trim().replace(/\/+$/, '');

export function getMpesaApiBaseUrl(): string {
  return MPESA_API_URL;
}

async function getAdminApiHeaders(): Promise<HeadersInit> {
  const user = adminAuth.currentUser;
  if (!user) {
    throw new Error('Sign in as the System Owner to manage M-Pesa API settings.');
  }
  const idToken = await user.getIdToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${idToken}`,
  };
}

function assertMpesaApiConfigured(): string {
  if (!MPESA_API_URL) {
    throw new Error(
      'M-Pesa Worker backend is not connected yet. Deploy workers/mpesa-worker and set VITE_MPESA_API_URL.'
    );
  }
  return MPESA_API_URL;
}

export async function fetchMpesaApiSettings(): Promise<MpesaApiConfigView> {
  const base = assertMpesaApiConfigured();
  const res = await fetch(`${base}/api/admin/mpesa/settings`, {
    method: 'GET',
    headers: await getAdminApiHeaders(),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<MpesaApiConfigView> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Unable to load M-Pesa API settings (HTTP ${res.status}).`);
  }
  return data as MpesaApiConfigView;
}

export async function saveMpesaApiSettings(
  input: MpesaApiUpdateInput
): Promise<MpesaApiConfigView> {
  const base = assertMpesaApiConfigured();
  const res = await fetch(`${base}/api/admin/mpesa/settings`, {
    method: 'PUT',
    headers: await getAdminApiHeaders(),
    body: JSON.stringify(input),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<MpesaApiConfigView> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Unable to save M-Pesa API settings (HTTP ${res.status}).`);
  }
  return data as MpesaApiConfigView;
}

export async function testMpesaApiConnection(testPhone?: string): Promise<MpesaTestResult> {
  const base = assertMpesaApiConfigured();
  const res = await fetch(`${base}/api/admin/mpesa/test`, {
    method: 'POST',
    headers: await getAdminApiHeaders(),
    body: JSON.stringify(testPhone?.trim() ? { testPhone: testPhone.trim() } : {}),
  });
  const data = (await res.json().catch(() => ({}))) as MpesaTestResult;
  if (!res.ok) {
    return {
      ok: false,
      error: data.error || `Connection test failed (HTTP ${res.status}).`,
    };
  }
  return data;
}

export async function fetchStkOrdersAdmin(): Promise<StkOrderAdminRow[]> {
  const base = assertMpesaApiConfigured();
  const res = await fetch(`${base}/api/admin/mpesa/orders`, {
    method: 'GET',
    headers: await getAdminApiHeaders(),
  });
  const data = (await res.json().catch(() => ({}))) as {
    orders?: StkOrderAdminRow[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `Unable to load STK Push orders (HTTP ${res.status}).`);
  }
  return Array.isArray(data.orders) ? data.orders : [];
}

export async function revokeStkOrderAdmin(orderId: string): Promise<void> {
  const base = assertMpesaApiConfigured();
  const res = await fetch(`${base}/api/admin/mpesa/orders/${encodeURIComponent(orderId)}/revoke`, {
    method: 'POST',
    headers: await getAdminApiHeaders(),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Unable to revoke STK Push grant (HTTP ${res.status}).`);
  }
}

export async function verifyAdminAccount(user: User): Promise<boolean> {
  if (!user.emailVerified) return false;
  if (user.email === AUTHORIZED_OWNER_EMAIL) return true;
  try {
    const snap = await getDoc(doc(adminDb, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function fetchAdminSettings(): Promise<PlatformSettings> {
  const path = 'settings/platform';
  try {
    const snap = await getDoc(doc(adminDb, 'settings', 'platform'));
    if (!snap.exists()) return DEFAULT_SETTINGS;
    const data = snap.data() as Partial<PlatformSettings>;
    return {
      mpesaType:
        data.mpesaType === 'Buy Goods (Till)' || data.mpesaType === 'Paybill'
          ? data.mpesaType
          : 'Send Money',
      phoneNumber: data.phoneNumber || '',
      paybillAccount: data.paybillAccount || '',
      payeeName: data.payeeName || 'CBE RESOURCE',
      instructions: data.instructions || DEFAULT_SETTINGS.instructions,
      aiAccessPrice: Number(data.aiAccessPrice || 0),
    };
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.GET, path);
  }
}

export async function saveAdminSettings(settings: PlatformSettings): Promise<void> {
  const path = 'settings/platform';
  try {
    await setDoc(doc(adminDb, 'settings', 'platform'), {
      mpesaType: settings.mpesaType,
      phoneNumber: clampText(settings.phoneNumber, LIMITS.settingsPhoneMax),
      paybillAccount: clampText(settings.paybillAccount, LIMITS.settingsAccountMax),
      payeeName: clampText(settings.payeeName, LIMITS.settingsPayeeMax),
      instructions: clampText(settings.instructions, LIMITS.settingsInstructionsMax),
      aiAccessPrice: Math.max(0, Math.min(100000, Math.floor(Number(settings.aiAccessPrice || 0)))),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.WRITE, path);
  }
}

export async function fetchAdminSiteContent(): Promise<SiteContent> {
  const path = 'siteContent/public';
  try {
    const snap = await getDoc(doc(adminDb, 'siteContent', 'public'));
    if (!snap.exists()) return DEFAULT_SITE_CONTENT;
    const d = snap.data() as Partial<SiteContent>;
    return {
      utilityLeft: d.utilityLeft || DEFAULT_SITE_CONTENT.utilityLeft,
      utilityRight: d.utilityRight || DEFAULT_SITE_CONTENT.utilityRight,
      heroKicker: d.heroKicker || DEFAULT_SITE_CONTENT.heroKicker,
      heroSubtitle: d.heroSubtitle || DEFAULT_SITE_CONTENT.heroSubtitle,
      whatsappTitle: d.whatsappTitle || DEFAULT_SITE_CONTENT.whatsappTitle,
      whatsappBody: d.whatsappBody || DEFAULT_SITE_CONTENT.whatsappBody,
      whatsappDisplay: d.whatsappDisplay || DEFAULT_SITE_CONTENT.whatsappDisplay,
      whatsappDigits: d.whatsappDigits || DEFAULT_SITE_CONTENT.whatsappDigits,
      founderName: d.founderName || DEFAULT_SITE_CONTENT.founderName,
      founderRole: d.founderRole || DEFAULT_SITE_CONTENT.founderRole,
      founderInstitution: d.founderInstitution || DEFAULT_SITE_CONTENT.founderInstitution,
      founderSpecialisation: d.founderSpecialisation || DEFAULT_SITE_CONTENT.founderSpecialisation,
      founderBio: d.founderBio || DEFAULT_SITE_CONTENT.founderBio,
      closingSubtitle: d.closingSubtitle || DEFAULT_SITE_CONTENT.closingSubtitle,
      footerTagline: d.footerTagline || DEFAULT_SITE_CONTENT.footerTagline,
    };
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.GET, path);
  }
}

export async function saveAdminSiteContent(content: SiteContent): Promise<void> {
  const path = 'siteContent/public';
  const cleanDigits = content.whatsappDigits.replace(/[^0-9]/g, '').slice(0, 20);
  try {
    await setDoc(doc(adminDb, 'siteContent', 'public'), {
      utilityLeft: clampText(content.utilityLeft, LIMITS.contentShortMax),
      utilityRight: clampText(content.utilityRight, LIMITS.contentShortMax),
      heroKicker: clampText(content.heroKicker, LIMITS.contentShortMax),
      heroSubtitle: clampText(content.heroSubtitle, LIMITS.contentHeroMax),
      whatsappTitle: clampText(content.whatsappTitle, LIMITS.contentTitleMax),
      whatsappBody: clampText(content.whatsappBody, LIMITS.contentBodyMax),
      whatsappDisplay: clampText(content.whatsappDisplay, 30),
      whatsappDigits: cleanDigits,
      founderName: clampText(content.founderName, LIMITS.contentShortMax),
      founderRole: clampText(content.founderRole, LIMITS.contentMediumMax),
      founderInstitution: clampText(content.founderInstitution, LIMITS.contentMediumMax),
      founderSpecialisation: clampText(content.founderSpecialisation, LIMITS.contentMediumMax),
      founderBio: clampText(content.founderBio, LIMITS.contentBioMax),
      closingSubtitle: clampText(content.closingSubtitle, LIMITS.contentTaglineMax),
      footerTagline: clampText(content.footerTagline, LIMITS.contentTaglineMax),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.WRITE, path);
  }
}

export async function fetchAllResourcesForAdmin(): Promise<CurriculumResource[]> {
  const path = 'resources';
  try {
    const snap = await getDocs(query(collection(adminDb, path), limit(100)));
    return snap.docs
      .map((item) => {
        const d = item.data() as Partial<CurriculumResource>;
        return {
          id: item.id,
          title: d.title || '',
          description: d.description || '',
          grade: d.grade || 'Grade 7',
          learningArea: d.learningArea || '',
          category: d.category || '',
          price: Math.max(1, Number(d.price || 20)),
          fileName: d.fileName || '',
          hasFile: Boolean(d.hasFile ?? Boolean(d.fileName)),
          status: d.status === 'archived' ? 'archived' : 'published',
          authorId: d.authorId || '',
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
        } satisfies CurriculumResource;
      })
      .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.LIST, path);
  }
}

export async function publishProtectedResource(
  authorId: string,
  input: {
    title: string;
    grade: string;
    learningArea: string;
    category: string;
    price: number;
    description: string;
    fileName: string;
    contentType: string;
    base64: string;
    externalUrl: string;
  }
): Promise<string> {
  const title = clampText(input.title, LIMITS.resourceTitleMax);
  const description = clampText(input.description, LIMITS.resourceDescMax);
  const learningArea = clampText(input.learningArea, LIMITS.resourceLearningAreaMax);
  const category = clampText(input.category, LIMITS.resourceCategoryMax);
  const externalUrl = clampText(input.externalUrl, LIMITS.fileExternalUrlMax);
  const fileName = clampText(
    input.fileName || (externalUrl ? `${title}.link` : ''),
    LIMITS.resourceFileNameMax
  );
  const price = Math.max(1, Math.min(100000, Math.floor(Number(input.price || 20))));

  if (title.length < LIMITS.resourceTitleMin) {
    throw new Error('Enter a resource title (at least 2 characters).');
  }
  if (!isValidGradeValue(input.grade)) {
    throw new Error('Select a valid grade between Grade 1 and Grade 12.');
  }
  if (!isValidHttpsUrl(externalUrl)) {
    throw new Error('Protected resource link must start with https://.');
  }
  if (!input.base64 && !externalUrl) {
    throw new Error('Upload a learning material file (up to 500 KB) or provide a protected HTTPS link.');
  }
  if (input.base64 && input.base64.length > LIMITS.fileBase64Max) {
    throw new Error('Uploaded file is too large for protected vault storage (keep under 500 KB).');
  }

  const resRef = doc(collection(adminDb, 'resources'));
  const fileRef = doc(adminDb, 'resourceFiles', resRef.id);
  const path = `resources/${resRef.id}`;

  try {
    const batch = writeBatch(adminDb);
    batch.set(resRef, {
      title,
      description,
      grade: input.grade,
      learningArea,
      category,
      price,
      fileName,
      hasFile: true,
      status: 'published',
      authorId,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(fileRef, {
      resourceId: resRef.id,
      fileName: fileName || 'material',
      contentType: clampText(input.contentType || 'application/octet-stream', 120),
      dataBase64: input.base64 || '',
      externalUrl,
      authorId,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return resRef.id;
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.WRITE, path);
  }
}

export async function updateResourceDetailsAdmin(
  resource: CurriculumResource,
  input: {
    title: string;
    grade: string;
    learningArea: string;
    category: string;
    price: number;
    description: string;
    newFileName?: string;
    newContentType?: string;
    newBase64?: string;
    newExternalUrl?: string;
  }
): Promise<void> {
  const title = clampText(input.title, LIMITS.resourceTitleMax);
  const description = clampText(input.description, LIMITS.resourceDescMax);
  const learningArea = clampText(input.learningArea, LIMITS.resourceLearningAreaMax);
  const category = clampText(input.category, LIMITS.resourceCategoryMax);
  const price = Math.max(1, Math.min(100000, Math.floor(Number(input.price || 20))));
  const newExternalUrl = clampText(input.newExternalUrl || '', LIMITS.fileExternalUrlMax);

  if (title.length < LIMITS.resourceTitleMin) {
    throw new Error('Enter a valid resource title (at least 2 characters).');
  }
  if (!isValidGradeValue(input.grade)) {
    throw new Error('Select a valid grade between Grade 1 and Grade 12.');
  }
  if (!isValidHttpsUrl(newExternalUrl)) {
    throw new Error('Protected resource link must start with https://.');
  }
  if (input.newBase64 && input.newBase64.length > LIMITS.fileBase64Max) {
    throw new Error('Uploaded file is too large for protected vault storage (keep under 500 KB).');
  }

  const replaceVault = Boolean(input.newBase64 || newExternalUrl);
  const nextFileName = replaceVault
    ? clampText(input.newFileName || `${title}.link`, LIMITS.resourceFileNameMax)
    : resource.fileName;

  const path = `resources/${resource.id}`;
  try {
    const batch = writeBatch(adminDb);
    batch.update(doc(adminDb, 'resources', resource.id), {
      title,
      description,
      grade: input.grade,
      learningArea,
      category,
      price,
      fileName: nextFileName,
      hasFile: replaceVault ? true : resource.hasFile,
      updatedAt: serverTimestamp(),
    });
    if (replaceVault) {
      batch.update(doc(adminDb, 'resourceFiles', resource.id), {
        fileName: nextFileName || 'material',
        contentType: clampText(input.newContentType || 'application/octet-stream', 120),
        dataBase64: input.newBase64 || '',
        externalUrl: newExternalUrl,
      });
    }
    await batch.commit();
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.UPDATE, path);
  }
}

export async function updateResourcePriceAdmin(
  resourceId: string,
  nextPrice: number
): Promise<void> {
  const path = `resources/${resourceId}`;
  const price = Math.max(1, Math.min(100000, Math.floor(Number(nextPrice || 1))));
  try {
    await updateDoc(doc(adminDb, 'resources', resourceId), {
      price,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.UPDATE, path);
  }
}

export async function toggleResourceStatusAdmin(
  resource: CurriculumResource,
  nextStatus: ResourceStatus
): Promise<void> {
  const path = `resources/${resource.id}`;
  try {
    await updateDoc(doc(adminDb, 'resources', resource.id), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.UPDATE, path);
  }
}

export async function deleteResourceAdmin(resourceId: string): Promise<void> {
  const path = `resources/${resourceId}`;
  try {
    const batch = writeBatch(adminDb);
    batch.delete(doc(adminDb, 'resources', resourceId));
    batch.delete(doc(adminDb, 'resourceFiles', resourceId));
    await batch.commit();
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.DELETE, path);
  }
}

export async function fetchAllPaymentsAdmin(): Promise<PaymentRecord[]> {
  const path = 'payments';
  try {
    const snap = await getDocs(query(collection(adminDb, path), limit(100)));
    return snap.docs
      .map((item) => ({
        id: item.id,
        ...(item.data() as Omit<PaymentRecord, 'id'>),
      }))
      .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.LIST, path);
  }
}

export async function fetchAllGrantsAdmin(): Promise<UnlockedAccessRecord[]> {
  const path = 'unlockedAccess';
  try {
    const snap = await getDocs(query(collection(adminDb, path), limit(100)));
    return snap.docs
      .map((item) => ({
        id: item.id,
        ...(item.data() as Omit<UnlockedAccessRecord, 'id'>),
      }))
      .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.LIST, path);
  }
}

export async function approvePaymentAdmin(
  adminUid: string,
  payment: PaymentRecord
): Promise<{ grantId: string; expiresAt: Timestamp }> {
  const grantId = generateSecretToken('gr');
  const expiresAt = Timestamp.fromMillis(Date.now() + ACCESS_DURATION_MS);

  let fileName = '';
  let contentType = '';
  let dataBase64 = '';
  let externalUrl = '';

  if (payment.kind === 'resource' && payment.resourceId) {
    const fileSnap = await getDoc(doc(adminDb, 'resourceFiles', payment.resourceId));
    if (fileSnap.exists()) {
      const f = fileSnap.data() as {
        fileName?: string;
        contentType?: string;
        dataBase64?: string;
        externalUrl?: string;
      };
      fileName = clampText(f.fileName || '', LIMITS.resourceFileNameMax);
      contentType = clampText(f.contentType || 'application/octet-stream', 120);
      dataBase64 = f.dataBase64 || '';
      externalUrl = f.externalUrl || '';
    }
  }

  const paymentRef = doc(adminDb, 'payments', payment.id);
  const statusRef = doc(adminDb, 'paymentStatuses', payment.statusToken);
  const grantRef = doc(adminDb, 'unlockedAccess', grantId);

  try {
    const batch = writeBatch(adminDb);
    batch.update(paymentRef, {
      status: 'approved',
      grantId,
      approvedAt: serverTimestamp(),
      expiresAt,
      updatedAt: serverTimestamp(),
    });
    batch.update(statusRef, {
      status: 'approved',
      grantId,
      expiresAt,
      updatedAt: serverTimestamp(),
    });
    batch.set(grantRef, {
      paymentId: payment.id,
      kind: payment.kind,
      resourceId: payment.kind === 'ai_access' ? '' : payment.resourceId,
      resourceTitle: payment.resourceTitle,
      customerLabel: clampText(payment.customerName || payment.phone, LIMITS.customerNameMax),
      reference: payment.reference,
      fileName,
      contentType,
      dataBase64,
      externalUrl,
      active: true,
      grantedBy: adminUid,
      expiresAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return { grantId, expiresAt };
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.WRITE, `payments/${payment.id}`);
  }
}

export async function issueManualGrantAdmin(
  adminUid: string,
  input: {
    kind: PaymentKind;
    resource: CurriculumResource | null;
    customerLabel: string;
    referenceNote: string;
  }
): Promise<{ grantId: string; expiresAt: Timestamp }> {
  const grantId = generateSecretToken('gr');
  const manualPaymentRef = generateSecretToken('manual');
  const expiresAt = Timestamp.fromMillis(Date.now() + ACCESS_DURATION_MS);

  let fileName = '';
  let contentType = '';
  let dataBase64 = '';
  let externalUrl = '';

  if (input.kind === 'resource' && input.resource) {
    const fileSnap = await getDoc(doc(adminDb, 'resourceFiles', input.resource.id));
    if (fileSnap.exists()) {
      const f = fileSnap.data() as {
        fileName?: string;
        contentType?: string;
        dataBase64?: string;
        externalUrl?: string;
      };
      fileName = clampText(f.fileName || '', LIMITS.resourceFileNameMax);
      contentType = clampText(f.contentType || 'application/octet-stream', 120);
      dataBase64 = f.dataBase64 || '';
      externalUrl = f.externalUrl || '';
    }
  }

  const path = `unlockedAccess/${grantId}`;
  try {
    await setDoc(doc(adminDb, 'unlockedAccess', grantId), {
      paymentId: manualPaymentRef,
      kind: input.kind,
      resourceId: input.kind === 'ai_access' ? '' : input.resource?.id || '',
      resourceTitle:
        input.kind === 'ai_access'
          ? 'AI Studio 24-hour pass'
          : input.resource?.title || 'Learning material',
      customerLabel: clampText(input.customerLabel || 'Direct issue', LIMITS.customerNameMax),
      reference: clampText(input.referenceNote || 'OWNER_GRANT', 40),
      fileName,
      contentType,
      dataBase64,
      externalUrl,
      active: true,
      grantedBy: adminUid,
      expiresAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { grantId, expiresAt };
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.CREATE, path);
  }
}

export async function extendGrantAdmin(grantId: string): Promise<Timestamp> {
  const path = `unlockedAccess/${grantId}`;
  const expiresAt = Timestamp.fromMillis(Date.now() + ACCESS_DURATION_MS);
  try {
    await updateDoc(doc(adminDb, 'unlockedAccess', grantId), {
      active: true,
      expiresAt,
      updatedAt: serverTimestamp(),
    });
    return expiresAt;
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.UPDATE, path);
  }
}

export async function rejectPaymentAdmin(payment: PaymentRecord): Promise<void> {
  const paymentRef = doc(adminDb, 'payments', payment.id);
  const statusRef = doc(adminDb, 'paymentStatuses', payment.statusToken);
  try {
    const batch = writeBatch(adminDb);
    batch.update(paymentRef, {
      status: 'rejected',
      grantId: '',
      updatedAt: serverTimestamp(),
    });
    batch.update(statusRef, {
      status: 'rejected',
      grantId: '',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.WRITE, `payments/${payment.id}`);
  }
}

export async function revokeGrantAdmin(grantId: string): Promise<void> {
  const path = `unlockedAccess/${grantId}`;
  try {
    await updateDoc(doc(adminDb, 'unlockedAccess', grantId), {
      active: false,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.UPDATE, path);
  }
}

export async function downloadVaultFileAdmin(resourceId: string): Promise<{
  fileName: string;
  contentType: string;
  dataBase64: string;
  externalUrl: string;
} | null> {
  const path = `resourceFiles/${resourceId}`;
  try {
    const snap = await getDoc(doc(adminDb, 'resourceFiles', resourceId));
    if (!snap.exists()) return null;
    const d = snap.data() as {
      fileName?: string;
      contentType?: string;
      dataBase64?: string;
      externalUrl?: string;
    };
    return {
      fileName: d.fileName || 'material',
      contentType: d.contentType || 'application/octet-stream',
      dataBase64: d.dataBase64 || '',
      externalUrl: d.externalUrl || '',
    };
  } catch (error) {
    handleAdminFirestoreError(error, AdminOperationType.GET, path);
  }
}

function escapeCsvCell(value: string | number): string {
  const raw = String(value ?? '');
  // Guard against spreadsheet formula injection
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function buildPaymentsCsv(payments: PaymentRecord[]): string {
  const header = [
    'Date',
    'Customer Name',
    'Phone',
    'M-Pesa Code',
    'Type',
    'Material / Item',
    'Amount (KSh)',
    'Status',
    'Approved At',
    'Expires At',
  ].join(',');

  const rows = payments.map((p) =>
    [
      p.createdAt ? new Date(p.createdAt.toMillis()).toISOString() : '',
      p.customerName || 'Guest',
      p.phone,
      p.reference,
      p.kind,
      p.resourceTitle,
      p.amount,
      p.status,
      p.approvedAt ? new Date(p.approvedAt.toMillis()).toISOString() : '',
      p.expiresAt ? new Date(p.expiresAt.toMillis()).toISOString() : '',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [header, ...rows].join('\n');
}
