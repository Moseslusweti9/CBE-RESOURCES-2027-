import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  FileText,
  GraduationCap,
  KeyRound,
  Loader2,
  Lock,
  Menu,
  MessageCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import {
  type CurriculumResource,
  DEFAULT_SETTINGS,
  DEFAULT_SITE_CONTENT,
  type DraftTerm,
  type LocalPurchaseToken,
  type LocalStkOrderToken,
  type PaymentKind,
  type PaymentStatusView,
  type PlatformSettings,
  type PublicStkStatus,
  SAMPLE_RESOURCES,
  type SiteContent,
  type StkGrantView,
  type StkOrderStatusView,
  type StudioToolType,
  type UnlockedAccessRecord,
  buildAiStudioOutput,
  fetchPaymentStatusByToken,
  fetchPublicCatalogue,
  fetchPublicPlatformSettings,
  fetchPublicSiteContent,
  fetchPublicStkStatus,
  fetchStkOrderStatus,
  fetchUnlockedAccessByGrant,
  formatRemainingTime,
  initiatePublicStkPush,
  loadLocalPurchaseTokens,
  loadLocalStkOrderTokens,
  reconcileStkOrder,
  saveLocalPurchaseToken,
  saveLocalStkOrderToken,
  submitGuestPayment,
  triggerDownloadFromBase64,
  verifyStkGrant,
} from './lib/publicService';
import {
  CAREER_PATHWAYS,
  CATEGORIES,
  DURATIONS,
  GRADES,
  LEARNING_AREAS,
  STUDIO_TABS,
  TERMS,
  normalizeKenyanPhone,
  normalizeMpesaCode,
} from './lib/validation';

type Page = 'home' | 'resources' | 'career' | 'studio' | 'purchases';
type CheckoutMode = 'stk' | 'manual';
type ViewerPaymentStep = 'idle' | 'phone' | 'awaiting' | 'verified' | 'error';

interface CheckoutModalState {
  kind: PaymentKind;
  amount: number;
  resource: CurriculumResource | null;
}

interface ReceiptState {
  paymentId: string;
  statusToken: string;
  title: string;
  amount: number;
  reference: string;
}

interface ActiveStkSession {
  orderRef: string;
  statusToken: string;
  title: string;
  amount: number;
  phone: string;
  status: StkOrderStatusView['status'];
  message: string;
  mpesaReceipt: string;
  grantId: string;
  expiresAt: string | null;
}

interface TrackedOrder {
  token: LocalPurchaseToken;
  statusView: PaymentStatusView | null;
  grant: UnlockedAccessRecord | null;
}

interface TrackedStkOrder {
  token: LocalStkOrderToken;
  statusView: StkOrderStatusView | null;
  grant: StkGrantView | null;
}

type MaterialAccessState = 'locked' | 'pending' | 'unlocked' | 'expired';

function getOrderDerivedState(
  order: TrackedOrder,
  nowMs: number
): 'pending' | 'active' | 'expired' | 'rejected' {
  const s = order.statusView?.status;
  if (s === 'rejected') return 'rejected';
  if (s === 'approved') {
    const grant = order.grant;
    if (grant && grant.active && grant.expiresAt.toMillis() > nowMs) {
      return 'active';
    }
    return 'expired';
  }
  return 'pending';
}

function getStkDerivedState(
  order: TrackedStkOrder,
  nowMs: number
): 'pending' | 'active' | 'expired' | 'rejected' {
  const s = order.statusView?.status;
  if (s === 'failed' || s === 'cancelled' || s === 'amount_mismatch') return 'rejected';
  if (s === 'paid') {
    if (order.grant && order.grant.active && order.grant.expiresAtMs > nowMs) {
      return 'active';
    }
    return 'expired';
  }
  return 'pending';
}

