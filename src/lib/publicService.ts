import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { PublicOperationType, handlePublicFirestoreError, publicDb } from './publicFirebase';
import { LIMITS, clampText, normalizeMpesaCode } from './validation';

export type ResourceStatus = 'published' | 'archived';
export type StudioToolType = 'Scheme of Work' | 'Lesson Plan' | 'Assignment' | 'Assessment';
export type DraftTerm = 'Term 1' | 'Term 2' | 'Term 3';
export type PaymentKind = 'ai_access' | 'resource';
export type PaymentStatus = 'pending' | 'approved' | 'rejected';
export type MpesaType = 'Send Money' | 'Buy Goods (Till)' | 'Paybill';

export interface PlatformSettings {
  mpesaType: MpesaType;
  phoneNumber: string;
  paybillAccount: string;
  payeeName: string;
  instructions: string;
  aiAccessPrice: number;
}

export interface CurriculumResource {
  id: string;
  title: string;
  description: string;
  grade: string;
  learningArea: string;
  category: string;
  price: number;
  fileName: string;
  hasFile: boolean;
  status: ResourceStatus;
  authorId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PaymentStatusView {
  statusToken: string;
  paymentId: string;
  kind: PaymentKind;
  resourceId: string;
  resourceTitle: string;
  amount: number;
  status: PaymentStatus;
  grantId: string;
  expiresAt?: Timestamp | null;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface UnlockedAccessRecord {
  id: string;
  paymentId: string;
  kind: PaymentKind;
  resourceId: string;
  resourceTitle: string;
  customerLabel: string;
  reference: string;
  fileName: string;
  contentType: string;
  dataBase64: string;
  externalUrl: string;
  active: boolean;
  grantedBy: string;
  expiresAt: Timestamp;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface LocalPurchaseToken {
  statusToken: string;
  resourceId: string;
  resourceTitle: string;
  kind: PaymentKind;
  amount: number;
  createdAtIso: string;
}

export interface PublicStkStatus {
  enabled: boolean;
  environment: 'sandbox' | 'production' | null;
  tillNumber: string;
}

export interface StkOrderStatusView {
  orderRef: string;
  kind: PaymentKind;
  resourceId: string;
  resourceTitle: string;
  amount: number;
  status: 'initiated' | 'pending' | 'paid' | 'failed' | 'cancelled' | 'amount_mismatch';
  mpesaReceipt: string;
  resultDesc: string;
  grantId: string;
  expiresAt: string | null;
  createdAt: string;
}

export interface StkPushInitResult {
  orderId: string;
  orderRef: string;
  statusToken: string;
  checkoutRequestId: string | null;
  amount: number;
  resourceTitle: string;
  status: 'pending';
  customerMessage: string;
}

export interface StkGrantView {
  active: boolean;
  id: string;
  kind: PaymentKind;
  resourceId: string;
  resourceTitle: string;
  mpesaReceipt: string;
  expiresAt: string;
  expiresAtMs: number;
}

export interface LocalStkOrderToken {
  statusToken: string;
  orderRef: string;
  resourceId: string;
  resourceTitle: string;
  kind: PaymentKind;
  amount: number;
  createdAtIso: string;
}

const LOCAL_PURCHASES_KEY = 'cbe_guest_purchases_v1';
const LOCAL_STK_ORDERS_KEY = 'cbe_guest_stk_orders_v1';
const PUBLIC_MPESA_API_URL = String(import.meta.env.VITE_MPESA_API_URL || '')
  .trim()
  .replace(/\/+$/, '');

export function getPublicMpesaApiUrl(): string {
  return PUBLIC_MPESA_API_URL;
}

export const DEFAULT_SETTINGS: PlatformSettings = {
  mpesaType: 'Send Money',
  phoneNumber: '',
  paybillAccount: '',
  payeeName: 'CBE RESOURCE',
  instructions:
    'Pay the exact amount shown via M-Pesa, then enter your phone number and the M-Pesa transaction code below.',
  aiAccessPrice: 50,
};

export interface SiteContent {
  utilityLeft: string;
  utilityRight: string;
  heroKicker: string;
  heroSubtitle: string;
  whatsappTitle: string;
  whatsappBody: string;
  whatsappDisplay: string;
  whatsappDigits: string;
  founderName: string;
  founderRole: string;
  founderInstitution: string;
  founderSpecialisation: string;
  founderBio: string;
  closingSubtitle: string;
  footerTagline: string;
}

export const DEFAULT_SITE_CONTENT: SiteContent = {
  utilityLeft: "KENYA'S DIGITAL CBE RESOURCE HUB · FREE BROWSING",
  utilityRight: 'NO ACCOUNT REQUIRED · M-PESA 24-HOUR UNLOCK',
  heroKicker: 'OPEN ACCESS BROWSING · NO LOGIN NEEDED',
  heroSubtitle:
    'Explore CBC/CBE teaching materials, assessments, and career guidance freely. Unlock any learning material via M-Pesa for 24 hours after verification — no account required.',
  whatsappTitle: 'Need Help or Payment Confirmation?',
  whatsappBody:
    'Get personal assistance with CBE resources, M-Pesa payment verification, career pathways, and learning materials.',
  whatsappDisplay: '0741 888 252',
  whatsappDigits: '254741888252',
  founderName: 'LUSWETI J MOSES',
  founderRole: 'Education Technology Innovator & Founder of CBE RESOURCE',
  founderInstitution: 'Gituamba Comprehensive School – Junior Secondary School',
  founderSpecialisation: 'Teacher of Physics and Mathematics',
  founderBio:
    'I am LUSWETI J MOSES, an Education Technology Innovator and the founder of CBE RESOURCE, a digital initiative inspired by the desire to connect education with technology.',
  closingSubtitle:
    'Every material displays its price upfront and unlocks for 24 hours after M-Pesa verification.',
  footerTagline:
    'Empowering teachers, learners and schools across Kenya. Free public browsing with M-Pesa 24-hour material unlocks.',
};

export const SAMPLE_RESOURCES: CurriculumResource[] = [
  {
    id: 'sample-a',
    title: 'Grade 7 Integrated Science – Term 1 Assessment',
    grade: 'Grade 7',
    learningArea: 'Integrated Science',
    category: 'Exams & Assessments',
    description:
      'Structured competency assessment covering scientific investigation, mixtures, and living things.',
    price: 20,
    fileName: '',
    hasFile: false,
    status: 'published',
    authorId: 'sample',
  },
  {
    id: 'sample-b',
    title: 'Grade 5 Mathematics – Fractions Practice',
    grade: 'Grade 5',
    learningArea: 'Mathematics',
    category: 'Assignments & Homework',
    description: 'Practice questions and learner activities aligned to the CBC curriculum design.',
    price: 20,
    fileName: '',
    hasFile: false,
    status: 'published',
    authorId: 'sample',
  },
  {
    id: 'sample-c',
    title: 'Grade 9 English – Scheme of Work',
    grade: 'Grade 9',
    learningArea: 'English',
    category: 'Schemes of Work',
    description: 'Complete term planning scheme structured around KICD competency outcomes.',
    price: 30,
    fileName: '',
    hasFile: false,
    status: 'published',
    authorId: 'sample',
  },
];

export function generateSecretToken(prefix: string): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

export function loadLocalPurchaseTokens(): LocalPurchaseToken[] {
  try {
    const raw = localStorage.getItem(LOCAL_PURCHASES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalPurchaseToken(entry: LocalPurchaseToken): LocalPurchaseToken[] {
  const current = loadLocalPurchaseTokens().filter((item) => item.statusToken !== entry.statusToken);
  const updated = [entry, ...current].slice(0, 30);
  try {
    localStorage.setItem(LOCAL_PURCHASES_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage quota errors
  }
  return updated;
}

export function loadLocalStkOrderTokens(): LocalStkOrderToken[] {
  try {
    const raw = localStorage.getItem(LOCAL_STK_ORDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalStkOrderToken(entry: LocalStkOrderToken): LocalStkOrderToken[] {
  const current = loadLocalStkOrderTokens().filter(
    (item) => item.statusToken !== entry.statusToken
  );
  const updated = [entry, ...current].slice(0, 30);
  try {
    localStorage.setItem(LOCAL_STK_ORDERS_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage quota errors
  }
  return updated;
}

export async function fetchPublicStkStatus(): Promise<PublicStkStatus> {
  if (!PUBLIC_MPESA_API_URL) {
    return { enabled: false, environment: null, tillNumber: '' };
  }
  try {
    const res = await fetch(`${PUBLIC_MPESA_API_URL}/api/mpesa/status`, {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) {
      return { enabled: false, environment: null, tillNumber: '' };
    }
    const data = (await res.json()) as Partial<PublicStkStatus>;
    return {
      enabled: Boolean(data.enabled),
      environment:
        data.environment === 'production' || data.environment === 'sandbox'
          ? data.environment
          : null,
      tillNumber: String(data.tillNumber || ''),
    };
  } catch {
    return { enabled: false, environment: null, tillNumber: '' };
  }
}

export async function initiatePublicStkPush(input: {
  kind: PaymentKind;
  resourceId: string;
  phone: string;
}): Promise<StkPushInitResult> {
  if (!PUBLIC_MPESA_API_URL) {
    throw new Error('Direct M-Pesa STK Push is not active yet. Please use manual M-Pesa code.');
  }
  const res = await fetch(`${PUBLIC_MPESA_API_URL}/api/mpesa/stk-push`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kind: input.kind,
      resourceId: input.kind === 'ai_access' ? '' : input.resourceId,
      phone: input.phone.trim(),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<StkPushInitResult> & {
    error?: string;
  };
  if (!res.ok || !data.statusToken) {
    throw new Error(data.error || `Could not initiate M-Pesa prompt (HTTP ${res.status}).`);
  }
  const result = data as StkPushInitResult;
  saveLocalStkOrderToken({
    statusToken: result.statusToken,
    orderRef: result.orderRef,
    resourceId: input.kind === 'ai_access' ? '' : input.resourceId,
    resourceTitle: result.resourceTitle,
    kind: input.kind,
    amount: result.amount,
    createdAtIso: new Date().toISOString(),
  });
  return result;
}

export async function fetchStkOrderStatus(
  statusToken: string
): Promise<StkOrderStatusView | null> {
  if (!PUBLIC_MPESA_API_URL) return null;
  const clean = statusToken.trim();
  if (clean.length < 16 || !/^[a-zA-Z0-9_\-]+$/.test(clean)) return null;
  try {
    const res = await fetch(
      `${PUBLIC_MPESA_API_URL}/api/mpesa/orders/${encodeURIComponent(clean)}`,
      { method: 'GET', cache: 'no-store' }
    );
    if (!res.ok) return null;
    return (await res.json()) as StkOrderStatusView;
  } catch {
    return null;
  }
}

export async function reconcileStkOrder(
  statusToken: string
): Promise<StkOrderStatusView | null> {
  if (!PUBLIC_MPESA_API_URL) return null;
  const clean = statusToken.trim();
  if (clean.length < 16 || !/^[a-zA-Z0-9_\-]+$/.test(clean)) return null;
  try {
    const res = await fetch(
      `${PUBLIC_MPESA_API_URL}/api/mpesa/orders/${encodeURIComponent(clean)}/reconcile`,
      { method: 'POST', cache: 'no-store' }
    );
    if (!res.ok) return null;
    return (await res.json()) as StkOrderStatusView;
  } catch {
    return null;
  }
}

export async function verifyStkGrant(grantId: string): Promise<StkGrantView | null> {
  if (!PUBLIC_MPESA_API_URL) return null;
  const clean = grantId.trim();
  if (clean.length < 16 || !/^[a-zA-Z0-9_\-]+$/.test(clean)) return null;
  try {
    const res = await fetch(
      `${PUBLIC_MPESA_API_URL}/api/mpesa/grants/${encodeURIComponent(clean)}`,
      { method: 'GET', cache: 'no-store' }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<StkGrantView>;
    if (!data.active || !data.id || !data.expiresAtMs || data.expiresAtMs <= Date.now()) {
      return null;
    }
    return data as StkGrantView;
  } catch {
    return null;
  }
}

export async function fetchPublicPlatformSettings(): Promise<PlatformSettings> {
  const path = 'settings/platform';
  try {
    const snap = await getDoc(doc(publicDb, 'settings', 'platform'));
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
    handlePublicFirestoreError(error, PublicOperationType.GET, path);
  }
}

export async function fetchPublicSiteContent(): Promise<SiteContent> {
  try {
    const snap = await getDoc(doc(publicDb, 'siteContent', 'public'));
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
  } catch {
    return DEFAULT_SITE_CONTENT;
  }
}

export async function fetchPublicCatalogue(): Promise<CurriculumResource[]> {
  const path = 'resources';
  try {
    const q = query(collection(publicDb, path), where('status', '==', 'published'), limit(100));
    const snap = await getDocs(q);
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
          status: 'published',
          authorId: d.authorId || '',
          createdAt: d.createdAt,
          updatedAt: d.updatedAt,
        } satisfies CurriculumResource;
      })
      .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
  } catch (error) {
    handlePublicFirestoreError(error, PublicOperationType.LIST, path);
  }
}

export async function submitGuestPayment(input: {
  kind: PaymentKind;
  resourceId: string;
  resourceTitle: string;
  amount: number;
  customerName: string;
  phone: string;
  reference: string;
}): Promise<{ paymentId: string; statusToken: string }> {
  const customerName = clampText(input.customerName, LIMITS.customerNameMax);
  const phone = clampText(input.phone, LIMITS.paymentPhoneMax);
  const reference = normalizeMpesaCode(input.reference);
  const amount = Math.max(1, Math.min(100000, Math.floor(Number(input.amount || 0))));

  if (phone.length < LIMITS.paymentPhoneMin) {
    throw new Error('Enter the M-Pesa phone number used for payment.');
  }
  if (reference.length < LIMITS.paymentRefMin) {
    throw new Error('Enter a valid M-Pesa transaction code (at least 6 letters/numbers).');
  }

  const paymentId = generateSecretToken('pay');
  const statusToken = generateSecretToken('trk');
  const paymentRef = doc(publicDb, 'payments', paymentId);
  const statusRef = doc(publicDb, 'paymentStatuses', statusToken);

  try {
    const batch = writeBatch(publicDb);
    batch.set(paymentRef, {
      statusToken,
      customerName,
      phone,
      reference,
      kind: input.kind,
      resourceId: input.kind === 'ai_access' ? '' : clampText(input.resourceId, 128),
      resourceTitle: clampText(input.resourceTitle, 160),
      amount,
      status: 'pending',
      grantId: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(statusRef, {
      paymentId,
      kind: input.kind,
      resourceId: input.kind === 'ai_access' ? '' : clampText(input.resourceId, 128),
      resourceTitle: clampText(input.resourceTitle, 160),
      amount,
      status: 'pending',
      grantId: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    saveLocalPurchaseToken({
      statusToken,
      resourceId: input.kind === 'ai_access' ? '' : input.resourceId,
      resourceTitle: input.resourceTitle,
      kind: input.kind,
      amount,
      createdAtIso: new Date().toISOString(),
    });

    return { paymentId, statusToken };
  } catch (error) {
    handlePublicFirestoreError(error, PublicOperationType.WRITE, `payments/${paymentId}`);
  }
}

export async function fetchPaymentStatusByToken(
  statusToken: string
): Promise<PaymentStatusView | null> {
  const clean = statusToken.trim();
  if (clean.length < 16 || !/^[a-zA-Z0-9_\-]+$/.test(clean)) return null;
  try {
    const snap = await getDoc(doc(publicDb, 'paymentStatuses', clean));
    if (!snap.exists()) return null;
    const data = snap.data() as Omit<PaymentStatusView, 'statusToken'>;
    return { statusToken: clean, ...data };
  } catch {
    return null;
  }
}

export async function fetchUnlockedAccessByGrant(
  grantId: string
): Promise<UnlockedAccessRecord | null> {
  const clean = grantId.trim();
  if (clean.length < 16 || !/^[a-zA-Z0-9_\-]+$/.test(clean)) return null;
  try {
    const snap = await getDoc(doc(publicDb, 'unlockedAccess', clean));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<UnlockedAccessRecord, 'id'>) };
  } catch {
    return null;
  }
}

export function formatRemainingTime(expiresAtMs: number, nowMs: number): string {
  const diff = expiresAtMs - nowMs;
  if (diff <= 0) return 'Expired';
  const totalMinutes = Math.floor(diff / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `${hours}h ${minutes}m left`;
  return `${Math.max(1, minutes)}m left`;
}

export function buildAiStudioOutput(input: {
  type: StudioToolType;
  grade: string;
  learningArea: string;
  topic: string;
  term: DraftTerm;
  duration: string;
  outcomes: string;
  notes: string;
}): string {
  const outcomes =
    input.outcomes.trim() ||
    `By the end of the learning experience, the learner should be able to explain key concepts in ${input.topic}, demonstrate practical competence, and apply the knowledge to real-life Kenyan contexts.`;
  const notes =
    input.notes.trim() ||
    'Encourage collaborative group inquiry, peer reflection, and use of locally available learning aids.';

  if (input.type === 'Scheme of Work') {
    return [
      `KENYAN CBC / CBE SCHEME OF WORK`,
      `Grade: ${input.grade}  |  Learning Area: ${input.learningArea}  |  Term: ${input.term}`,
      `Strand / Topic: ${input.topic}`,
      ``,
      `Specific Learning Outcomes:`,
      outcomes,
      ``,
      `Suggested Week Breakdown (Weeks 1–4 Focus):`,
      `- Week 1: Introduction to ${input.topic}, key inquiry questions, learner prior knowledge check.`,
      `- Week 2: Guided discovery, group activities, and practical demonstrations using local materials.`,
      `- Week 3: Application tasks, problem-solving scenarios, and Values / PCIs integration.`,
      `- Week 4: Formative reflection, portfolio evidence review, and remediation.`,
      ``,
      `Core Competencies: Communication & Collaboration, Critical Thinking & Problem Solving, Digital Literacy.`,
      `Assessment Methods: Observation checklist, oral questioning, learner portfolio, written exercise.`,
      `Teacher Notes: ${notes}`,
    ].join('\n');
  }

  if (input.type === 'Lesson Plan') {
    return [
      `KENYAN CBC / CBE LESSON PLAN`,
      `Grade: ${input.grade}  |  Learning Area: ${input.learningArea}  |  Term: ${input.term}  |  Duration: ${input.duration}`,
      `Strand / Topic: ${input.topic}`,
      ``,
      `Specific Learning Outcomes:`,
      outcomes,
      ``,
      `Key Inquiry Question: How does ${input.topic} connect to everyday life in our community?`,
      `Learning Resources: KICD Curriculum Design, learner's book, locally sourced manipulatives/charts.`,
      ``,
      `Lesson Development:`,
      `1. Introduction (5 mins): Review prior learning and introduce the key inquiry question.`,
      `2. Lesson Body (25 mins):`,
      `   - Step 1: Guided explanation and demonstration of ${input.topic}.`,
      `   - Step 2: Learners work in small groups to explore, discuss, and record observations.`,
      `   - Step 3: Group presentations and teacher feedback.`,
      `3. Conclusion & Extended Activity (10 mins): Summarize core takeaways and assign home reflection.`,
      ``,
      `Teacher Notes: ${notes}`,
    ].join('\n');
  }

  if (input.type === 'Assignment') {
    return [
      `CLASSROOM ASSIGNMENT — ${input.grade.toUpperCase()}`,
      `Learning Area: ${input.learningArea}  |  Term: ${input.term}  |  Topic: ${input.topic}`,
      ``,
      `Learning Focus: ${outcomes}`,
      ``,
      `Section A: Concept Check`,
      `1. Define two key ideas connected to ${input.topic} in your own words.`,
      `2. Give one practical example of ${input.topic} observed in your home or school environment.`,
      ``,
      `Section B: Applied Task`,
      `3. Work individually or with a partner to illustrate and explain a real-world solution related to ${input.topic}.`,
      `4. Write three brief reflection points showing what you discovered.`,
      ``,
      `Guidance: ${notes}`,
    ].join('\n');
  }

  return [
    `COMPETENCY ASSESSMENT — ${input.grade.toUpperCase()}`,
    `Learning Area: ${input.learningArea}  |  Term: ${input.term}  |  Duration: ${input.duration}`,
    `Strand / Topic: ${input.topic}`,
    ``,
    `Assessed Outcomes: ${outcomes}`,
    ``,
    `Part 1: Structured Questions (15 Marks)`,
    `1. State three core principles or steps involved in ${input.topic}. (3 marks)`,
    `2. Explain why ${input.topic} is important in everyday Kenyan life. (4 marks)`,
    `3. Analyze a classroom scenario involving ${input.topic} and propose a reasoned solution. (8 marks)`,
    ``,
    `Part 2: Performance Rubric`,
    `- Exceeding Expectations (EE): Demonstrates thorough mastery and independent application.`,
    `- Meeting Expectations (ME): Explains and applies concepts accurately.`,
    `- Approaching Expectations (AE): Shows partial understanding with guided support.`,
    `- Below Expectations (BE): Requires targeted remediation.`,
    ``,
    `Instructions: ${notes}`,
  ].join('\n');
}

export function triggerDownloadFromBase64(
  dataBase64: string,
  contentType: string,
  fileName: string
): void {
  const binary = atob(dataBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: contentType || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName || 'cbe-resource';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