function formatDateTime(ts?: { toMillis: () => number } | null): string {
  if (!ts) return '—';
  return new Date(ts.toMillis()).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function openExternalDocument(url: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export default function App() {
  const [page, setPage] = useState<Page>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copiedKey, setCopiedKey] = useState('');

  // Public catalogue & payment settings
  const [resources, setResources] = useState<CurriculumResource[]>(SAMPLE_RESOURCES);
  const [resourcesLoaded, setResourcesLoaded] = useState(false);
  const [settings, setSettings] = useState<PlatformSettings>(DEFAULT_SETTINGS);
  const [siteContent, setSiteContent] = useState<SiteContent>(DEFAULT_SITE_CONTENT);

  // Resource filters
  const [searchQuery, setSearchQuery] = useState('');
  const [gradeFilter, setGradeFilter] = useState('All grades');
  const [areaFilter, setAreaFilter] = useState('All learning areas');
  const [categoryFilter, setCategoryFilter] = useState('All resource types');

  // Guest purchase tracking (no account required)
  const [localTokens, setLocalTokens] = useState<LocalPurchaseToken[]>(() =>
    loadLocalPurchaseTokens()
  );
  const [localStkTokens, setLocalStkTokens] = useState<LocalStkOrderToken[]>(() =>
    loadLocalStkOrderTokens()
  );
  const [trackedOrders, setTrackedOrders] = useState<TrackedOrder[]>([]);
  const [trackedStkOrders, setTrackedStkOrders] = useState<TrackedStkOrder[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [restoreCode, setRestoreCode] = useState('');
  const [stkStatus, setStkStatus] = useState<PublicStkStatus>({
    enabled: false,
    environment: null,
    tillNumber: '',
  });

  // Document viewer & inline PAY NOW -> SEND STK PUSH state
  const [previewResource, setPreviewResource] = useState<CurriculumResource | null>(null);
  const [pendingDeepLinkResourceId, setPendingDeepLinkResourceId] = useState('');
  const [viewerStep, setViewerStep] = useState<ViewerPaymentStep>('idle');
  const [viewerPhone, setViewerPhone] = useState('');
  const [viewerPhoneError, setViewerPhoneError] = useState('');
  const [viewerStkError, setViewerStkError] = useState('');
  const [viewerStkSession, setViewerStkSession] = useState<ActiveStkSession | null>(null);

  // M-Pesa checkout modal (AI Studio pass & manual M-Pesa fallback)
  const [checkoutModal, setCheckoutModal] = useState<CheckoutModalState | null>(null);
  const [checkoutMode, setCheckoutMode] = useState<CheckoutMode>('manual');
  const [checkoutForm, setCheckoutForm] = useState({
    customerName: '',
    phone: '',
    reference: '',
  });
  const [checkoutReceipt, setCheckoutReceipt] = useState<ReceiptState | null>(null);
  const [stkPhone, setStkPhone] = useState('');
  const [stkSession, setStkSession] = useState<ActiveStkSession | null>(null);
  const [stkChecking, setStkChecking] = useState(false);

  // AI Studio state
  const [studioTab, setStudioTab] = useState<StudioToolType>('Lesson Plan');
  const [studioForm, setStudioForm] = useState({
    grade: 'Grade 7',
    learningArea: 'Integrated Science',
    topic: '',
    term: 'Term 1' as DraftTerm,
    duration: '40 minutes',
    outcomes: '',
    notes: '',
  });
  const [generatedText, setGeneratedText] = useState('');

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const copyText = useCallback(async (key: string, value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setNotice(`${label} copied.`);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? '' : current));
      }, 2200);
    } catch {
      setNotice(`Copy failed. Select and copy manually: ${value}`);
    }
  }, []);

  const loadPublicData = useCallback(async () => {
    try {
      const [dbResources, dbSettings, dbContent, liveStk] = await Promise.all([
        fetchPublicCatalogue(),
        fetchPublicPlatformSettings(),
        fetchPublicSiteContent(),
        fetchPublicStkStatus(),
      ]);
      setResources(dbResources.length ? dbResources : SAMPLE_RESOURCES);
      setSettings(dbSettings);
      setSiteContent(dbContent);
      setStkStatus(liveStk);
    } catch {
      // Keep sample catalogue fallback when offline
    } finally {
      setResourcesLoaded(true);
    }
  }, []);

  const refreshTrackedOrders = useCallback(
    async (tokensInput?: LocalPurchaseToken[], stkTokensInput?: LocalStkOrderToken[]) => {
      const tokens = tokensInput ?? localTokens;
      const sTokens = stkTokensInput ?? localStkTokens;
      if (!tokens.length && !sTokens.length) {
        setTrackedOrders([]);
        setTrackedStkOrders([]);
        return;
      }
      setOrdersLoading(true);
      try {
        const [manualResults, stkResults] = await Promise.all([
          Promise.all(
            tokens.map(async (token): Promise<TrackedOrder> => {
              const statusView = await fetchPaymentStatusByToken(token.statusToken);
              let grant: UnlockedAccessRecord | null = null;
              if (statusView?.status === 'approved' && statusView.grantId) {
                grant = await fetchUnlockedAccessByGrant(statusView.grantId);
              }
              return { token, statusView, grant };
            })
          ),
          Promise.all(
            sTokens.map(async (token): Promise<TrackedStkOrder> => {
              const statusView = await fetchStkOrderStatus(token.statusToken);
              let grant: StkGrantView | null = null;
              if (statusView?.status === 'paid' && statusView.grantId) {
                grant = await verifyStkGrant(statusView.grantId);
              }
              return { token, statusView, grant };
            })
          ),
        ]);
        setTrackedOrders(manualResults);
        setTrackedStkOrders(stkResults);
        setNowMs(Date.now());
      } finally {
        setOrdersLoading(false);
      }
    },
    [localTokens, localStkTokens]
  );

  useEffect(() => {
    void loadPublicData();
  }, [loadPublicData]);

  useEffect(() => {
    void refreshTrackedOrders(localTokens, localStkTokens);
  }, [localTokens, localStkTokens, refreshTrackedOrders]);

  // Bounded polling for active STK Push prompts inside checkout modal
  useEffect(() => {
    if (
      !checkoutModal ||
      !stkSession ||
      (stkSession.status !== 'pending' && stkSession.status !== 'initiated')
    ) {
      return;
    }
    let cancelled = false;
    let attempts = 0;
    const maxAttempts = 30;
    const timer = window.setInterval(() => {
      if (cancelled) return;
      attempts += 1;
      if (attempts > maxAttempts) {
        window.clearInterval(timer);
        return;
      }
      void fetchStkOrderStatus(stkSession.statusToken).then((next) => {
        if (cancelled || !next) return;
        setStkSession((prev) => {
          if (!prev || prev.statusToken !== stkSession.statusToken) return prev;
          return {
            ...prev,
            status: next.status,
            mpesaReceipt: next.mpesaReceipt || prev.mpesaReceipt,
            grantId: next.grantId || prev.grantId,
            expiresAt: next.expiresAt || prev.expiresAt,
            message:
              next.status === 'paid'
                ? 'Payment confirmed by Safaricom. Your 24-hour pass is active.'
                : next.status === 'cancelled'
                  ? 'Payment prompt was cancelled on your phone. No access was unlocked.'
                  : next.status === 'amount_mismatch'
                    ? 'Payment verification failed because the amount received did not match the price.'
                    : next.status === 'failed'
                      ? next.resultDesc || 'M-Pesa payment failed. Please try again.'
                      : prev.message,
          };
        });
        if (next.status !== 'pending' && next.status !== 'initiated') {
          window.clearInterval(timer);
          void refreshTrackedOrders();
        }
      });
    }, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [checkoutModal, stkSession?.statusToken, stkSession?.status, refreshTrackedOrders]);

  // Bounded polling for active STK Push prompts inside the Document Viewer
  useEffect(() => {
    if (
      !previewResource ||
      !viewerStkSession ||
      (viewerStkSession.status !== 'pending' && viewerStkSession.status !== 'initiated')
    ) {
      return;
    }
    let cancelled = false;
    let attempts = 0;
    const maxAttempts = 30;
    const token = viewerStkSession.statusToken;
    const timer = window.setInterval(() => {
      if (cancelled) return;
      attempts += 1;
      if (attempts > maxAttempts) {
        window.clearInterval(timer);
        return;
      }
      void fetchStkOrderStatus(token).then(async (next) => {
        if (cancelled || !next) return;
        if (next.status === 'paid' && next.grantId) {
          const verified = await verifyStkGrant(next.grantId);
          if (cancelled) return;
          window.clearInterval(timer);
          if (verified && verified.active && verified.expiresAtMs > Date.now()) {
            setViewerStkSession((prev) =>
              prev && prev.statusToken === token
                ? {
                    ...prev,
                    status: 'paid',
                    mpesaReceipt: next.mpesaReceipt || prev.mpesaReceipt,
                    grantId: verified.id,
                    expiresAt: verified.expiresAt,
                    message: 'Payment verified. This document is unlocked for 24 hours.',
                  }
                : prev
            );
            setViewerStep('verified');
            await refreshTrackedOrders();
          } else {
            setViewerStkSession((prev) =>
              prev && prev.statusToken === token
                ? {
                    ...prev,
                    status: 'failed',
                    message: 'Access pass could not be verified or has expired.',
                  }
                : prev
            );
            setViewerStep('error');
          }
          return;
        }
        if (next.status !== 'pending' && next.status !== 'initiated') {
          window.clearInterval(timer);
          setViewerStkSession((prev) =>
            prev && prev.statusToken === token
              ? {
                  ...prev,
                  status: next.status,
                  mpesaReceipt: next.mpesaReceipt || prev.mpesaReceipt,
                  message:
                    next.status === 'cancelled'
                      ? 'Payment prompt was cancelled on your phone. This document remains locked.'
                      : next.status === 'amount_mismatch'
                        ? next.resultDesc ||
                          'Payment verification failed (amount or phone mismatch). This document remains locked.'
                        : next.resultDesc ||
                          'M-Pesa payment was not completed. This document remains locked.',
                }
              : prev
          );
          setViewerStep('error');
          await refreshTrackedOrders();
        }
      });
    }, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [previewResource, viewerStkSession?.statusToken, viewerStkSession?.status, refreshTrackedOrders]);

  // Handle public URL parameters only (?page=resources|studio|purchases|career, ?resource=<id>, ?grant=<id>)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const pageParam = params.get('page');
    const resourceParam = params.get('resource');
    const grantParam = params.get('grant');

    if (pageParam === 'resources') {
      setPage('resources');
    } else if (pageParam === 'studio') {
      setPage('studio');
    } else if (pageParam === 'purchases') {
      setPage('purchases');
    } else if (pageParam === 'career') {
      setPage('career');
    }

    if (resourceParam) {
      setPage('resources');
      setPendingDeepLinkResourceId(resourceParam);
    }

    if (grantParam) {
      setPage('purchases');
      void fetchUnlockedAccessByGrant(grantParam).then((grant) => {
        if (!grant) {
          setNotice(
            'This unlock link is expired, revoked, or invalid. Purchase 24-hour access to continue.'
          );
          return;
        }
        if (grant.kind === 'resource') {
          if (grant.dataBase64) {
            triggerDownloadFromBase64(grant.dataBase64, grant.contentType, grant.fileName);
            setNotice(
              `Verified 24-hour access. Downloading "${grant.fileName || grant.resourceTitle}".`
            );
          } else if (grant.externalUrl) {
            openExternalDocument(grant.externalUrl);
            setNotice(`Verified 24-hour access for "${grant.resourceTitle}".`);
          } else {
            setNotice(`Access verified for "${grant.resourceTitle}".`);
          }
        } else {
          setNotice(`24-hour AI Studio pass verified until ${formatDateTime(grant.expiresAt)}.`);
        }
      });
    }
  }, []);

  useEffect(() => {
    if (!resourcesLoaded || !pendingDeepLinkResourceId) return;
    const match = resources.find((item) => item.id === pendingDeepLinkResourceId);
    if (match) {
      setPreviewResource(match);
    } else {
      setNotice('This learning material is unavailable or archived.');
    }
    setPendingDeepLinkResourceId('');
  }, [resourcesLoaded, pendingDeepLinkResourceId, resources]);

  const activeAiGrant = useMemo(() => {
    const manualGrant =
      trackedOrders.find(
        (o) =>
          o.statusView?.kind === 'ai_access' &&
          o.statusView.status === 'approved' &&
          o.grant &&
          o.grant.active &&
          o.grant.expiresAt.toMillis() > nowMs
      )?.grant ?? null;
    if (manualGrant) {
      return { expiresAtMs: manualGrant.expiresAt.toMillis(), label: formatDateTime(manualGrant.expiresAt) };
    }
    const stkGrant =
      trackedStkOrders.find(
        (o) =>
          o.statusView?.kind === 'ai_access' &&
          o.statusView.status === 'paid' &&
          o.grant &&
          o.grant.active &&
          o.grant.expiresAtMs > nowMs
      )?.grant ?? null;
    if (stkGrant) {
      return {
        expiresAtMs: stkGrant.expiresAtMs,
        label: new Date(stkGrant.expiresAtMs).toLocaleString(undefined, {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }),
      };
    }
    return null;
  }, [trackedOrders, trackedStkOrders, nowMs]);

  const resourceOrderMap = useMemo(() => {
    const map = new Map<
      string,
      {
        state: MaterialAccessState;
        grant: UnlockedAccessRecord | null;
        order: TrackedOrder | null;
        expiresAtMs?: number;
        stkReceipt?: string;
        stkStatusToken?: string;
        stkOrderRef?: string;
      }
    >();
    const priority: Record<MaterialAccessState, number> = {
      unlocked: 4,
      pending: 3,
      expired: 2,
      locked: 1,
    };
    for (const order of trackedOrders) {
      const resourceId = order.statusView?.resourceId || order.token.resourceId;
      const kind = order.statusView?.kind || order.token.kind;
      if (kind !== 'resource' || !resourceId) continue;
      const derived = getOrderDerivedState(order, nowMs);
      let state: MaterialAccessState = 'locked';
      if (derived === 'active') state = 'unlocked';
      else if (derived === 'pending') state = 'pending';
      else if (derived === 'expired') state = 'expired';
      const existing = map.get(resourceId);
      if (!existing || priority[state] > priority[existing.state]) {
        map.set(resourceId, {
          state,
          grant: order.grant,
          order,
          expiresAtMs: order.grant?.expiresAt.toMillis(),
        });
      }
    }
    for (const stk of trackedStkOrders) {
      const resourceId = stk.statusView?.resourceId || stk.token.resourceId;
      const kind = stk.statusView?.kind || stk.token.kind;
      if (kind !== 'resource' || !resourceId) continue;
      const derived = getStkDerivedState(stk, nowMs);
      let state: MaterialAccessState = 'locked';
      if (derived === 'active') state = 'unlocked';
      else if (derived === 'pending') state = 'pending';
      else if (derived === 'expired') state = 'expired';
      const existing = map.get(resourceId);
      if (!existing || priority[state] > priority[existing.state]) {
        map.set(resourceId, {
          state,
          grant: null,
          order: null,
          expiresAtMs: stk.grant?.expiresAtMs,
          stkReceipt: stk.statusView?.mpesaReceipt || '',
          stkStatusToken: stk.token.statusToken,
          stkOrderRef: stk.token.orderRef,
        });
      }
    }
    return map;
  }, [trackedOrders, trackedStkOrders, nowMs]);

  const activePassCount = useMemo(
    () =>
      trackedOrders.filter((o) => getOrderDerivedState(o, nowMs) === 'active').length +
      trackedStkOrders.filter((o) => getStkDerivedState(o, nowMs) === 'active').length,
    [trackedOrders, trackedStkOrders, nowMs]
  );

  const pendingOrderCount = useMemo(
    () =>
      trackedOrders.filter((o) => getOrderDerivedState(o, nowMs) === 'pending').length +
      trackedStkOrders.filter((o) => getStkDerivedState(o, nowMs) === 'pending').length,
    [trackedOrders, trackedStkOrders, nowMs]
  );

  const filteredResources = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return resources.filter((item) => {
      if (
        q &&
        ![item.title, item.learningArea, item.category, item.description]
          .join(' ')
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      if (categoryFilter === 'KJSEA Preparation') {
        if (item.grade !== 'Grade 9') return false;
      } else if (gradeFilter !== 'All grades' && item.grade !== gradeFilter) {
        return false;
      }
      if (areaFilter !== 'All learning areas' && item.learningArea !== areaFilter) {
        return false;
      }
      if (categoryFilter !== 'All resource types' && item.category !== categoryFilter) {
        return false;
      }
      return true;
    });
  }, [resources, searchQuery, gradeFilter, areaFilter, categoryFilter]);

  const navigate = (nextPage: Page) => {
    setPage(nextPage);
    setMobileMenuOpen(false);
    setNotice('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openCategoryFromHome = (category: string) => {
    setCategoryFilter(category);
    setSearchQuery('');
    setGradeFilter(category === 'KJSEA Preparation' ? 'Grade 9' : 'All grades');
    setAreaFilter('All learning areas');
    navigate('resources');
  };

  const openDocumentViewer = (item: CurriculumResource) => {
    setViewerStep('idle');
    setViewerPhone('');
    setViewerPhoneError('');
    setViewerStkError('');
    setViewerStkSession(null);
    setPreviewResource(item);
  };

  const closeDocumentViewer = () => {
    setPreviewResource(null);
    setViewerStep('idle');
    setViewerPhone('');
    setViewerPhoneError('');
    setViewerStkError('');
    setViewerStkSession(null);
  };

  const handleViewerSendStkPush = async (item: CurriculumResource) => {
    setViewerPhoneError('');
    setViewerStkError('');
    const normalized = normalizeKenyanPhone(viewerPhone);
    if (!normalized) {
      setViewerPhoneError(
        'Enter a valid Kenyan M-Pesa number (07XXXXXXXX, 01XXXXXXXX, or 2547XXXXXXXX).'
      );
      return;
    }
    if (!stkStatus.enabled) {
      setViewerStkError(
        'Direct M-Pesa STK Push is currently unavailable. Please try again shortly or use manual payment below.'
      );
      return;
    }
    setBusy(true);
    try {
      const result = await initiatePublicStkPush({
        kind: 'resource',
        resourceId: item.id,
        phone: normalized,
      });
      setLocalStkTokens(loadLocalStkOrderTokens());
      setViewerStkSession({
        orderRef: result.orderRef,
        statusToken: result.statusToken,
        title: result.resourceTitle,
        amount: result.amount,
        phone: normalized,
        status: 'pending',
        message: 'Check your phone and enter your M-Pesa PIN to complete payment.',
        mpesaReceipt: '',
        grantId: '',
        expiresAt: null,
      });
      setViewerStep('awaiting');
    } catch (err) {
      setViewerStkError(
        err instanceof Error ? err.message : 'Could not send M-Pesa prompt. Please try again.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleViewerCheckStatus = async (statusToken: string) => {
    setStkChecking(true);
    try {
      const updated = await reconcileStkOrder(statusToken);
      if (!updated) {
        setViewerStkError('Unable to check payment status right now. Please try again.');
        return;
      }
      if (updated.status === 'paid' && updated.grantId) {
        const verified = await verifyStkGrant(updated.grantId);
        if (verified && verified.active && verified.expiresAtMs > Date.now()) {
          setViewerStkSession((prev) =>
            prev
              ? {
                  ...prev,
                  status: 'paid',
                  mpesaReceipt: updated.mpesaReceipt || prev.mpesaReceipt,
                  grantId: verified.id,
                  expiresAt: verified.expiresAt,
                  message: 'Payment verified. This document is unlocked for 24 hours.',
                }
              : prev
          );
          setViewerStep('verified');
          await refreshTrackedOrders();
          return;
        }
        setViewerStep('error');
        setViewerStkError('Payment grant could not be verified or has expired.');
        await refreshTrackedOrders();
        return;
      }
      if (updated.status === 'pending' || updated.status === 'initiated') {
        setViewerStkError('');
        setViewerStkSession((prev) =>
          prev
            ? {
                ...prev,
                message: 'Check your phone and enter your M-Pesa PIN to complete payment.',
              }
            : prev
        );
      } else {
        setViewerStkSession((prev) =>
          prev
            ? {
                ...prev,
                status: updated.status,
                mpesaReceipt: updated.mpesaReceipt || prev.mpesaReceipt,
                message:
                  updated.status === 'cancelled'
                    ? 'Payment prompt was cancelled on your phone. This document remains locked.'
                    : updated.status === 'amount_mismatch'
                      ? updated.resultDesc ||
                        'Payment verification failed. This document remains locked.'
                      : updated.resultDesc ||
                        'Payment did not complete. This document remains locked.',
              }
            : prev
        );
        setViewerStep('error');
      }
      await refreshTrackedOrders();
    } finally {
      setStkChecking(false);
    }
  };

  const openCheckout = (
    kind: PaymentKind,
    amount: number,
    resource: CurriculumResource | null
  ) => {
    closeDocumentViewer();
    setCheckoutReceipt(null);
    setStkSession(null);
    setStkPhone('');
    setCheckoutMode(stkStatus.enabled ? 'stk' : 'manual');
    setCheckoutForm({ customerName: '', phone: '', reference: '' });
    setCheckoutModal({ kind, amount, resource });
  };

  const handleInitiateStkPush = async () => {
    if (!checkoutModal) return;
    const normalized = normalizeKenyanPhone(stkPhone);
    if (!normalized) {
      setNotice('Enter a valid Kenyan M-Pesa number (07XXXXXXXX, 01XXXXXXXX, or 2547XXXXXXXX).');
      return;
    }
    setBusy(true);
    try {
      const result = await initiatePublicStkPush({
        kind: checkoutModal.kind,
        resourceId: checkoutModal.resource?.id || '',
        phone: normalized,
      });
      setLocalStkTokens(loadLocalStkOrderTokens());
      setStkSession({
        orderRef: result.orderRef,
        statusToken: result.statusToken,
        title: result.resourceTitle,
        amount: result.amount,
        phone: normalized,
        status: 'pending',
        message: 'Check your phone and enter your M-Pesa PIN to complete payment.',
        mpesaReceipt: '',
        grantId: '',
        expiresAt: null,
      });
      setNotice('Check your phone and enter your M-Pesa PIN to complete payment.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to send M-Pesa prompt.');
    } finally {
      setBusy(false);
    }
  };

  const handleCheckStkStatus = async (statusToken: string) => {
    setStkChecking(true);
    try {
      const updated = await reconcileStkOrder(statusToken);
      if (!updated) {
        setNotice('Could not reach payment status service. Try again shortly.');
        return;
      }
      if (stkSession && stkSession.statusToken === statusToken) {
        setStkSession({
          ...stkSession,
          status: updated.status,
          mpesaReceipt: updated.mpesaReceipt || stkSession.mpesaReceipt,
          grantId: updated.grantId || stkSession.grantId,
          expiresAt: updated.expiresAt || stkSession.expiresAt,
          message:
            updated.status === 'paid'
              ? 'Payment confirmed by Safaricom. Your 24-hour pass is active.'
              : updated.status === 'cancelled'
                ? 'Payment prompt was cancelled on your phone. No access was unlocked.'
                : updated.status === 'amount_mismatch'
                  ? 'Amount verification failed. No access was unlocked.'
                  : updated.status === 'failed'
                    ? updated.resultDesc || 'Payment did not complete.'
                    : 'Still waiting for M-Pesa confirmation from Safaricom…',
        });
      }
      await refreshTrackedOrders();
    } finally {
      setStkChecking(false);
    }
  };

  const handleSubmitPayment = async () => {
    if (!checkoutModal) return;
    if (!checkoutForm.phone.trim()) {
      setNotice('Enter the M-Pesa phone number you used to pay.');
      return;
    }
    const cleanRef = normalizeMpesaCode(checkoutForm.reference);
    if (cleanRef.length < 6) {
      setNotice('Enter a valid M-Pesa transaction code (at least 6 letters/numbers).');
      return;
    }

    setBusy(true);
    try {
      const title =
        checkoutModal.kind === 'ai_access'
          ? 'AI Studio 24-hour pass'
          : checkoutModal.resource?.title || 'Learning material';
      const result = await submitGuestPayment({
        kind: checkoutModal.kind,
        resourceId: checkoutModal.resource?.id || '',
        resourceTitle: title,
        amount: checkoutModal.amount,
        customerName: checkoutForm.customerName,
        phone: checkoutForm.phone,
        reference: cleanRef,
      });
      setLocalTokens(loadLocalPurchaseTokens());
      setCheckoutReceipt({
        paymentId: result.paymentId,
        statusToken: result.statusToken,
        title,
        amount: checkoutModal.amount,
        reference: cleanRef,
      });
      setNotice('Payment submitted. Save your Unlock Code to track approval.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Payment submission could not be completed.');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenUnlockedGrant = async (grant: UnlockedAccessRecord | null, title: string) => {
    if (!grant) {
      setNotice('Access has expired or is no longer active. Pay again to unlock for 24 hours.');
      return;
    }
    setBusy(true);
    try {
      const verified = await fetchUnlockedAccessByGrant(grant.id);
      if (!verified) {
        setNotice(
          'Your 24-hour access period has ended or been revoked. Pay via M-Pesa to renew.'
        );
        await refreshTrackedOrders();
        return;
      }
      if (verified.kind === 'ai_access') {
        navigate('studio');
        return;
      }
      if (verified.dataBase64) {
        triggerDownloadFromBase64(
          verified.dataBase64,
          verified.contentType,
          verified.fileName || title
        );
        setNotice(`Downloading "${verified.fileName || title}".`);
      } else if (verified.externalUrl) {
        openExternalDocument(verified.externalUrl);
        setNotice(`Opening "${title}" in a new tab.`);
      } else {
        setNotice(`Access verified for "${title}", but no file is attached yet.`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleResourcePrimaryAction = async (item: CurriculumResource) => {
    const access = resourceOrderMap.get(item.id);
    if (access?.state === 'unlocked' && access.grant) {
      await handleOpenUnlockedGrant(access.grant, item.title);
      return;
    }
    openDocumentViewer(item);
  };

  const handleRestoreReceipt = async () => {
    const clean = restoreCode.trim();
    if (clean.length < 16) {
      setNotice('Enter the full Unlock / Tracking Code (starts with trk_ or stk_).');
      return;
    }
    setOrdersLoading(true);
    try {
      if (clean.startsWith('stk_')) {
        const stkOrder = await fetchStkOrderStatus(clean);
        if (!stkOrder) {
          setNotice('No STK Push order found for that tracking code.');
          return;
        }
        const nextStkTokens = saveLocalStkOrderToken({
          statusToken: clean,
          orderRef: stkOrder.orderRef,
          resourceId: stkOrder.resourceId,
          resourceTitle: stkOrder.resourceTitle,
          kind: stkOrder.kind,
          amount: stkOrder.amount,
          createdAtIso: stkOrder.createdAt || new Date().toISOString(),
        });
        setLocalStkTokens(nextStkTokens);
        setRestoreCode('');
        setNotice(`STK Push order found: "${stkOrder.resourceTitle}" (${stkOrder.status}).`);
        return;
      }

      const status = await fetchPaymentStatusByToken(clean);
      if (!status) {
        setNotice('No payment record found for that Unlock Code.');
        return;
      }
      const nextTokens = saveLocalPurchaseToken({
        statusToken: clean,
        resourceId: status.resourceId,
        resourceTitle: status.resourceTitle,
        kind: status.kind,
        amount: status.amount,
        createdAtIso: status.createdAt
          ? new Date(status.createdAt.toMillis()).toISOString()
          : new Date().toISOString(),
      });
      setLocalTokens(nextTokens);
      setRestoreCode('');
      setNotice(
        status.status === 'approved'
          ? `Order found: "${status.resourceTitle}" (approved).`
          : `Order found: "${status.resourceTitle}" (${status.status}).`
      );
    } finally {
      setOrdersLoading(false);
    }
  };

  const handleGenerateStudio = () => {
    if (!activeAiGrant) {
      openCheckout('ai_access', settings.aiAccessPrice, null);
      return;
    }
    if (!studioForm.topic.trim()) {
      setNotice('Enter a topic or strand first.');
      return;
    }
    const output = buildAiStudioOutput({
      type: studioTab,
      grade: studioForm.grade,
      learningArea: studioForm.learningArea,
      topic: studioForm.topic.trim(),
      term: studioForm.term,
      duration: studioForm.duration,
      outcomes: studioForm.outcomes,
      notes: studioForm.notes,
    });
    setGeneratedText(output);
    setNotice(`${studioTab} draft generated.`);
  };

  const handleDownloadGeneratedText = () => {
    if (!generatedText) return;
    const slug = (studioForm.topic || studioTab).toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const blob = new Blob([generatedText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${slug}-${studioForm.grade.toLowerCase().replace(/\s+/g, '')}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const navItems: [Page, string][] = [
    ['home', 'Home'],
    ['resources', 'Resources'],
    ['studio', 'AI Studio'],
    ['career', 'Career Guidance'],
  ];

  return (
    <div className="app-shell">
      <div className="utility-bar">
        <span>{siteContent.utilityLeft}</span>
        <span>{siteContent.utilityRight}</span>
      </div>

      <header className="header">
        <button className="brand" onClick={() => navigate('home')}>
          <span className="logo-icon">
            <BookOpen />
          </span>
          <span>
            <b>
              CBE <em>RESOURCE</em>
            </b>
            <small>TEACH. INSPIRE. TRANSFORM.</small>
          </span>
        </button>

        <nav>
          {navItems.map(([p, label]) => (
            <button
              key={p}
              className={page === p ? 'active' : ''}
              onClick={() => navigate(p)}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="header-right">
          <button className="account-button" onClick={() => navigate('purchases')}>
            My Purchases
            {(activePassCount > 0 || pendingOrderCount > 0) && (
              <span className={activePassCount > 0 ? 'nav-badge active' : 'nav-badge pending'}>
                {activePassCount > 0 ? activePassCount : pendingOrderCount}
              </span>
            )}
          </button>
          <button className="header-cta" onClick={() => navigate('resources')}>
            Explore Resources <ArrowRight size={15} />
          </button>
          <button
            className="mobile-menu"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X /> : <Menu />}
          </button>
        </div>
      </header>

      {mobileMenuOpen && (
        <div className="mobile-nav">
          {navItems.map(([p, label]) => (
            <button key={p} onClick={() => navigate(p)}>
              {label}
            </button>
          ))}
          <button onClick={() => navigate('purchases')}>
            My Purchases{' '}
            {activePassCount > 0
              ? `(${activePassCount} active)`
              : pendingOrderCount > 0
                ? `(${pendingOrderCount} pending)`
                : ''}
          </button>
        </div>
      )}

      {notice && (
        <div className="notice">
          <span>{notice}</span>
          <button onClick={() => setNotice('')} aria-label="Dismiss notice">
            <X size={15} />
          </button>
        </div>
      )}

      <main>
        {page !== 'home' && (
          <button className="text-link back-home-button" onClick={() => navigate('home')}>
            <ArrowLeft size={16} /> Back to Home
          </button>
        )}

        {page === 'home' && (
          <>
            <section className="hero">
              <div className="hero-copy">
                <span className="kicker">
                  <i /> {siteContent.heroKicker}
                </span>
                <h1>
                  Better teaching
                  <br />
                  begins with{' '}
                  <em>
                    the right
                    <br />
                    resources.
                  </em>
                </h1>
                <p>{siteContent.heroSubtitle}</p>
                <div className="hero-buttons">
                  <button className="gold-button" onClick={() => navigate('resources')}>
                    Explore Resources <ArrowRight size={16} />
                  </button>
                  <button className="secondary-button" onClick={() => navigate('studio')}>
                    <Sparkles size={16} /> AI Teacher Studio
                  </button>
                </div>
                <div className="hero-caption">
                  <span>01</span> Browse free · Pay only for the materials you unlock.
                </div>
              </div>

              <div className="hero-visual">
                <div className="halo" />
                <div className="orbit" />
                <div className="book-illustration">
                  <div className="book-side">LEARN</div>
                  <div className="book-cover">
                    <BookOpen size={34} />
                    <b>
                      CBE
                      <br />
                      RESOURCE
                    </b>
                    <small>GRADES 1–12</small>
                  </div>
                </div>
                <div className="float-card float-top">
                  <Sparkles />
                  <span>
                    <b>AI teaching studio</b>
                    <small>24-hour unlock pass</small>
                  </span>
                </div>
                <div className="float-card float-bottom">
                  <GraduationCap />
                  <span>
                    <b>Grade 1–12</b>
                    <small>No account needed</small>
                  </span>
                </div>
                <div className="visual-caption">BROWSE · PAY VIA M-PESA · UNLOCK</div>
              </div>
            </section>

            <section className="home-whatsapp-section" aria-labelledby="home-whatsapp-title">
              <div className="home-whatsapp-copy">
                <span className="eyebrow">WE ARE HERE TO HELP</span>
                <h2 id="home-whatsapp-title">{siteContent.whatsappTitle}</h2>
                <p>{siteContent.whatsappBody}</p>
              </div>
              <a
                className="home-whatsapp-button"
                href={`https://wa.me/${siteContent.whatsappDigits.replace(/[^0-9]/g, '') || '254741888252'}?text=Hello%2C%20I%20would%20like%20assistance%20with%20CBE%20RESOURCE%20or%20my%20M-Pesa%20payment.`}
                target="_blank"
                rel="noreferrer"
                aria-label={`Chat with CBE RESOURCE on WhatsApp at ${siteContent.whatsappDisplay}`}
              >
                <MessageCircle size={21} />
                <span>
                  <strong>CHAT WITH US ON WHATSAPP</strong>
                  <b>{siteContent.whatsappDisplay}</b>
                  <small>Tap to start a WhatsApp conversation</small>
                </span>
                <ArrowRight size={18} />
              </a>
            </section>

            <section className="home-categories">
              <div className="category-heading">
                <span className="eyebrow">FIND WHAT YOU NEED</span>
                <h2>
                  Explore the <em>resource categories.</em>
                </h2>
                <p>Choose a category to browse descriptions and prices for Grades 1–12.</p>
              </div>

              <div className="home-category-grid">
                {CATEGORIES.map((category) => (
                  <button
                    className="home-category"
                    key={category}
                    onClick={() => openCategoryFromHome(category)}
                  >
                    <span className="category-name">{category}</span>
                    <ArrowRight className="category-arrow" size={17} />
                  </button>
                ))}
              </div>

              <button
                className="category-browse-all"
                onClick={() => {
                  setCategoryFilter('All resource types');
                  navigate('resources');
                }}
              >
                Browse all resources <ArrowRight size={16} />
              </button>

              <div className="career-promo">
                <div>
                  <span className="eyebrow">PLAN THE NEXT CHAPTER</span>
                  <h2>Not sure which pathway to choose?</h2>
                  <p>
                    Explore STEM, Social Sciences, and Arts and Sports Science with practical career
                    guidance for learners, parents and teachers.
                  </p>
                </div>
                <button className="gold-button" onClick={() => navigate('career')}>
                  Explore Career Guidance <ArrowRight size={16} />
                </button>
              </div>
            </section>

            <section className="benefits">
              <div>
                <b>01</b>
                <span>
                  No registration
                  <br />
                  or login required
                </span>
              </div>
              <div>
                <b>02</b>
                <span>
                  Pay per material
                  <br />
                  via M-Pesa
                </span>
              </div>
              <div>
                <b>03</b>
                <span>
                  24-hour unlocked
                  <br />
                  access on approval
                </span>
              </div>
              <div>
                <b>04</b>
                <span>
                  Protected against
                  <br />
                  unauthorized links
                </span>
              </div>
            </section>

            <section className="library-preview">
              <div className="section-heading">
                <div>
                  <span className="eyebrow">START EXPLORING</span>
                  <h2>
                    Resources for every <em>classroom.</em>
                  </h2>
                </div>
                <button className="text-link" onClick={() => navigate('resources')}>
                  View full library <ArrowRight size={15} />
                </button>
              </div>
              <div className="resource-grid">
                {resources.slice(0, 3).map((item) => {
                  const access = resourceOrderMap.get(item.id);
                  return (
                    <ResourceCard
                      key={item.id}
                      item={item}
                      accessState={access?.state ?? 'locked'}
                      remainingLabel={
                        access?.grant
                          ? formatRemainingTime(access.grant.expiresAt.toMillis(), nowMs)
                          : ''
                      }
                      onPreview={() => setPreviewResource(item)}
                      onAction={() => void handleResourcePrimaryAction(item)}
                    />
                  );
                })}
              </div>
            </section>

            <section className="founder-section">
              <img
                className="founder-photo"
                src="/resources/founder-moses-lusweti.webp"
                alt="Portrait of LUSWETI J MOSES, Founder of CBE RESOURCE"
              />
              <div className="founder-copy">
                <span className="eyebrow">THE PERSON BEHIND THE PLATFORM</span>
                <h2>
                  Meet the <em>Founder.</em>
                </h2>
                <h3>{siteContent.founderName}</h3>
                <p className="founder-role">{siteContent.founderRole}</p>
                <div className="founder-credentials">
                  <p>
                    <strong>Current Institution</strong>
                    <br />
                    {siteContent.founderInstitution}
                  </p>
                  <p>
                    <strong>Teaching Specialisation</strong>
                    <br />
                    {siteContent.founderSpecialisation}
                  </p>
                </div>
                <p>{siteContent.founderBio}</p>
                <p>
                  My interest in education and digital innovation has motivated me to explore
                  practical ways of making teaching and learning more effective through technology.
                  I believe teachers are at the heart of educational transformation, and equipping
                  them with accessible, relevant and quality resources is an important step towards
                  improving learning outcomes.
                </p>
                <details className="founder-more">
                  <summary>
                    Read more <ArrowRight size={15} />
                  </summary>
                  <div className="founder-more-content">
                    <h4>My Background and Inspiration</h4>
                    <p>
                      This belief inspired me to establish CBE RESOURCE, a platform dedicated to
                      supporting teachers and schools across Kenya with accessible educational
                      resources and practical digital solutions.
                    </p>
                    <h4>My Vision</h4>
                    <p>
                      To become a leading digital education resource platform that makes quality
                      teaching and learning materials accessible to every teacher and school in
                      Kenya.
                    </p>
                    <h4>My Mission</h4>
                    <p>
                      To empower teachers through affordable, relevant and accessible CBE
                      resources, digital tools and innovative solutions that simplify lesson
                      preparation, strengthen classroom practice and support learner achievement.
                    </p>
                    <h4>Why I Established CBE RESOURCE</h4>
                    <p>
                      I established CBE RESOURCE because I believe teachers should spend less time
                      struggling to find teaching materials and more time focusing on learners. The
                      platform aims to bridge the gap between educational needs and digital
                      solutions by bringing essential teaching resources together in one accessible
                      place.
                    </p>
                    <h4>A Message to Teachers and Schools</h4>
                    <p>Dear Teachers and School Leaders,</p>
                    <p>
                      You are the driving force behind the future of education. Your dedication,
                      creativity and commitment shape the next generation.
                    </p>
                    <p>
                      CBE RESOURCE was established with you in mind. Our goal is to make your work
                      easier by providing accessible teaching materials and practical digital
                      solutions that support effective teaching and learning.
                    </p>
                    <p>
                      As we embrace Competency-Based Education, let us also embrace innovation,
                      collaboration and the power of technology. Together, we can make quality
                      education more accessible and create better learning opportunities for every
                      learner.
                    </p>
                    <p>Thank you for being part of the CBE RESOURCE journey.</p>
                    <p className="founder-signoff">
                      <strong>LUSWETI J MOSES</strong>
                      <br />
                      Founder, CBE RESOURCE
                    </p>
                  </div>
                </details>
              </div>
            </section>

            <section className="closing">
              <span className="closing-icon">
                <GraduationCap />
              </span>
              <span className="eyebrow">NO SIGN-UP NEEDED</span>
              <h2>
                Browse freely. Unlock
                <br />
                only what you <em>need.</em>
              </h2>
              <p>{siteContent.closingSubtitle}</p>
              <button className="gold-button" onClick={() => navigate('resources')}>
                Explore Resources <ArrowRight size={16} />
              </button>
            </section>
          </>
        )}

        {page === 'career' && (
          <section className="page career-page">
            <span className="eyebrow">CAREER GUIDANCE · GRADE 9 AND BEYOND</span>
            <h1>Explore Career Guidance</h1>
            <div className="career-pathways">
              {CAREER_PATHWAYS.map((pathway, idx) => (
                <article className="panel career-pathway" key={pathway.title}>
                  <span className="pathway-index">{String(idx + 1).padStart(2, '0')}</span>
                  <h2>{pathway.title}</h2>
                  <p className="career-pathway-description">{pathway.description}</p>
                  {pathway.groups.map((group) => (
                    <section className="career-group" key={group.title}>
                      <h3>{group.title}</h3>
                      <p className="career-count">{group.count} recommended subjects</p>
                      <ul className="career-subjects">
                        {group.subjects.map((subject) => (
                          <li key={subject}>{subject}</li>
                        ))}
                      </ul>
                      <details className="career-combinations">
                        <summary>
                          See the {group.title} combinations <ArrowRight size={14} />
                        </summary>
                        <p>
                          Use the current approved senior school subject-combination guidance when
                          selecting combinations with your school.
                        </p>
                      </details>
                      <h4>Careers this pathway leads to</h4>
                      <ul className="career-list">
                        {group.careers.map((career) => (
                          <li key={career}>{career}</li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </article>
              ))}
            </div>
            <div className="career-contact">
              <p>FOR MORE GUIDANCE INBOX</p>
              <a
                href="https://wa.me/254741888252?text=Hello%2C%20I%20would%20like%20more%20career%20guidance."
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Get more career guidance on WhatsApp at 0741888252"
              >
                0741888252
              </a>
            </div>
          </section>
        )}

        {page === 'resources' && (
          <section className="page">
            <span className="eyebrow">THE RESOURCE LIBRARY · FREE BROWSING</span>
            <h1>
              Teach with <em>confidence.</em>
            </h1>
            <p className="page-intro">
              Explore Grades 1–12 materials freely. Every learning material is locked until M-Pesa
              payment is verified and unlocks for 24 hours automatically.
            </p>

            <div className="filters">
              <label className="search">
                <Search size={17} />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search resources, subjects or topics"
                />
              </label>

              <select
                value={categoryFilter === 'KJSEA Preparation' ? 'Grade 9' : gradeFilter}
                onChange={(e) => setGradeFilter(e.target.value)}
                disabled={categoryFilter === 'KJSEA Preparation'}
              >
                {categoryFilter === 'KJSEA Preparation' ? (
                  <option>Grade 9</option>
                ) : (
                  <>
                    <option>All grades</option>
                    {GRADES.map((g) => (
                      <option key={g}>{g}</option>
                    ))}
                  </>
                )}
              </select>

              <select value={areaFilter} onChange={(e) => setAreaFilter(e.target.value)}>
                <option>All learning areas</option>
                {LEARNING_AREAS.map((area) => (
                  <option key={area}>{area}</option>
                ))}
              </select>

              <select
                value={categoryFilter}
                onChange={(e) => {
                  const next = e.target.value;
                  setCategoryFilter(next);
                  if (next === 'KJSEA Preparation') {
                    setGradeFilter('Grade 9');
                  } else if (categoryFilter === 'KJSEA Preparation') {
                    setGradeFilter('All grades');
                  }
                }}
              >
                <option>All resource types</option>
                {CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>

            <div className="result-count-bar">
              <span>{filteredResources.length} materials available to browse</span>
              <button className="text-link" onClick={() => navigate('purchases')}>
                <KeyRound size={14} /> Already paid? Check or restore access
              </button>
            </div>

            <div className="resource-grid">
              {filteredResources.map((item) => {
                const access = resourceOrderMap.get(item.id);
                return (
                  <ResourceCard
                    key={item.id}
                    item={item}
                    accessState={access?.state ?? 'locked'}
                    remainingLabel={
                      access?.grant
                        ? formatRemainingTime(access.grant.expiresAt.toMillis(), nowMs)
                        : ''
                    }
                    onPreview={() => setPreviewResource(item)}
                    onAction={() => void handleResourcePrimaryAction(item)}
                  />
                );
              })}
            </div>

            {!filteredResources.length && (
              <div className="empty">
                <BookOpen />
                <h3>No materials found</h3>
                <p>Try adjusting your search or filter selections.</p>
              </div>
            )}
          </section>
        )}

        {page === 'studio' && (
          <section className="page">
            {activeAiGrant ? (
              <>
                <div className="payment-info">
                  <ShieldCheck />
                  <div>
                    <b>24-hour AI Studio pass active</b>
                    <p>
                      {formatRemainingTime(activeAiGrant.expiresAtMs, nowMs)} · Expires{' '}
                      {activeAiGrant.label}.
                    </p>
                  </div>
                </div>

                <span className="eyebrow studio-eyebrow">YOUR AI TEACHING ASSISTANT</span>
                <h1>
                  Plan less. <em>Teach more.</em>
                </h1>
                <p className="page-intro">
                  Generate CBC/CBE teaching drafts with no account needed. Review and adapt every
                  output to your classroom.
                </p>

                <div className="studio-grid">
                  <div className="panel">
                    <div className="generator-tabs">
                      {STUDIO_TABS.map((tab) => (
                        <button
                          key={tab}
                          className={studioTab === tab ? 'selected' : ''}
                          onClick={() => {
                            setStudioTab(tab);
                            setGeneratedText('');
                          }}
                        >
                          {tab}
                        </button>
                      ))}
                    </div>

                    <div className="fields">
                      <label>
                        Grade
                        <select
                          value={studioForm.grade}
                          onChange={(e) => setStudioForm({ ...studioForm, grade: e.target.value })}
                        >
                          {GRADES.map((g) => (
                            <option key={g}>{g}</option>
                          ))}
                        </select>
                      </label>

                      <label>
                        Learning area
                        <select
                          value={studioForm.learningArea}
                          onChange={(e) =>
                            setStudioForm({ ...studioForm, learningArea: e.target.value })
                          }
                        >
                          {LEARNING_AREAS.map((area) => (
                            <option key={area}>{area}</option>
                          ))}
                        </select>
                      </label>

                      <label className="wide">
                        Topic or strand
                        <input
                          value={studioForm.topic}
                          onChange={(e) => setStudioForm({ ...studioForm, topic: e.target.value })}
                          placeholder="e.g. Living things and their environment"
                        />
                      </label>

                      <label>
                        Term
                        <select
                          value={studioForm.term}
                          onChange={(e) =>
                            setStudioForm({ ...studioForm, term: e.target.value as DraftTerm })
                          }
                        >
                          {TERMS.map((t) => (
                            <option key={t}>{t}</option>
                          ))}
                        </select>
                      </label>

                      <label>
                        Duration
                        <select
                          value={studioForm.duration}
                          onChange={(e) =>
                            setStudioForm({ ...studioForm, duration: e.target.value })
                          }
                        >
                          {DURATIONS.map((d) => (
                            <option key={d}>{d}</option>
                          ))}
                        </select>
                      </label>

                      <label className="wide">
                        Learning outcomes (optional)
                        <textarea
                          value={studioForm.outcomes}
                          onChange={(e) =>
                            setStudioForm({ ...studioForm, outcomes: e.target.value })
                          }
                        />
                      </label>

                      <label className="wide">
                        Additional instructions (optional)
                        <textarea
                          value={studioForm.notes}
                          onChange={(e) => setStudioForm({ ...studioForm, notes: e.target.value })}
                        />
                      </label>
                    </div>

                    <button className="gold-button full" onClick={handleGenerateStudio}>
                      <Sparkles size={16} /> Generate {studioTab}
                    </button>

                    <small className="fine-print">
                      <ShieldCheck size={14} /> Review content against current KICD curriculum
                      designs before teaching.
                    </small>
                  </div>

                  <div className="panel output">
                    <span className="eyebrow">YOUR WORKSPACE</span>
                    <h3>Generated material</h3>
                    {generatedText ? (
                      <>
                        <pre>{generatedText}</pre>
                        <div className="action-row">
                          <button
                            className="outline-button"
                            onClick={() =>
                              void copyText('studio-out', generatedText, 'Generated content')
                            }
                          >
                            {copiedKey === 'studio-out' ? <Check size={14} /> : <Copy size={14} />}{' '}
                            Copy
                          </button>
                          <button className="gold-button" onClick={handleDownloadGeneratedText}>
                            <Download size={14} /> Download .txt
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="output-empty">
                        <Sparkles size={32} />
                        <h3>Your next great lesson starts here.</h3>
                        <p>
                          Choose a tool, enter your topic, and prepare a structured CBC/CBE draft.
                        </p>
                        <span>✓ Curriculum-aware structure</span>
                        <span>✓ Practical classroom activities</span>
                        <span>✓ Copy or download as .txt</span>
                      </div>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div className="panel ai-paywall">
                <Lock size={30} />
                <h1>AI Studio 24-hour pass</h1>
                <p>
                  No account required. Pay once via M-Pesa to unlock Schemes of Work, Lesson Plans,
                  Assignments, and Assessments for 24 hours after payment verification.
                </p>
                <strong className="amount">
                  {settings.aiAccessPrice > 0
                    ? `KSh ${settings.aiAccessPrice}`
                    : 'Currently unavailable'}
                </strong>
                <div className="paywall-actions">
                  <button
                    className="gold-button"
                    disabled={settings.aiAccessPrice < 1}
                    onClick={() => openCheckout('ai_access', settings.aiAccessPrice, null)}
                  >
                    Pay via M-Pesa to Unlock
                  </button>
                  <button className="outline-button" onClick={() => navigate('purchases')}>
                    Already paid? Enter Unlock Code
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {page === 'purchases' && (
          <section className="page">
            <span className="eyebrow">NO ACCOUNT NEEDED · SERVER-VERIFIED ACCESS</span>
            <h1>
              My <em>Purchases.</em>
            </h1>
            <p className="page-intro">
              Track M-Pesa verifications, download unlocked materials, and monitor your 24-hour
              expiry countdowns. Access expires automatically after 24 hours.
            </p>

            <div className="stats">
              <StatCard
                title="Active 24h passes"
                value={String(activePassCount)}
                icon={<Unlock size={18} />}
              />
              <StatCard
                title="Awaiting verification"
                value={String(pendingOrderCount)}
                icon={<Clock size={18} />}
              />
              <StatCard
                title="Tracked orders"
                value={String(trackedOrders.length + trackedStkOrders.length)}
                icon={<CreditCard size={18} />}
              />
            </div>

            <div className="panel restore-panel">
              <div>
                <h3>Check Receipt or Restore Access</h3>
                <p className="muted">
                  Paid on another phone or browser? Enter the Unlock Code shown after submitting
                  your M-Pesa payment (<code>trk_...</code> or <code>stk_...</code>).
                </p>
              </div>
              <div className="restore-bar">
                <input
                  value={restoreCode}
                  onChange={(e) => setRestoreCode(e.target.value)}
                  placeholder="Paste Unlock Code (trk_... or stk_...)"
                />
                <button
                  className="gold-button"
                  disabled={ordersLoading}
                  onClick={() => void handleRestoreReceipt()}
                >
                  {ordersLoading ? <Loader2 size={14} className="spin" /> : <KeyRound size={14} />}{' '}
                  Check Status
                </button>
              </div>
            </div>

            <div className="panel purchases-panel">
              <div className="panel-header-row">
                <h3>Your unlocked &amp; pending orders</h3>
                <button
                  className="outline-button icon-btn"
                  disabled={ordersLoading || (!localTokens.length && !localStkTokens.length)}
                  onClick={() => void refreshTrackedOrders()}
                >
                  <RefreshCw size={14} className={ordersLoading ? 'spin' : ''} /> Refresh status
                </button>
              </div>

              {!trackedOrders.length && !trackedStkOrders.length ? (
                <div className="empty compact-empty">
                  <Lock />
                  <h3>No purchases tracked yet</h3>
                  <p>
                    Browse the library, pay via M-Pesa, and your order status will appear here
                    immediately.
                  </p>
                  <button className="gold-button" onClick={() => navigate('resources')}>
                    Browse Resources
                  </button>
                </div>
              ) : (
                <div className="order-list">
                  {trackedStkOrders.map((order) => {
                    const derived = getStkDerivedState(order, nowMs);
                    const title = order.statusView?.resourceTitle || order.token.resourceTitle;
                    const amount = order.statusView?.amount ?? order.token.amount;
                    const kind = order.statusView?.kind || order.token.kind;
                    const receipt = order.statusView?.mpesaReceipt || '';
                    const expMs = order.grant?.expiresAtMs ||
                      (order.statusView?.expiresAt ? Date.parse(order.statusView.expiresAt) : 0);
                    const remaining =
                      derived === 'active' && expMs > nowMs
                        ? formatRemainingTime(expMs, nowMs)
                        : '';
                    const targetResource = resources.find(
                      (r) => r.id === (order.statusView?.resourceId || order.token.resourceId)
                    );
                    return (
                      <div className="order-card" key={order.token.statusToken}>
                        <div className="order-main">
                          <div className="order-title-row">
                            <b>{title}</b>
                            <span className={`status-badge status-${derived}`}>
                              {derived === 'active' && `Paid · ${remaining || 'Active'}`}
                              {derived === 'pending' && 'Awaiting M-Pesa PIN'}
                              {derived === 'expired' && 'Expired (24h ended)'}
                              {derived === 'rejected' &&
                                (order.statusView?.status === 'cancelled'
                                  ? 'Cancelled'
                                  : order.statusView?.status === 'amount_mismatch'
                                    ? 'Amount mismatch'
                                    : 'Failed')}
                            </span>
                          </div>
                          <small className="order-meta">
                            STK Push · {order.token.orderRef} · KSh {amount}
                            {receipt ? ` · Receipt: ${receipt}` : ''}
                          </small>
                          <div className="receipt-inline">
                            <span>Code: {order.token.statusToken.slice(0, 14)}…</span>
                            <button
                              className="mini-copy"
                              onClick={() =>
                                void copyText(
                                  order.token.statusToken,
                                  order.token.statusToken,
                                  'Tracking Code'
                                )
                              }
                            >
                              {copiedKey === order.token.statusToken ? (
                                <Check size={12} />
                              ) : (
                                <Copy size={12} />
                              )}{' '}
                              Copy
                            </button>
                          </div>
                        </div>
                        <div className="order-actions">
                          {derived === 'pending' && (
                            <button
                              className="outline-button icon-btn"
                              disabled={stkChecking}
                              onClick={() => void handleCheckStkStatus(order.token.statusToken)}
                            >
                              <RefreshCw size={13} className={stkChecking ? 'spin' : ''} /> Check
                              Status
                            </button>
                          )}
                          {derived === 'active' && kind === 'ai_access' && (
                            <button className="gold-button" onClick={() => navigate('studio')}>
                              <Sparkles size={14} /> Open AI Studio
                            </button>
                          )}
                          {derived === 'active' && kind === 'resource' && (
                            <a
                              className="outline-button icon-btn"
                              href={`https://wa.me/${siteContent.whatsappDigits.replace(/[^0-9]/g, '') || '254741888252'}?text=${encodeURIComponent(
                                `Hello, my M-Pesa STK Push payment for "${title}" is confirmed (Receipt: ${receipt || order.token.orderRef}). Please share the material link if download is not attached.`
                              )}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <MessageCircle size={13} /> Support / Receipt
                            </a>
                          )}
                          {(derived === 'expired' || derived === 'rejected') && (
                            <button
                              className="outline-button"
                              onClick={() =>
                                kind === 'ai_access'
                                  ? openCheckout('ai_access', settings.aiAccessPrice, null)
                                  : targetResource
                                    ? openCheckout('resource', targetResource.price, targetResource)
                                    : navigate('resources')
                              }
                            >
                              Pay Again (24h)
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {trackedOrders.map((order) => {
                    const derived = getOrderDerivedState(order, nowMs);
                    const title = order.statusView?.resourceTitle || order.token.resourceTitle;
                    const amount = order.statusView?.amount ?? order.token.amount;
                    const kind = order.statusView?.kind || order.token.kind;
                    const targetResource = resources.find(
                      (r) => r.id === (order.statusView?.resourceId || order.token.resourceId)
                    );
                    const expiresAt = order.grant?.expiresAt || order.statusView?.expiresAt;
                    const remaining =
                      derived === 'active' && expiresAt
                        ? formatRemainingTime(expiresAt.toMillis(), nowMs)
                        : '';

                    return (
                      <div className="order-card" key={order.token.statusToken}>
                        <div className="order-main">
                          <div className="order-title-row">
                            <b>{title}</b>
                            <span className={`status-badge status-${derived}`}>
                              {derived === 'active' && `Unlocked · ${remaining}`}
                              {derived === 'pending' && 'Pending verification'}
                              {derived === 'expired' && 'Expired (24h ended)'}
                              {derived === 'rejected' && 'Rejected'}
                            </span>
                          </div>
                          <small className="order-meta">
                            {kind === 'ai_access' ? 'AI Studio 24h pass' : 'Learning material'} · KSh{' '}
                            {amount}
                            {expiresAt ? ` · Expires ${formatDateTime(expiresAt)}` : ''}
                          </small>
                          <div className="receipt-inline">
                            <span>Code: {order.token.statusToken.slice(0, 14)}…</span>
                            <button
                              className="mini-copy"
                              onClick={() =>
                                void copyText(
                                  order.token.statusToken,
                                  order.token.statusToken,
                                  'Unlock Code'
                                )
                              }
                            >
                              {copiedKey === order.token.statusToken ? (
                                <Check size={12} />
                              ) : (
                                <Copy size={12} />
                              )}{' '}
                              Copy
                            </button>
                          </div>
                        </div>

                        <div className="order-actions">
                          {derived === 'active' && kind === 'resource' && (
                            <button
                              className="gold-button"
                              disabled={busy}
                              onClick={() => void handleOpenUnlockedGrant(order.grant, title)}
                            >
                              {order.grant?.externalUrl && !order.grant?.dataBase64 ? (
                                <>
                                  <ExternalLink size={14} /> Open Material
                                </>
                              ) : (
                                <>
                                  <Download size={14} /> Download
                                </>
                              )}
                            </button>
                          )}
                          {derived === 'active' && kind === 'ai_access' && (
                            <button className="gold-button" onClick={() => navigate('studio')}>
                              <Sparkles size={14} /> Open AI Studio
                            </button>
                          )}
                          {(derived === 'expired' || derived === 'rejected') && (
                            <button
                              className="outline-button"
                              onClick={() =>
                                kind === 'ai_access'
                                  ? openCheckout('ai_access', settings.aiAccessPrice, null)
                                  : targetResource
                                    ? openCheckout('resource', targetResource.price, targetResource)
                                    : navigate('resources')
                              }
                            >
                              Pay Again (24h)
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}
      </main>

      <footer>
        <div className="footer-brand">
          <span className="logo-icon">
            <BookOpen />
          </span>
          <b>CBE RESOURCE</b>
        </div>
        <p>{siteContent.footerTagline}</p>
        <div className="footer-bottom">
          <span>© {new Date().getFullYear()} CBE RESOURCE</span>
          <div className="footer-links">
            <button onClick={() => navigate('resources')}>Resources</button>
            <button onClick={() => navigate('purchases')}>My Purchases</button>
            <button onClick={() => navigate('career')}>Career Guidance</button>
          </div>
        </div>
      </footer>

      {previewResource && (
        <div className="modal-shade" onClick={closeDocumentViewer}>
          <div className="modal doc-viewer-modal" onClick={(e) => e.stopPropagation()}>
            <button
              className="close"
              onClick={closeDocumentViewer}
              aria-label="Close document viewer"
            >
              <X />
            </button>
            {(() => {
              const access = resourceOrderMap.get(previewResource.id);
              const state = access?.state ?? 'locked';
              const isSample = previewResource.id.startsWith('sample-');
              const remainingLabel =
                state === 'unlocked' && access?.expiresAtMs
                  ? formatRemainingTime(access.expiresAtMs, nowMs)
                  : '';
              const normalizedPreview = viewerPhone.trim()
                ? normalizeKenyanPhone(viewerPhone)
                : null;
              const actualPrice = Math.max(1, Number(previewResource.price || 20));
              const activePendingToken =
                viewerStkSession?.statusToken || access?.stkStatusToken || '';

              return (
                <>
                  <div className="doc-viewer-header">
                    <span className="eyebrow">
                      {previewResource.grade} · {previewResource.learningArea}
                    </span>
                    <h2>{previewResource.title}</h2>
                    <small className="doc-viewer-meta">{previewResource.category}</small>
                  </div>

                  <div className="doc-viewer-body">
                    <div className="doc-viewer-sheet">
                      <div className="doc-viewer-sheet-head">
                        <FileText size={16} />
                        <span>Document Details</span>
                      </div>
                      <p className="doc-viewer-description">
                        {previewResource.description ||
                          'Curriculum-aligned learning material prepared for CBE RESOURCE.'}
                      </p>
                      <div className="doc-viewer-facts">
                        <div>
                          <small>Grade</small>
                          <b>{previewResource.grade}</b>
                        </div>
                        <div>
                          <small>Learning Area</small>
                          <b>{previewResource.learningArea}</b>
                        </div>
                        <div>
                          <small>Category</small>
                          <b>{previewResource.category}</b>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="doc-viewer-payment-footer">
                    {state === 'unlocked' ? (
                      <div className="doc-unlock-active">
                        <div className="doc-unlock-status-line">
                          <CheckCircle2 size={18} />
                          <div>
                            <strong>Unlocked for 24 hours</strong>
                            {remainingLabel && <small>{remainingLabel} remaining</small>}
                          </div>
                        </div>
                        {access?.grant ? (
                          <button
                            className="gold-button full icon-btn"
                            disabled={busy}
                            onClick={() =>
                              void handleOpenUnlockedGrant(access.grant, previewResource.title)
                            }
                          >
                            {access.grant.externalUrl && !access.grant.dataBase64 ? (
                              <>
                                <ExternalLink size={15} /> Open Document
                              </>
                            ) : (
                              <>
                                <Download size={15} /> Download Document
                              </>
                            )}
                          </button>
                        ) : (
                          <div className="doc-verified-stk-note">
                            <p>
                              Payment confirmed
                              {access?.stkReceipt ? ` (Receipt: ${access.stkReceipt})` : ''}.
                            </p>
                            <button
                              className="gold-button full icon-btn"
                              onClick={() => {
                                closeDocumentViewer();
                                navigate('purchases');
                              }}
                            >
                              View Receipt &amp; Access
                            </button>
                          </div>
                        )}
                      </div>
                    ) : isSample ? (
                      <div className="doc-unlock-prompt">
                        <div className="doc-unlock-heading">
                          <b>Unlock this learning material</b>
                          <span className="doc-unlock-amount">Amount: KSh {actualPrice}</span>
                        </div>
                        <small className="doc-viewer-note">
                          This item is not yet open for payment.
                        </small>
                      </div>
                    ) : viewerStep === 'awaiting' || (state === 'pending' && viewerStep === 'idle') ? (
                      <div className="doc-stk-awaiting">
                        <div className="stk-status-panel status-pending">
                          <Loader2 size={22} className="spin" />
                          <div>
                            <strong>
                              Check your phone and enter your M-Pesa PIN to complete payment.
                            </strong>
                            <p>
                              Amount: KSh {actualPrice}
                              {viewerStkSession?.phone ? ` · ${viewerStkSession.phone}` : ''}
                            </p>
                            {(viewerStkSession?.orderRef || access?.stkOrderRef) && (
                              <small>
                                Ref: {viewerStkSession?.orderRef || access?.stkOrderRef}
                              </small>
                            )}
                          </div>
                        </div>
                        {viewerStkError && (
                          <p className="viewer-inline-error">{viewerStkError}</p>
                        )}
                        {activePendingToken && (
                          <button
                            className="outline-button full icon-btn"
                            disabled={stkChecking}
                            onClick={() => void handleViewerCheckStatus(activePendingToken)}
                          >
                            <RefreshCw size={14} className={stkChecking ? 'spin' : ''} /> Check
                            Payment Status
                          </button>
                        )}
                      </div>
                    ) : viewerStep === 'phone' ? (
                      <div className="doc-stk-form">
                        <div className="doc-unlock-heading">
                          <b>Enter your M-Pesa phone number</b>
                          <span className="doc-unlock-amount">
                            Amount to charge: KSh {actualPrice}
                          </span>
                        </div>

                        <label className="viewer-phone-label">
                          M-Pesa phone number
                          <input
                            type="tel"
                            inputMode="numeric"
                            autoComplete="tel"
                            value={viewerPhone}
                            onChange={(e) => {
                              setViewerPhone(e.target.value);
                              if (viewerPhoneError) setViewerPhoneError('');
                              if (viewerStkError) setViewerStkError('');
                            }}
                            placeholder="07XXXXXXXX, 01XXXXXXXX, or 2547XXXXXXXX"
                          />
                        </label>

                        {normalizedPreview && !viewerPhoneError && (
                          <small className="viewer-phone-normalized">
                            <Check size={12} /> Normalized number: <b>{normalizedPreview}</b>
                          </small>
                        )}

                        {viewerPhoneError && (
                          <p className="viewer-inline-error">{viewerPhoneError}</p>
                        )}
                        {viewerStkError && (
                          <p className="viewer-inline-error">{viewerStkError}</p>
                        )}

                        <button
                          className="gold-button full viewer-pay-btn icon-btn"
                          disabled={busy}
                          onClick={() => void handleViewerSendStkPush(previewResource)}
                        >
                          {busy ? (
                            <Loader2 size={15} className="spin" />
                          ) : (
                            <Smartphone size={15} />
                          )}{' '}
                          SEND STK PUSH
                        </button>

                        <div className="viewer-secondary-actions">
                          <button
                            type="button"
                            className="text-link"
                            onClick={() => {
                              setViewerStep('idle');
                              setViewerPhoneError('');
                              setViewerStkError('');
                            }}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="text-link"
                            onClick={() => openCheckout('resource', actualPrice, previewResource)}
                          >
                            Use manual M-Pesa code
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="doc-unlock-prompt">
                        {viewerStep === 'error' && viewerStkSession?.message && (
                          <div className="stk-status-panel status-failed">
                            <AlertTriangle size={18} />
                            <div>
                              <strong>Payment not completed</strong>
                              <p>{viewerStkSession.message}</p>
                            </div>
                          </div>
                        )}
                        <div className="doc-unlock-heading">
                          <b>
                            {state === 'expired'
                              ? 'Access expired — renew for 24 hours'
                              : 'Unlock this learning material'}
                          </b>
                          <span className="doc-unlock-amount">Amount: KSh {actualPrice}</span>
                        </div>
                        <button
                          className="gold-button full viewer-pay-btn"
                          disabled={busy}
                          onClick={() => {
                            setViewerPhoneError('');
                            setViewerStkError('');
                            setViewerStep('phone');
                          }}
                        >
                          PAY NOW
                        </button>
                      </div>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {checkoutModal && (
        <div className="modal-shade" onClick={() => setCheckoutModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <button
              className="close"
              onClick={() => setCheckoutModal(null)}
              aria-label="Close payment modal"
            >
              <X />
            </button>

            {checkoutReceipt ? (
              <>
                <span className="status-badge status-active">Submission received</span>
                <h2>Payment submitted for verification</h2>
                <p className="muted">
                  Your M-Pesa code <strong>{checkoutReceipt.reference}</strong> has been received.
                  Once verified, <strong>{checkoutReceipt.title}</strong> unlocks automatically for
                  24 hours.
                </p>
                <div className="receipt-box">
                  <small>SAVE YOUR UNLOCK / TRACKING CODE</small>
                  <code>{checkoutReceipt.statusToken}</code>
                  <button
                    className="outline-button icon-btn"
                    onClick={() =>
                      void copyText(
                        'receipt-code',
                        checkoutReceipt.statusToken,
                        'Unlock Code'
                      )
                    }
                  >
                    {copiedKey === 'receipt-code' ? <Check size={14} /> : <Copy size={14} />} Copy
                    Unlock Code
                  </button>
                </div>
                <small>
                  Keep this code safe — you can use it to check status or open your material from
                  any phone or browser without creating an account.
                </small>
                <button
                  className="gold-button full"
                  onClick={() => {
                    setCheckoutModal(null);
                    setCheckoutReceipt(null);
                    navigate('purchases');
                  }}
                >
                  Track Order in My Purchases
                </button>
              </>
            ) : stkSession ? (
              <>
                <span
                  className={`status-badge status-${
                    stkSession.status === 'paid'
                      ? 'active'
                      : stkSession.status === 'pending' || stkSession.status === 'initiated'
                        ? 'pending'
                        : 'rejected'
                  }`}
                >
                  {stkSession.status === 'paid'
                    ? 'Payment Confirmed'
                    : stkSession.status === 'pending' || stkSession.status === 'initiated'
                      ? 'Waiting for M-Pesa PIN'
                      : stkSession.status === 'cancelled'
                        ? 'Cancelled'
                        : stkSession.status === 'amount_mismatch'
                          ? 'Verification Failed'
                          : 'Payment Failed'}
                </span>
                <h2>{stkSession.title}</h2>
                <div className={`stk-status-panel status-${stkSession.status}`}>
                  {stkSession.status === 'paid' ? (
                    <CheckCircle2 size={24} />
                  ) : stkSession.status === 'pending' || stkSession.status === 'initiated' ? (
                    <Loader2 size={24} className="spin" />
                  ) : (
                    <AlertTriangle size={24} />
                  )}
                  <div>
                    <strong>KSh {stkSession.amount} · {stkSession.orderRef}</strong>
                    <p>{stkSession.message}</p>
                    {stkSession.mpesaReceipt && (
                      <small>M-Pesa Receipt: <b>{stkSession.mpesaReceipt}</b></small>
                    )}
                  </div>
                </div>
                <div className="receipt-box">
                  <small>TRACKING CODE</small>
                  <code>{stkSession.statusToken}</code>
                  <button
                    className="outline-button icon-btn"
                    onClick={() =>
                      void copyText('stk-code', stkSession.statusToken, 'Tracking Code')
                    }
                  >
                    {copiedKey === 'stk-code' ? <Check size={14} /> : <Copy size={14} />} Copy Code
                  </button>
                </div>
                {(stkSession.status === 'pending' || stkSession.status === 'initiated') && (
                  <button
                    className="outline-button full icon-btn"
                    disabled={stkChecking}
                    onClick={() => void handleCheckStkStatus(stkSession.statusToken)}
                  >
                    <RefreshCw size={14} className={stkChecking ? 'spin' : ''} /> Check Payment
                    Status
                  </button>
                )}
                {stkSession.status === 'paid' && checkoutModal.kind === 'ai_access' ? (
                  <button
                    className="gold-button full"
                    onClick={() => {
                      setCheckoutModal(null);
                      setStkSession(null);
                      navigate('studio');
                    }}
                  >
                    <Sparkles size={15} /> Open AI Studio (24h Unlocked)
                  </button>
                ) : stkSession.status === 'paid' ? (
                  <button
                    className="gold-button full"
                    onClick={() => {
                      setCheckoutModal(null);
                      setStkSession(null);
                      navigate('purchases');
                    }}
                  >
                    View Confirmed Receipt in My Purchases
                  </button>
                ) : (
                  <button
                    className="gold-button full modal-secondary-btn"
                    onClick={() => setStkSession(null)}
                  >
                    Try Again
                  </button>
                )}
              </>
            ) : (
              <>
                <span className="eyebrow">M-PESA PAYMENT · NO ACCOUNT NEEDED</span>
                <h2>
                  {checkoutModal.kind === 'ai_access'
                    ? 'AI Studio 24-hour pass'
                    : checkoutModal.resource?.title}
                </h2>
                <strong className="amount">KSh {checkoutModal.amount}</strong>

                {stkStatus.enabled && (
                  <div className="checkout-mode-tabs">
                    <button
                      type="button"
                      className={checkoutMode === 'stk' ? 'selected' : ''}
                      onClick={() => setCheckoutMode('stk')}
                    >
                      <Smartphone size={13} /> M-Pesa Prompt
                    </button>
                    <button
                      type="button"
                      className={checkoutMode === 'manual' ? 'selected' : ''}
                      onClick={() => setCheckoutMode('manual')}
                    >
                      <CreditCard size={13} /> Manual Code
                    </button>
                  </div>
                )}

                {stkStatus.enabled && checkoutMode === 'stk' ? (
                  <>
                    <div className="payment-instructions">
                      <div className="instruction-top-row">
                        <span>
                          M-Pesa Express · Buy Goods Till{' '}
                          {stkStatus.environment === 'sandbox' ? '(Sandbox)' : ''}
                        </span>
                      </div>
                      {stkStatus.tillNumber && <strong>Till {stkStatus.tillNumber}</strong>}
                      <p>
                        Enter your Safaricom M-Pesa number below. You will receive an instant PIN
                        prompt on your phone for exactly KSh {checkoutModal.amount}.
                      </p>
                    </div>
                    <label>
                      M-Pesa phone number *
                      <input
                        value={stkPhone}
                        onChange={(e) => setStkPhone(e.target.value)}
                        placeholder="e.g. 0712 345 678 or 254712345678"
                      />
                    </label>
                    <button
                      className="gold-button full icon-btn"
                      disabled={busy}
                      onClick={() => void handleInitiateStkPush()}
                    >
                      {busy ? <Loader2 size={14} className="spin" /> : <Smartphone size={14} />}{' '}
                      Send M-Pesa Prompt · KSh {checkoutModal.amount}
                    </button>
                    <small>
                      Access only unlocks after Safaricom confirms the exact payment amount.
                    </small>
                  </>
                ) : (
                  <>
                    <div className="payment-instructions">
                      <div className="instruction-top-row">
                        <span>{settings.mpesaType}</span>
                        {settings.phoneNumber && (
                          <button
                            className="mini-copy"
                            onClick={() =>
                              void copyText('mpesa-num', settings.phoneNumber, 'M-Pesa number')
                            }
                          >
                            {copiedKey === 'mpesa-num' ? <Check size={12} /> : <Copy size={12} />}{' '}
                            Copy
                          </button>
                        )}
                      </div>
                      <strong>
                        {settings.phoneNumber || 'Payment details currently unavailable'}
                      </strong>
                      {settings.mpesaType === 'Paybill' && settings.paybillAccount && (
                        <div className="paybill-account-line">
                          Account No: <b>{settings.paybillAccount}</b>
                        </div>
                      )}
                      <small className="payee-line">{settings.payeeName}</small>
                      <p>{settings.instructions}</p>
                    </div>

                    <label>
                      Your name (optional)
                      <input
                        value={checkoutForm.customerName}
                        onChange={(e) =>
                          setCheckoutForm({ ...checkoutForm, customerName: e.target.value })
                        }
                        placeholder="e.g. Jane Wanjiku"
                      />
                    </label>

                    <label>
                      M-Pesa phone number used *
                      <input
                        value={checkoutForm.phone}
                        onChange={(e) =>
                          setCheckoutForm({ ...checkoutForm, phone: e.target.value })
                        }
                        placeholder="e.g. 0712 345 678"
                      />
                    </label>

                    <label>
                      M-Pesa transaction code *
                      <input
                        value={checkoutForm.reference}
                        onChange={(e) =>
                          setCheckoutForm({
                            ...checkoutForm,
                            reference: normalizeMpesaCode(e.target.value),
                          })
                        }
                        placeholder="e.g. SL48ABCD92"
                      />
                    </label>

                    <button
                      className="gold-button full"
                      disabled={busy || !settings.phoneNumber}
                      onClick={() => void handleSubmitPayment()}
                    >
                      {busy ? <Loader2 size={14} className="spin" /> : null} Submit M-Pesa Payment
                    </button>
                    <small>
                      Access unlocks for 24 hours once verified and expires automatically
                      thereafter.
                    </small>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ResourceCard({
  item,
  accessState,
  remainingLabel,
  onPreview,
  onAction,
}: {
  item: CurriculumResource;
  accessState: MaterialAccessState;
  remainingLabel: string;
  onPreview: () => void;
  onAction: () => void;
}) {
  const unlocked = accessState === 'unlocked';

  return (
    <article className="resource-card">
      <div
        className={`resource-top ${
          unlocked
            ? 'resource-top-unlocked'
            : accessState === 'pending'
              ? 'resource-top-pending'
              : 'resource-top-locked'
        }`}
      >
        <span className="resource-grade-tag">
          <FileText size={16} />
          <span>{item.grade}</span>
        </span>
        {unlocked && (
          <span className="resource-lock-tag">
            <Unlock size={13} /> {remainingLabel || 'Unlocked'}
          </span>
        )}
        {accessState === 'pending' && (
          <span className="resource-lock-tag">
            <Clock size={13} /> Pending
          </span>
        )}
        {accessState === 'expired' && (
          <span className="resource-lock-tag">
            <Lock size={13} /> Expired
          </span>
        )}
      </div>

      <div className="resource-body">
        <small>
          {item.learningArea} · {item.category}
        </small>
        <h3 className="resource-title-btn" onClick={onPreview}>
          {item.title}
        </h3>
        <p>{item.description}</p>
        <div className="resource-bottom">
          <b>KSh {item.price}</b>
          <button onClick={onAction}>
            {unlocked ? (
              <>
                <Download size={13} /> Open
              </>
            ) : (
              <>
                Open Document <ArrowRight size={13} />
              </>
            )}
          </button>
        </div>
      </div>
    </article>
  );
}

function StatCard({
  title,
  value,
  icon,
}: {
  title: string;
  value: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="stat">
      <span>{icon}</span>
      <small>{title}</small>
      <b>{value}</b>
    </div>
  );
}