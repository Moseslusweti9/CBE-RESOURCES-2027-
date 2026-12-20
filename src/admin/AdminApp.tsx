import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  Edit3,
  FileSpreadsheet,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  PlusCircle,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { useAdminAuth } from './AdminAuthContext';
import {
  type CurriculumResource,
  type DarajaEnvironment,
  type MpesaApiConfigView,
  type MpesaTestResult,
  type PaymentKind,
  type PaymentRecord,
  type PlatformSettings,
  type ResourceStatus,
  type SiteContent,
  type StkOrderAdminRow,
  type UnlockedAccessRecord,
  approvePaymentAdmin,
  buildPaymentsCsv,
  deleteResourceAdmin,
  downloadVaultFileAdmin,
  extendGrantAdmin,
  fetchAdminSettings,
  fetchAdminSiteContent,
  fetchAllGrantsAdmin,
  fetchAllPaymentsAdmin,
  fetchAllResourcesForAdmin,
  fetchMpesaApiSettings,
  fetchStkOrdersAdmin,
  getMpesaApiBaseUrl,
  issueManualGrantAdmin,
  publishProtectedResource,
  rejectPaymentAdmin,
  revokeGrantAdmin,
  revokeStkOrderAdmin,
  saveAdminSettings,
  saveAdminSiteContent,
  saveMpesaApiSettings,
  testMpesaApiConnection,
  toggleResourceStatusAdmin,
  updateResourceDetailsAdmin,
  updateResourcePriceAdmin,
} from './adminService';
import {
  DEFAULT_SETTINGS,
  DEFAULT_SITE_CONTENT,
  type MpesaType,
  formatRemainingTime,
  triggerDownloadFromBase64,
} from '../lib/publicService';
import { CATEGORIES, GRADES, LEARNING_AREAS, MPESA_TYPES } from '../lib/validation';

type AdminTab =
  | 'overview'
  | 'materials'
  | 'payments'
  | 'access'
  | 'pricing'
  | 'content'
  | 'settings';
type LedgerFilter = 'all' | 'pending' | 'approved' | 'rejected';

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

function readFileAsBase64(file: File): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

export default function AdminApp() {
  const { authReady, adminUser, isAuthorized, authBusy, authError, signInAsOwner, signOutOwner } =
    useAdminAuth();

  const [adminTab, setAdminTab] = useState<AdminTab>('overview');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [resources, setResources] = useState<CurriculumResource[]>([]);
  const [allPayments, setAllPayments] = useState<PaymentRecord[]>([]);
  const [allGrants, setAllGrants] = useState<UnlockedAccessRecord[]>([]);
  const [settings, setSettings] = useState<PlatformSettings>(DEFAULT_SETTINGS);
  const [settingsForm, setSettingsForm] = useState<PlatformSettings>(DEFAULT_SETTINGS);
  const [contentForm, setContentForm] = useState<SiteContent>(DEFAULT_SITE_CONTENT);

  // Filters & search
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>('all');
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [pendingDeleteId, setPendingDeleteId] = useState('');

  // Pricing drafts
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>({});
  const [aiPriceDraft, setAiPriceDraft] = useState('50');

  // Publish new material form
  const [publishForm, setPublishForm] = useState({
    title: '',
    grade: 'Grade 7',
    learningArea: 'Integrated Science',
    category: 'CBE Resource Notes',
    description: '',
    price: '20',
    externalUrl: '',
  });
  const [uploadFile, setUploadFile] = useState<File | null>(null);

  // Edit existing material modal
  const [editingResource, setEditingResource] = useState<CurriculumResource | null>(null);
  const [editForm, setEditForm] = useState({
    title: '',
    grade: 'Grade 7',
    learningArea: 'Integrated Science',
    category: 'CBE Resource Notes',
    description: '',
    price: '20',
    externalUrl: '',
  });
  const [editFile, setEditFile] = useState<File | null>(null);

  // Manual 24h access pass form
  const [manualPassForm, setManualPassForm] = useState<{
    kind: PaymentKind;
    resourceId: string;
    customerLabel: string;
    referenceNote: string;
  }>({
    kind: 'resource',
    resourceId: '',
    customerLabel: '',
    referenceNote: '',
  });
  const [latestIssuedLink, setLatestIssuedLink] = useState('');

  // M-Pesa Till STK Push API Settings (Cloudflare Worker + D1)
  const mpesaApiUrl = getMpesaApiBaseUrl();
  const [mpesaConfig, setMpesaConfig] = useState<MpesaApiConfigView | null>(null);
  const [mpesaApiError, setMpesaApiError] = useState('');
  const [mpesaApiBusy, setMpesaApiBusy] = useState(false);
  const [mpesaTestPhone, setMpesaTestPhone] = useState('');
  const [mpesaTestResult, setMpesaTestResult] = useState<MpesaTestResult | null>(null);
  const [mpesaApiForm, setMpesaApiForm] = useState<{
    environment: DarajaEnvironment;
    businessShortCode: string;
    tillNumber: string;
    consumerKey: string;
    consumerSecret: string;
    passkey: string;
    rotateCallbackToken: boolean;
  }>({
    environment: 'sandbox',
    businessShortCode: '',
    tillNumber: '',
    consumerKey: '',
    consumerSecret: '',
    passkey: '',
    rotateCallbackToken: false,
  });
  const [stkOrders, setStkOrders] = useState<StkOrderAdminRow[]>([]);
  const [stkOrdersError, setStkOrdersError] = useState('');

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);

  const loadMpesaBackendData = useCallback(async () => {
    if (!isAuthorized || !mpesaApiUrl) return;
    try {
      const cfg = await fetchMpesaApiSettings();
      setMpesaConfig(cfg);
      setMpesaApiError('');
      setMpesaApiForm((prev) => ({
        ...prev,
        environment: cfg.environment,
        businessShortCode: cfg.businessShortCode,
        tillNumber: cfg.tillNumber,
      }));
    } catch (err) {
      setMpesaApiError(
        err instanceof Error ? err.message : 'Unable to reach M-Pesa Worker backend.'
      );
    }
    try {
      const orders = await fetchStkOrdersAdmin();
      setStkOrders(orders);
      setStkOrdersError('');
    } catch (err) {
      setStkOrdersError(
        err instanceof Error ? err.message : 'Unable to load STK Push orders.'
      );
    }
  }, [isAuthorized, mpesaApiUrl]);

  const loadConsoleData = useCallback(async () => {
    if (!isAuthorized) return;
    try {
      const [dbResources, dbPayments, dbGrants, dbSettings, dbContent] = await Promise.all([
        fetchAllResourcesForAdmin(),
        fetchAllPaymentsAdmin(),
        fetchAllGrantsAdmin(),
        fetchAdminSettings(),
        fetchAdminSiteContent(),
      ]);
      setResources(dbResources);
      setAllPayments(dbPayments);
      setAllGrants(dbGrants);
      setSettings(dbSettings);
      setSettingsForm(dbSettings);
      setAiPriceDraft(String(dbSettings.aiAccessPrice));
      setContentForm(dbContent);

      const drafts: Record<string, string> = {};
      for (const r of dbResources) {
        drafts[r.id] = String(r.price);
      }
      setPriceDrafts(drafts);
      setNowMs(Date.now());
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to load console records.');
    }
    if (mpesaApiUrl) {
      await loadMpesaBackendData();
    }
  }, [isAuthorized, mpesaApiUrl, loadMpesaBackendData]);

  useEffect(() => {
    if (isAuthorized) {
      void loadConsoleData();
    }
  }, [isAuthorized, loadConsoleData]);

  const copyText = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(`${label} copied.`);
    } catch {
      setNotice(`Copy manually: ${value}`);
    }
  };

  const handlePublishResource = async () => {
    if (!adminUser || !isAuthorized) return;
    if (!publishForm.title.trim()) {
      setNotice('Enter a resource title.');
      return;
    }
    if (!uploadFile && !publishForm.externalUrl.trim()) {
      setNotice('Upload a file (up to 500 KB) or provide a protected HTTPS document link.');
      return;
    }
    if (uploadFile && uploadFile.size > 500 * 1024) {
      setNotice(
        'Uploaded file must be smaller than 500 KB. Use a protected HTTPS link for larger files.'
      );
      return;
    }

    setBusy(true);
    try {
      const base64 = uploadFile ? await readFileAsBase64(uploadFile) : '';
      await publishProtectedResource(adminUser.uid, {
        title: publishForm.title,
        grade: publishForm.grade,
        learningArea: publishForm.learningArea,
        category: publishForm.category,
        price: Math.max(1, Number(publishForm.price || 20)),
        description: publishForm.description,
        fileName: uploadFile?.name || '',
        contentType: uploadFile?.type || 'application/octet-stream',
        base64,
        externalUrl: publishForm.externalUrl.trim(),
      });
      setUploadFile(null);
      setPublishForm({
        title: '',
        grade: 'Grade 7',
        learningArea: 'Integrated Science',
        category: 'CBE Resource Notes',
        description: '',
        price: '20',
        externalUrl: '',
      });
      await loadConsoleData();
      setNotice('Material published. Its file is secured inside the private vault.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to publish material.');
    } finally {
      setBusy(false);
    }
  };

  const openEditModal = (item: CurriculumResource) => {
    setEditingResource(item);
    setEditForm({
      title: item.title,
      grade: item.grade,
      learningArea: item.learningArea,
      category: item.category,
      description: item.description,
      price: String(item.price),
      externalUrl: '',
    });
    setEditFile(null);
  };

  const handleSaveEditResource = async () => {
    if (!editingResource || !isAuthorized) return;
    if (editFile && editFile.size > 500 * 1024) {
      setNotice('Replacement file must be smaller than 500 KB.');
      return;
    }
    setBusy(true);
    try {
      const newBase64 = editFile ? await readFileAsBase64(editFile) : '';
      await updateResourceDetailsAdmin(editingResource, {
        title: editForm.title,
        grade: editForm.grade,
        learningArea: editForm.learningArea,
        category: editForm.category,
        price: Math.max(1, Number(editForm.price || editingResource.price)),
        description: editForm.description,
        newFileName: editFile?.name,
        newContentType: editFile?.type || 'application/octet-stream',
        newBase64,
        newExternalUrl: editForm.externalUrl.trim(),
      });
      setEditingResource(null);
      setEditFile(null);
      await loadConsoleData();
      setNotice('Material updated.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to update material.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveInlinePrice = async (item: CurriculumResource) => {
    if (!isAuthorized) return;
    const nextPrice = Math.max(1, Math.floor(Number(priceDrafts[item.id] ?? item.price)));
    setBusy(true);
    try {
      await updateResourcePriceAdmin(item.id, nextPrice);
      await loadConsoleData();
      setNotice(`Updated price for "${item.title}" to KSh ${nextPrice}.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not update price.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAiPrice = async () => {
    if (!isAuthorized) return;
    const nextPrice = Math.max(0, Math.floor(Number(aiPriceDraft || 0)));
    const nextSettings = { ...settings, aiAccessPrice: nextPrice };
    setBusy(true);
    try {
      await saveAdminSettings(nextSettings);
      setSettings(nextSettings);
      setSettingsForm(nextSettings);
      setNotice(`Updated AI Studio 24-hour pass price to KSh ${nextPrice}.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not update AI Studio price.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleResourceStatus = async (item: CurriculumResource) => {
    if (!isAuthorized) return;
    const nextStatus: ResourceStatus = item.status === 'published' ? 'archived' : 'published';
    setBusy(true);
    try {
      await toggleResourceStatusAdmin(item, nextStatus);
      await loadConsoleData();
      setNotice(nextStatus === 'published' ? 'Material published.' : 'Material archived.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not update material status.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteResource = async (resourceId: string) => {
    if (!isAuthorized) return;
    setBusy(true);
    try {
      await deleteResourceAdmin(resourceId);
      setPendingDeleteId('');
      await loadConsoleData();
      setNotice('Material and vault file deleted.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to delete material.');
    } finally {
      setBusy(false);
    }
  };

  const handleAdminDownload = async (item: CurriculumResource) => {
    if (!isAuthorized) return;
    setBusy(true);
    try {
      const vault = await downloadVaultFileAdmin(item.id);
      if (!vault) {
        setNotice('No vault file found for this material.');
        return;
      }
      if (vault.dataBase64) {
        triggerDownloadFromBase64(vault.dataBase64, vault.contentType, vault.fileName);
        setNotice(`Downloaded "${vault.fileName}".`);
      } else if (vault.externalUrl) {
        openExternalDocument(vault.externalUrl);
        setNotice(`Opened protected link for "${item.title}".`);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not retrieve vault file.');
    } finally {
      setBusy(false);
    }
  };

  const handleApprovePayment = async (payment: PaymentRecord) => {
    if (!adminUser || !isAuthorized) return;
    setBusy(true);
    try {
      const res = await approvePaymentAdmin(adminUser.uid, payment);
      await loadConsoleData();
      setLatestIssuedLink(`${window.location.origin}/?grant=${res.grantId}`);
      setNotice(`Payment ${payment.reference} approved. Access unlocked for 24 hours.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Payment could not be approved.');
    } finally {
      setBusy(false);
    }
  };

  const handleRejectPayment = async (payment: PaymentRecord) => {
    if (!isAuthorized) return;
    setBusy(true);
    try {
      await rejectPaymentAdmin(payment);
      await loadConsoleData();
      setNotice(`Payment ${payment.reference} marked as rejected.`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not reject payment.');
    } finally {
      setBusy(false);
    }
  };

  const handleIssueManualPass = async () => {
    if (!adminUser || !isAuthorized) return;
    const selectedResource =
      manualPassForm.kind === 'resource'
        ? resources.find((r) => r.id === manualPassForm.resourceId) || null
        : null;
    if (manualPassForm.kind === 'resource' && !selectedResource) {
      setNotice('Select a learning material first.');
      return;
    }
    setBusy(true);
    try {
      const issued = await issueManualGrantAdmin(adminUser.uid, {
        kind: manualPassForm.kind,
        resource: selectedResource,
        customerLabel: manualPassForm.customerLabel,
        referenceNote: manualPassForm.referenceNote,
      });
      const link = `${window.location.origin}/?grant=${issued.grantId}`;
      setLatestIssuedLink(link);
      setManualPassForm({ ...manualPassForm, customerLabel: '', referenceNote: '' });
      await loadConsoleData();
      setNotice('24-hour unlock pass issued. Share the generated unlock link with the buyer.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not issue 24-hour pass.');
    } finally {
      setBusy(false);
    }
  };

  const handleExtendGrant = async (grantId: string) => {
    if (!isAuthorized) return;
    setBusy(true);
    try {
      await extendGrantAdmin(grantId);
      await loadConsoleData();
      setNotice('Pass renewed for a fresh 24-hour window.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not extend pass.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeGrant = async (grantId: string) => {
    if (!isAuthorized) return;
    setBusy(true);
    try {
      await revokeGrantAdmin(grantId);
      await loadConsoleData();
      setNotice('Access pass revoked immediately.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not revoke access pass.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = () => {
    if (!allPayments.length) {
      setNotice('No transactions to export.');
      return;
    }
    const csv = buildPaymentsCsv(allPayments);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `cbe-resource-transactions-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setNotice('Transactions CSV downloaded.');
  };

  const handleSaveSettings = async () => {
    if (!isAuthorized) return;
    setBusy(true);
    try {
      await saveAdminSettings(settingsForm);
      setSettings(settingsForm);
      setAiPriceDraft(String(settingsForm.aiAccessPrice));
      setNotice('M-Pesa payment settings saved.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not save payment settings.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSiteContent = async () => {
    if (!isAuthorized) return;
    setBusy(true);
    try {
      await saveAdminSiteContent(contentForm);
      setNotice('Public website content updated live.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not save website content.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMpesaApiSettings = async () => {
    if (!isAuthorized) return;
    const cleanShortCode = mpesaApiForm.businessShortCode.replace(/[^0-9]/g, '');
    const cleanTill = mpesaApiForm.tillNumber.replace(/[^0-9]/g, '');
    if (!/^\d{5,10}$/.test(cleanShortCode)) {
      setNotice('Business Short Code must be 5 to 10 digits.');
      return;
    }
    if (!/^\d{5,10}$/.test(cleanTill)) {
      setNotice('Buy Goods Till Number must be 5 to 10 digits.');
      return;
    }

    setMpesaApiBusy(true);
    setMpesaApiError('');
    try {
      const updated = await saveMpesaApiSettings({
        environment: mpesaApiForm.environment,
        businessShortCode: cleanShortCode,
        tillNumber: cleanTill,
        consumerKey: mpesaApiForm.consumerKey.trim() || undefined,
        consumerSecret: mpesaApiForm.consumerSecret.trim() || undefined,
        passkey: mpesaApiForm.passkey.trim() || undefined,
        rotateCallbackToken: mpesaApiForm.rotateCallbackToken || undefined,
      });
      setMpesaConfig(updated);
      // Clear sensitive inputs immediately after saving so secrets do not linger in React state
      setMpesaApiForm({
        environment: updated.environment,
        businessShortCode: updated.businessShortCode,
        tillNumber: updated.tillNumber,
        consumerKey: '',
        consumerSecret: '',
        passkey: '',
        rotateCallbackToken: false,
      });
      setMpesaTestResult(null);
      setNotice('M-Pesa Till API credentials encrypted and saved on the backend.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save M-Pesa API settings.';
      setMpesaApiError(msg);
      setNotice(msg);
    } finally {
      setMpesaApiBusy(false);
    }
  };

  const handleTestMpesaConnection = async () => {
    if (!isAuthorized) return;
    setMpesaApiBusy(true);
    setMpesaTestResult(null);
    setMpesaApiError('');
    try {
      const result = await testMpesaApiConnection(mpesaTestPhone);
      setMpesaTestResult(result);
      await loadMpesaBackendData();
      setNotice(
        result.ok
          ? result.message || 'Safaricom Daraja connection verified.'
          : result.error || 'Safaricom Daraja connection test failed.'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection test failed.';
      setMpesaTestResult({ ok: false, error: msg });
      setNotice(msg);
    } finally {
      setMpesaApiBusy(false);
    }
  };

  const handleRevokeStkOrder = async (orderId: string) => {
    if (!isAuthorized) return;
    setMpesaApiBusy(true);
    try {
      await revokeStkOrderAdmin(orderId);
      await loadMpesaBackendData();
      setNotice('STK Push access grant revoked.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not revoke STK Push access grant.');
    } finally {
      setMpesaApiBusy(false);
    }
  };

  if (!authReady) {
    return (
      <div className="loading-screen">
        <span className="logo-icon">
          <ShieldCheck />
        </span>
        Verifying session…
      </div>
    );
  }

  if (!isAuthorized || !adminUser) {
    return (
      <div className="admin-login-shell">
        <div className="admin-login-card">
          <span className="logo-icon">
            <ShieldCheck />
          </span>
          <span className="eyebrow">PRIVATE ACCESS ONLY</span>
          <h1>System Owner Login</h1>
          <p>
            This administration portal is strictly restricted to the authorized CBE RESOURCE System
            Owner. Authorization is verified server-side on every operation.
          </p>
          {authError && <p className="auth-error-inline">{authError}</p>}
          <button
            className="gold-button full"
            disabled={authBusy}
            onClick={() => void signInAsOwner()}
          >
            {authBusy ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={15} />} Sign in
            with Authorized Google Account
          </button>
          <small className="admin-login-note">
            Public visitors never need an account and do not have access to this portal.
          </small>
        </div>
      </div>
    );
  }

  const pendingPaymentsList = allPayments.filter((p) => p.status === 'pending');
  const approvedPaymentsList = allPayments.filter((p) => p.status === 'approved');
  const verifiedRevenue = approvedPaymentsList.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const activeGrantsCount = allGrants.filter(
    (g) => g.active && g.expiresAt.toMillis() > nowMs
  ).length;

  const q = ledgerSearch.trim().toLowerCase();
  const filteredLedgerPayments = allPayments.filter((p) => {
    if (ledgerFilter !== 'all' && p.status !== ledgerFilter) return false;
    if (
      q &&
      ![p.reference, p.phone, p.customerName, p.resourceTitle].join(' ').toLowerCase().includes(q)
    ) {
      return false;
    }
    return true;
  });

  return (
    <div className="app-shell">
      <div className="utility-bar">
        <span>PRIVATE SYSTEM OWNER CONSOLE</span>
        <span>AUTHENTICATED ADMINISTRATOR SESSION</span>
      </div>

      <header className="header">
        <div className="brand">
          <span className="logo-icon">
            <ShieldCheck />
          </span>
          <span>
            <b>
              CBE <em>OWNER</em>
            </b>
            <small>PRIVATE ADMINISTRATION</small>
          </span>
        </div>

        <div className="header-right">
          <a className="outline-button" href="/" target="_blank" rel="noopener noreferrer">
            Open Public Site
          </a>
          <button className="outline-button icon-btn" onClick={() => void signOutOwner()}>
            <LogOut size={14} /> Sign out
          </button>
        </div>
      </header>

      {notice && (
        <div className="notice">
          <span>{notice}</span>
          <button onClick={() => setNotice('')} aria-label="Dismiss notice">
            <X size={15} />
          </button>
        </div>
      )}

      <main>
        <section className="page">
          <div className="admin-header-row">
            <div>
              <span className="eyebrow">SYSTEM OWNER CONSOLE</span>
              <h1>
                Manage <em>CBE RESOURCE.</em>
              </h1>
            </div>
            <div className="admin-header-actions">
              <button className="outline-button icon-btn" onClick={() => void loadConsoleData()}>
                <RefreshCw size={14} /> Refresh
              </button>
            </div>
          </div>

          <div className="admin-tabs">
            {(
              [
                ['overview', 'Overview'],
                ['materials', `Materials (${resources.length})`],
                ['payments', `Payments (${pendingPaymentsList.length})`],
                ['access', `24h Access (${activeGrantsCount})`],
                ['pricing', 'Pricing'],
                ['content', 'Website Content'],
                ['settings', 'Payment Settings'],
              ] as [AdminTab, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                className={adminTab === id ? 'selected' : ''}
                onClick={() => setAdminTab(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {adminTab === 'overview' && (
            <>
              <div className="stats admin-stats-4">
                <StatCard
                  title="Published materials"
                  value={String(resources.filter((r) => r.status === 'published').length)}
                  icon={<BookOpen size={18} />}
                />
                <StatCard
                  title="Pending payments"
                  value={String(pendingPaymentsList.length)}
                  icon={<Clock size={18} />}
                />
                <StatCard
                  title="Active 24h passes"
                  value={String(activeGrantsCount)}
                  icon={<Unlock size={18} />}
                />
                <StatCard
                  title="Verified revenue"
                  value={`KSh ${verifiedRevenue}`}
                  icon={<CreditCard size={18} />}
                />
              </div>

              <div className="panel">
                <h3>Administrative shortcuts</h3>
                <p className="muted">
                  Every change is authorized server-side. Public visitors continue browsing with no
                  login required.
                </p>
                <div className="quick-links">
                  <button onClick={() => setAdminTab('payments')}>
                    <CreditCard size={15} /> Verify payments ({pendingPaymentsList.length})
                  </button>
                  <button onClick={() => setAdminTab('materials')}>
                    <Upload size={15} /> Upload / edit materials
                  </button>
                  <button onClick={() => setAdminTab('access')}>
                    <Unlock size={15} /> Manage 24h passes
                  </button>
                  <button onClick={() => setAdminTab('pricing')}>
                    <Save size={15} /> Update pricing
                  </button>
                  <button onClick={() => setAdminTab('content')}>
                    <Globe size={15} /> Edit website content
                  </button>
                  <button onClick={() => setAdminTab('settings')}>
                    <Settings size={15} /> M-Pesa settings
                  </button>
                </div>
              </div>
            </>
          )}

          {adminTab === 'materials' && (
            <>
              <div className="panel">
                <h3>
                  <Upload size={18} /> Publish learning material (Vault Protected)
                </h3>
                <p className="muted">
                  Files and HTTPS links are stored exclusively inside the private vault and are
                  never exposed in public catalogue URLs.
                </p>
                <div className="fields">
                  <label>
                    Title *
                    <input
                      value={publishForm.title}
                      onChange={(e) => setPublishForm({ ...publishForm, title: e.target.value })}
                      placeholder="e.g. Grade 8 Integrated Science Notes"
                    />
                  </label>
                  <label>
                    Price (KSh) *
                    <input
                      type="number"
                      min={1}
                      value={publishForm.price}
                      onChange={(e) => setPublishForm({ ...publishForm, price: e.target.value })}
                    />
                  </label>
                  <label>
                    Grade
                    <select
                      value={publishForm.grade}
                      onChange={(e) => setPublishForm({ ...publishForm, grade: e.target.value })}
                    >
                      {GRADES.map((g) => (
                        <option key={g}>{g}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Learning area
                    <select
                      value={publishForm.learningArea}
                      onChange={(e) =>
                        setPublishForm({ ...publishForm, learningArea: e.target.value })
                      }
                    >
                      {LEARNING_AREAS.map((area) => (
                        <option key={area}>{area}</option>
                      ))}
                    </select>
                  </label>
                  <label className="wide">
                    Category
                    <select
                      value={publishForm.category}
                      onChange={(e) => setPublishForm({ ...publishForm, category: e.target.value })}
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c}>{c}</option>
                      ))}
                    </select>
                  </label>
                  <label className="wide">
                    Public description (visible before payment)
                    <textarea
                      value={publishForm.description}
                      onChange={(e) =>
                        setPublishForm({ ...publishForm, description: e.target.value })
                      }
                      placeholder="Briefly describe what is inside this resource..."
                    />
                  </label>
                  <label>
                    Upload file (max 500 KB)
                    <input
                      type="file"
                      onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                    />
                  </label>
                  <label>
                    Or protected HTTPS document URL (optional)
                    <input
                      value={publishForm.externalUrl}
                      onChange={(e) =>
                        setPublishForm({ ...publishForm, externalUrl: e.target.value })
                      }
                      placeholder="https://..."
                    />
                  </label>
                </div>
                <button
                  className="gold-button full"
                  disabled={busy}
                  onClick={() => void handlePublishResource()}
                >
                  {busy ? <Loader2 size={14} className="spin" /> : <Upload size={15} />} Publish
                  Protected Material
                </button>
              </div>

              <div className="panel published-catalogue">
                <h3>Published &amp; archived catalogue ({resources.length})</h3>
                {resources.length ? (
                  resources.map((item) => {
                    const shareUrl = `${window.location.origin}/?resource=${item.id}`;
                    return (
                      <div className="payment-row admin-material-row" key={item.id}>
                        <div className="admin-material-info">
                          <div className="order-title-row">
                            <b>{item.title}</b>
                            <span
                              className={`status-badge ${
                                item.status === 'published' ? 'status-active' : 'status-expired'
                              }`}
                            >
                              {item.status}
                            </span>
                          </div>
                          <small>
                            {item.grade} · {item.learningArea} · {item.category} · KSh {item.price}
                          </small>
                        </div>
                        <div className="admin-row-actions">
                          <button
                            className="outline-button icon-btn"
                            onClick={() => openEditModal(item)}
                          >
                            <Edit3 size={13} /> Edit
                          </button>
                          <button
                            className="outline-button icon-btn"
                            disabled={busy}
                            onClick={() => void handleAdminDownload(item)}
                          >
                            <Download size={13} /> Vault
                          </button>
                          <button
                            className="outline-button icon-btn"
                            onClick={() => void copyText(shareUrl, 'Direct link')}
                          >
                            <Link2 size={13} /> Link
                          </button>
                          <button
                            className="outline-button"
                            disabled={busy}
                            onClick={() => void handleToggleResourceStatus(item)}
                          >
                            {item.status === 'published' ? 'Archive' : 'Publish'}
                          </button>
                          {pendingDeleteId === item.id ? (
                            <>
                              <button
                                className="danger-button"
                                disabled={busy}
                                onClick={() => void handleDeleteResource(item.id)}
                              >
                                Confirm
                              </button>
                              <button
                                className="outline-button"
                                onClick={() => setPendingDeleteId('')}
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              className="outline-button icon-btn"
                              disabled={busy}
                              onClick={() => setPendingDeleteId(item.id)}
                              aria-label="Delete material"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <p className="muted">No live materials published yet.</p>
                )}
              </div>
            </>
          )}

          {adminTab === 'payments' && (
            <>
              <div className="panel">
                <h3>Pending M-Pesa verification ({pendingPaymentsList.length})</h3>
                {pendingPaymentsList.length ? (
                  pendingPaymentsList.map((payment) => (
                    <div className="payment-row admin-payment-row" key={payment.id}>
                      <div>
                        <b>
                          {payment.resourceTitle} — KSh {payment.amount}
                        </b>
                        <small>
                          M-Pesa Code: <strong>{payment.reference}</strong> · Phone: {payment.phone}
                          {payment.customerName ? ` · Name: ${payment.customerName}` : ''} ·{' '}
                          {formatDateTime(payment.createdAt)}
                        </small>
                      </div>
                      <div className="admin-row-actions">
                        <button
                          className="verify-button"
                          disabled={busy}
                          onClick={() => void handleApprovePayment(payment)}
                        >
                          Approve (24h)
                        </button>
                        <button
                          className="danger-outline-button"
                          disabled={busy}
                          onClick={() => void handleRejectPayment(payment)}
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="muted">No pending payments waiting for verification.</p>
                )}
              </div>

              {latestIssuedLink && (
                <div className="panel published-catalogue issued-link-banner">
                  <div>
                    <strong>Latest 24-hour unlock link ready</strong>
                    <small>{latestIssuedLink}</small>
                  </div>
                  <button
                    className="gold-button"
                    onClick={() => void copyText(latestIssuedLink, 'Unlock link')}
                  >
                    <Copy size={14} /> Copy Unlock Link
                  </button>
                </div>
              )}

              <div className="panel published-catalogue">
                <div className="panel-header-row">
                  <h3>Transaction records ({filteredLedgerPayments.length})</h3>
                  <div className="admin-row-actions">
                    <div className="filter-pills">
                      {(['all', 'pending', 'approved', 'rejected'] as LedgerFilter[]).map(
                        (filter) => (
                          <button
                            key={filter}
                            className={ledgerFilter === filter ? 'selected' : ''}
                            onClick={() => setLedgerFilter(filter)}
                          >
                            {filter.charAt(0).toUpperCase() + filter.slice(1)}
                          </button>
                        )
                      )}
                    </div>
                    <button className="outline-button icon-btn" onClick={handleExportCsv}>
                      <FileSpreadsheet size={14} /> Export CSV
                    </button>
                  </div>
                </div>

                <label className="search ledger-search">
                  <Search size={15} />
                  <input
                    value={ledgerSearch}
                    onChange={(e) => setLedgerSearch(e.target.value)}
                    placeholder="Search by M-Pesa code, phone, name, or material..."
                  />
                </label>

                {filteredLedgerPayments.length ? (
                  <div className="table-scroll">
                    <table className="ledger-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Customer / Phone</th>
                          <th>M-Pesa Code</th>
                          <th>Material / Item</th>
                          <th>Amount</th>
                          <th>Expires</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredLedgerPayments.map((p) => {
                          const expired =
                            p.status === 'approved' && p.expiresAt && p.expiresAt.toMillis() <= nowMs;
                          return (
                            <tr key={p.id}>
                              <td>{formatDateTime(p.createdAt)}</td>
                              <td>
                                <div>{p.customerName || 'Guest'}</div>
                                <small>{p.phone}</small>
                              </td>
                              <td>
                                <strong>{p.reference}</strong>
                              </td>
                              <td>{p.resourceTitle}</td>
                              <td>KSh {p.amount}</td>
                              <td>{p.expiresAt ? formatDateTime(p.expiresAt) : '—'}</td>
                              <td>
                                <span
                                  className={`status-badge status-${
                                    expired
                                      ? 'expired'
                                      : p.status === 'approved'
                                        ? 'active'
                                        : p.status
                                  }`}
                                >
                                  {expired
                                    ? 'Expired'
                                    : p.status === 'approved'
                                      ? 'Active / Paid'
                                      : p.status}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="muted">No transactions match this filter.</p>
                )}
              </div>

              <div className="panel published-catalogue">
                <div className="panel-header-row">
                  <h3>
                    <Smartphone size={17} /> STK Push Transactions (Cloudflare D1)
                  </h3>
                  {mpesaApiUrl && (
                    <button
                      className="outline-button icon-btn"
                      disabled={mpesaApiBusy}
                      onClick={() => void loadMpesaBackendData()}
                    >
                      <RefreshCw size={13} className={mpesaApiBusy ? 'spin' : ''} /> Refresh
                    </button>
                  )}
                </div>

                {!mpesaApiUrl ? (
                  <div className="mpesa-info-banner">
                    <AlertTriangle size={16} />
                    <span>
                      Cloudflare Worker backend not connected yet. Deploy{' '}
                      <code>workers/mpesa-worker</code> and set <code>VITE_MPESA_API_URL</code> to
                      record automated M-Pesa Express (STK Push) transactions here.
                    </span>
                  </div>
                ) : stkOrdersError ? (
                  <div className="mpesa-error-banner">
                    <AlertTriangle size={16} />
                    <span>{stkOrdersError}</span>
                  </div>
                ) : stkOrders.length ? (
                  <div className="table-scroll">
                    <table className="ledger-table">
                      <thead>
                        <tr>
                          <th>Ref / Date</th>
                          <th>Phone</th>
                          <th>Material / Pass</th>
                          <th>Expected / Paid</th>
                          <th>Receipt</th>
                          <th>Expires</th>
                          <th>Status</th>
                          <th>Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {stkOrders.map((ord) => (
                          <tr key={ord.id}>
                            <td>
                              <strong>{ord.order_ref}</strong>
                              <small>{new Date(ord.created_at).toLocaleString()}</small>
                            </td>
                            <td>{ord.phone}</td>
                            <td>{ord.resource_title}</td>
                            <td>
                              KSh {ord.expected_amount}
                              {ord.paid_amount !== null ? (
                                <small>Paid: KSh {ord.paid_amount}</small>
                              ) : null}
                            </td>
                            <td>
                              <strong>{ord.mpesa_receipt || '—'}</strong>
                            </td>
                            <td>
                              {ord.expires_at ? new Date(ord.expires_at).toLocaleString() : '—'}
                            </td>
                            <td>
                              <span
                                className={`status-badge status-${
                                  ord.status === 'paid'
                                    ? 'active'
                                    : ord.status === 'pending' || ord.status === 'initiated'
                                      ? 'pending'
                                      : 'rejected'
                                }`}
                              >
                                {ord.status.replace('_', ' ')}
                              </span>
                            </td>
                            <td>
                              {ord.status === 'paid' ? (
                                <button
                                  className="danger-outline-button"
                                  disabled={mpesaApiBusy}
                                  onClick={() => void handleRevokeStkOrder(ord.id)}
                                >
                                  Revoke
                                </button>
                              ) : (
                                <small>{ord.result_desc ? ord.result_desc.slice(0, 32) : '—'}</small>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="muted">No STK Push transactions recorded yet.</p>
                )}
              </div>
            </>
          )}

          {adminTab === 'access' && (
            <>
              <div className="panel">
                <h3>
                  <PlusCircle size={17} /> Issue manual 24-hour unlock pass
                </h3>
                <p className="muted">
                  Grant direct 24-hour access after confirming a payment via WhatsApp or phone.
                </p>
                <div className="fields">
                  <label>
                    Pass type
                    <select
                      value={manualPassForm.kind}
                      onChange={(e) =>
                        setManualPassForm({
                          ...manualPassForm,
                          kind: e.target.value as PaymentKind,
                        })
                      }
                    >
                      <option value="resource">Learning Material</option>
                      <option value="ai_access">AI Studio 24-hour Pass</option>
                    </select>
                  </label>
                  {manualPassForm.kind === 'resource' && (
                    <label>
                      Select material
                      <select
                        value={manualPassForm.resourceId}
                        onChange={(e) =>
                          setManualPassForm({ ...manualPassForm, resourceId: e.target.value })
                        }
                      >
                        <option value="">Choose a material…</option>
                        {resources.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.title} ({r.grade})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Customer label / phone
                    <input
                      value={manualPassForm.customerLabel}
                      onChange={(e) =>
                        setManualPassForm({ ...manualPassForm, customerLabel: e.target.value })
                      }
                      placeholder="e.g. 0712 345 678"
                    />
                  </label>
                  <label>
                    Reference note (optional)
                    <input
                      value={manualPassForm.referenceNote}
                      onChange={(e) =>
                        setManualPassForm({ ...manualPassForm, referenceNote: e.target.value })
                      }
                      placeholder="e.g. SL48ABCD92"
                    />
                  </label>
                </div>
                <button
                  className="gold-button full"
                  disabled={busy}
                  onClick={() => void handleIssueManualPass()}
                >
                  Issue 24-Hour Unlock Link
                </button>
                {latestIssuedLink && (
                  <div className="issued-link-banner">
                    <small>{latestIssuedLink}</small>
                    <button
                      className="outline-button icon-btn"
                      onClick={() => void copyText(latestIssuedLink, 'Unlock link')}
                    >
                      <Copy size={13} /> Copy Link
                    </button>
                  </div>
                )}
              </div>

              <div className="panel published-catalogue">
                <h3>24-hour unlock passes ({allGrants.length})</h3>
                <p className="muted">
                  Passes expire automatically after 24 hours on the server. Extend for a fresh 24
                  hours or revoke immediately.
                </p>
                {allGrants.length ? (
                  <div className="table-scroll">
                    <table className="ledger-table">
                      <thead>
                        <tr>
                          <th>Material / Pass</th>
                          <th>Customer</th>
                          <th>Reference</th>
                          <th>Expires At</th>
                          <th>Remaining</th>
                          <th>Status</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {allGrants.map((grant) => {
                          const isExpired = grant.expiresAt.toMillis() <= nowMs;
                          const isLive = grant.active && !isExpired;
                          const grantUrl = `${window.location.origin}/?grant=${grant.id}`;
                          return (
                            <tr key={grant.id}>
                              <td>{grant.resourceTitle}</td>
                              <td>{grant.customerLabel || 'Guest'}</td>
                              <td>
                                <strong>{grant.reference}</strong>
                              </td>
                              <td>{formatDateTime(grant.expiresAt)}</td>
                              <td>
                                {isLive
                                  ? formatRemainingTime(grant.expiresAt.toMillis(), nowMs)
                                  : '—'}
                              </td>
                              <td>
                                <span
                                  className={`status-badge ${
                                    isLive
                                      ? 'status-active'
                                      : !grant.active
                                        ? 'status-rejected'
                                        : 'status-expired'
                                  }`}
                                >
                                  {isLive ? 'Active' : !grant.active ? 'Revoked' : 'Expired'}
                                </span>
                              </td>
                              <td>
                                <div className="admin-row-actions">
                                  {isLive && (
                                    <button
                                      className="outline-button icon-btn"
                                      onClick={() => void copyText(grantUrl, 'Unlock link')}
                                    >
                                      <Copy size={12} /> Link
                                    </button>
                                  )}
                                  <button
                                    className="outline-button"
                                    disabled={busy}
                                    onClick={() => void handleExtendGrant(grant.id)}
                                  >
                                    +24h
                                  </button>
                                  {isLive && (
                                    <button
                                      className="danger-outline-button"
                                      disabled={busy}
                                      onClick={() => void handleRevokeGrant(grant.id)}
                                    >
                                      Revoke
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="muted">No unlock passes have been issued yet.</p>
                )}
              </div>
            </>
          )}

          {adminTab === 'pricing' && (
            <div className="panel">
              <h3>Manage pricing</h3>
              <p className="muted">
                Update the 24-hour AI Studio pass price or any learning material price directly.
                Changes apply immediately to the public website.
              </p>

              <div className="pricing-edit-row featured-price-row">
                <div>
                  <b>AI Studio 24-hour pass</b>
                  <small>Unlocks all 4 planning tools for 24 hours</small>
                </div>
                <div className="price-input-group">
                  <span>KSh</span>
                  <input
                    type="number"
                    min={0}
                    value={aiPriceDraft}
                    onChange={(e) => setAiPriceDraft(e.target.value)}
                  />
                  <button
                    className="gold-button"
                    disabled={busy}
                    onClick={() => void handleSaveAiPrice()}
                  >
                    Save
                  </button>
                </div>
              </div>

              {resources.map((item) => (
                <div className="pricing-edit-row" key={item.id}>
                  <div>
                    <b>{item.title}</b>
                    <small>
                      {item.grade} · {item.category}
                    </small>
                  </div>
                  <div className="price-input-group">
                    <span>KSh</span>
                    <input
                      type="number"
                      min={1}
                      value={priceDrafts[item.id] ?? String(item.price)}
                      onChange={(e) =>
                        setPriceDrafts({ ...priceDrafts, [item.id]: e.target.value })
                      }
                    />
                    <button
                      className="outline-button"
                      disabled={busy}
                      onClick={() => void handleSaveInlinePrice(item)}
                    >
                      Save
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {adminTab === 'content' && (
            <div className="panel">
              <h3>
                <Globe size={18} /> Public website content manager
              </h3>
              <p className="muted">
                Edit key text across the public homepage, WhatsApp support card, Founder section,
                and footer. Changes go live immediately without redeploying.
              </p>
              <div className="fields">
                <label>
                  Top bar left text
                  <input
                    value={contentForm.utilityLeft}
                    onChange={(e) =>
                      setContentForm({ ...contentForm, utilityLeft: e.target.value })
                    }
                  />
                </label>
                <label>
                  Top bar right text
                  <input
                    value={contentForm.utilityRight}
                    onChange={(e) =>
                      setContentForm({ ...contentForm, utilityRight: e.target.value })
                    }
                  />
                </label>
                <label className="wide">
                  Hero eyebrow label
                  <input
                    value={contentForm.heroKicker}
                    onChange={(e) =>
                      setContentForm({ ...contentForm, heroKicker: e.target.value })
                    }
                  />
                </label>
                <label className="wide">
                  Hero description
                  <textarea
                    value={contentForm.heroSubtitle}
                    onChange={(e) =>
                      setContentForm({ ...contentForm, heroSubtitle: e.target.value })
                    }
                  />
                </label>
                <label className="wide">
                  WhatsApp support heading
                  <input
                    value={contentForm.whatsappTitle}
                    onChange={(e) =>
                      setContentForm({ ...contentForm, whatsappTitle: e.target.value })
                    }
                  />
                </label>
                <label className="wide">
                  WhatsApp support description
                  <textarea
                    value={contentForm.whatsappBody}
                    onChange={(e) =>
                      setContentForm({ ...contentForm, whatsappBody: e.target.value })
                    }
                  />
                </label>
                <label>
                  WhatsApp phone display
                  <input
                    value={contentForm.whatsappDisplay}
                    onChange={(e) =>
                      setContentForm({ ...contentForm, whatsappDisplay: e.target.value })
                    }
                    placeholder="0741 888 252"
                  />
                </label>
                <label>
                  WhatsApp link digits (international)
                  <input
                    value={contentForm.whatsappDigits}
                    onChange={(e) =>
                      setContentForm({
                        ...contentForm,
                        whatsappDigits: e.target.value.replace(/[^0-9]/g, ''),
                      })
                    }
                    placeholder="254741888252"
                  />
                </label>
                <label>
                  Founder name
                  <input
                    value={contentForm.founderName}
                    onChange={(e) =>
                      setContentForm({ ...contentForm, founderName: e.target.value })
                    }
                  />
                </label>
                <label>
                  Founder role
                  <input
                    value={contentForm.founderRole}
                    onChange={(e) =>
                      setContentForm({ ...contentForm, founderRole: e.target.value })
                    }
                  />
                </label>
                <label>
                  Founder institution
                  <input
                    value={contentForm.founderInstitution}
                    onChange={(e) =>
                      setContentForm({ ...contentForm, founderInstitution: e.target.value })
                    }
                  />
                </label>
                <label>
                  Founder specialisation
                  <input
                    value={contentForm.founderSpecialisation}
                    onChange={(e) =>
                      setContentForm({ ...contentForm, founderSpecialisation: e.target.value })
                    }
                  />
                </label>
                <label className="wide">
                  Founder intro bio
                  <textarea
                    value={contentForm.founderBio}
                    onChange={(e) =>
                      setContentForm({ ...contentForm, founderBio: e.target.value })
                    }
                  />
                </label>
                <label className="wide">
                  Closing banner subtitle
                  <input
                    value={contentForm.closingSubtitle}
                    onChange={(e) =>
                      setContentForm({ ...contentForm, closingSubtitle: e.target.value })
                    }
                  />
                </label>
                <label className="wide">
                  Footer tagline
                  <input
                    value={contentForm.footerTagline}
                    onChange={(e) =>
                      setContentForm({ ...contentForm, footerTagline: e.target.value })
                    }
                  />
                </label>
              </div>
              <button
                className="gold-button full"
                disabled={busy}
                onClick={() => void handleSaveSiteContent()}
              >
                <Save size={15} /> Save Public Website Content
              </button>
            </div>
          )}

          {adminTab === 'settings' && (
            <>
              <div className="panel">
                <div className="panel-header-row">
                  <h3>
                    <KeyRound size={18} /> M-Pesa Till API Settings
                  </h3>
                  <span
                    className={`status-badge ${
                      !mpesaApiUrl
                        ? 'status-expired'
                        : !mpesaConfig?.hasEncryptionKey && mpesaConfig
                          ? 'status-rejected'
                          : !mpesaConfig?.configured
                            ? 'status-pending'
                            : mpesaConfig.lastTestStatus === 'ok'
                              ? 'status-active'
                              : mpesaConfig.lastTestStatus === 'failed'
                                ? 'status-rejected'
                                : 'status-pending'
                    }`}
                  >
                    {!mpesaApiUrl
                      ? 'Backend Not Connected'
                      : !mpesaConfig
                        ? mpesaApiError
                          ? 'Backend Unreachable'
                          : 'Checking…'
                        : !mpesaConfig.hasEncryptionKey
                          ? 'Missing Encryption Secret'
                          : !mpesaConfig.configured
                            ? 'Not Configured'
                            : mpesaConfig.lastTestStatus === 'ok'
                              ? `Verified · ${mpesaConfig.environment === 'production' ? 'Production' : 'Sandbox'}`
                              : mpesaConfig.lastTestStatus === 'failed'
                                ? `Test Failed · ${mpesaConfig.environment === 'production' ? 'Production' : 'Sandbox'}`
                                : `Configured · ${mpesaConfig.environment === 'production' ? 'Production' : 'Sandbox'}`}
                  </span>
                </div>

                <p className="muted">
                  Configure Safaricom Daraja Lipa na M-Pesa Online (STK Push) using{' '}
                  <strong>CustomerBuyGoodsOnline</strong> for your Buy Goods Till. Secrets are
                  encrypted with AES-256-GCM inside your Cloudflare Worker + D1 database and are
                  never exposed in frontend code or browser storage.
                </p>

                {!mpesaApiUrl && (
                  <div className="mpesa-info-banner">
                    <AlertTriangle size={16} />
                    <span>
                      The live Cloudflare Worker backend is not connected yet. Follow{' '}
                      <code>workers/mpesa-worker/README.md</code> to create the D1 database, set the{' '}
                      <code>CREDENTIALS_ENCRYPTION_KEY</code> Worker secret, deploy the Worker, and
                      add <code>VITE_MPESA_API_URL</code> to your frontend environment before saving
                      live credentials.
                    </span>
                  </div>
                )}

                {mpesaApiError && (
                  <div className="mpesa-error-banner">
                    <AlertTriangle size={16} />
                    <span>{mpesaApiError}</span>
                  </div>
                )}

                {mpesaApiForm.environment === 'production' && (
                  <div className="mpesa-warn-banner">
                    <AlertTriangle size={16} />
                    <span>
                      Production mode charges real customer M-Pesa wallets. Complete all 8 Daraja
                      Sandbox tests (credentials, STK push, callback, cancel, duplicate replay, and
                      amount mismatch) before activating Production.
                    </span>
                  </div>
                )}

                <div className="fields mpesa-api-fields">
                  <label>
                    Daraja environment
                    <select
                      value={mpesaApiForm.environment}
                      disabled={!mpesaApiUrl || mpesaApiBusy}
                      onChange={(e) =>
                        setMpesaApiForm({
                          ...mpesaApiForm,
                          environment: e.target.value as DarajaEnvironment,
                        })
                      }
                    >
                      <option value="sandbox">Sandbox (Testing)</option>
                      <option value="production">Production (Live Till)</option>
                    </select>
                  </label>

                  <label>
                    Business Short Code *
                    <input
                      value={mpesaApiForm.businessShortCode}
                      disabled={!mpesaApiUrl || mpesaApiBusy}
                      onChange={(e) =>
                        setMpesaApiForm({
                          ...mpesaApiForm,
                          businessShortCode: e.target.value.replace(/[^0-9]/g, ''),
                        })
                      }
                      placeholder="e.g. 174379 (sandbox) or Store Number"
                    />
                  </label>

                  <label>
                    Buy Goods Till Number *
                    <input
                      value={mpesaApiForm.tillNumber}
                      disabled={!mpesaApiUrl || mpesaApiBusy}
                      onChange={(e) =>
                        setMpesaApiForm({
                          ...mpesaApiForm,
                          tillNumber: e.target.value.replace(/[^0-9]/g, ''),
                        })
                      }
                      placeholder="e.g. 1234567"
                    />
                  </label>

                  <label>
                    Consumer Key {mpesaConfig?.hasConsumerKey ? '(saved & hidden)' : '*'}
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={mpesaApiForm.consumerKey}
                      disabled={!mpesaApiUrl || mpesaApiBusy}
                      onChange={(e) =>
                        setMpesaApiForm({ ...mpesaApiForm, consumerKey: e.target.value })
                      }
                      placeholder={
                        mpesaConfig?.hasConsumerKey
                          ? '•••••••• Encrypted — leave blank to keep'
                          : 'Enter Daraja Consumer Key'
                      }
                    />
                    {mpesaConfig?.hasConsumerKey && (
                      <small className="secret-saved-hint">
                        <CheckCircle2 size={12} /> Stored encrypted on server
                      </small>
                    )}
                  </label>

                  <label>
                    Consumer Secret {mpesaConfig?.hasConsumerSecret ? '(saved & hidden)' : '*'}
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={mpesaApiForm.consumerSecret}
                      disabled={!mpesaApiUrl || mpesaApiBusy}
                      onChange={(e) =>
                        setMpesaApiForm({ ...mpesaApiForm, consumerSecret: e.target.value })
                      }
                      placeholder={
                        mpesaConfig?.hasConsumerSecret
                          ? '•••••••• Encrypted — leave blank to keep'
                          : 'Enter Daraja Consumer Secret'
                      }
                    />
                    {mpesaConfig?.hasConsumerSecret && (
                      <small className="secret-saved-hint">
                        <CheckCircle2 size={12} /> Stored encrypted on server
                      </small>
                    )}
                  </label>

                  <label>
                    Lipa na M-Pesa Passkey {mpesaConfig?.hasPasskey ? '(saved & hidden)' : '*'}
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={mpesaApiForm.passkey}
                      disabled={!mpesaApiUrl || mpesaApiBusy}
                      onChange={(e) =>
                        setMpesaApiForm({ ...mpesaApiForm, passkey: e.target.value })
                      }
                      placeholder={
                        mpesaConfig?.hasPasskey
                          ? '•••••••• Encrypted — leave blank to keep'
                          : 'Enter Lipa na M-Pesa Passkey'
                      }
                    />
                    {mpesaConfig?.hasPasskey && (
                      <small className="secret-saved-hint">
                        <CheckCircle2 size={12} /> Stored encrypted on server
                      </small>
                    )}
                  </label>

                  <label className="wide">
                    Secure Callback URL (auto-managed with secret token)
                    <input
                      readOnly
                      value={
                        mpesaConfig?.callbackUrlPreview ||
                        'Configured automatically once WORKER_PUBLIC_URL is set on Cloudflare Worker'
                      }
                    />
                  </label>

                  <label className="wide checkbox-inline-label">
                    <input
                      type="checkbox"
                      checked={mpesaApiForm.rotateCallbackToken}
                      disabled={!mpesaApiUrl || mpesaApiBusy}
                      onChange={(e) =>
                        setMpesaApiForm({
                          ...mpesaApiForm,
                          rotateCallbackToken: e.target.checked,
                        })
                      }
                    />
                    <span>Rotate secret callback URL token on save</span>
                  </label>
                </div>

                <div className="mpesa-test-box">
                  <label>
                    Optional test phone for KSh 1 STK Push test (leave blank for OAuth check only)
                    <input
                      value={mpesaTestPhone}
                      disabled={!mpesaApiUrl || mpesaApiBusy || !mpesaConfig?.configured}
                      onChange={(e) => setMpesaTestPhone(e.target.value)}
                      placeholder="e.g. 254708374149"
                    />
                  </label>
                  <div className="admin-row-actions">
                    <button
                      className="gold-button icon-btn"
                      disabled={!mpesaApiUrl || mpesaApiBusy}
                      onClick={() => void handleSaveMpesaApiSettings()}
                    >
                      {mpesaApiBusy ? <Loader2 size={14} className="spin" /> : <Save size={14} />}{' '}
                      Save API Settings
                    </button>
                    <button
                      className="outline-button icon-btn"
                      disabled={!mpesaApiUrl || mpesaApiBusy || !mpesaConfig?.configured}
                      onClick={() => void handleTestMpesaConnection()}
                    >
                      {mpesaApiBusy ? (
                        <Loader2 size={14} className="spin" />
                      ) : (
                        <Smartphone size={14} />
                      )}{' '}
                      Test STK Push Connection
                    </button>
                  </div>
                </div>

                {(mpesaTestResult || mpesaConfig?.lastTestAt) && (
                  <div
                    className={`mpesa-test-result ${
                      (mpesaTestResult ? mpesaTestResult.ok : mpesaConfig?.lastTestStatus === 'ok')
                        ? 'ok'
                        : 'failed'
                    }`}
                  >
                    {(mpesaTestResult
                      ? mpesaTestResult.ok
                      : mpesaConfig?.lastTestStatus === 'ok') ? (
                      <CheckCircle2 size={16} />
                    ) : (
                      <AlertTriangle size={16} />
                    )}
                    <div>
                      <strong>
                        {mpesaTestResult
                          ? mpesaTestResult.ok
                            ? mpesaTestResult.message
                            : mpesaTestResult.error
                          : mpesaConfig?.lastTestMessage || 'Last test result recorded'}
                      </strong>
                      {mpesaConfig?.lastTestAt && (
                        <small>Last tested: {new Date(mpesaConfig.lastTestAt).toLocaleString()}</small>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="panel published-catalogue">
                <h3>Manual M-Pesa payment instructions (Fallback)</h3>
                <p className="muted">
                  These payment instructions are displayed publicly when visitors pay manually and
                  submit their M-Pesa transaction code for verification.
                </p>
                <div className="fields">
                  <label>
                    M-Pesa payment method
                    <select
                      value={settingsForm.mpesaType}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          mpesaType: e.target.value as MpesaType,
                        })
                      }
                    >
                      {MPESA_TYPES.map((type) => (
                        <option key={type}>{type}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    {settingsForm.mpesaType === 'Buy Goods (Till)'
                      ? 'Till number'
                      : settingsForm.mpesaType === 'Paybill'
                        ? 'Paybill business number'
                        : 'M-Pesa phone number'}
                    <input
                      value={settingsForm.phoneNumber}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, phoneNumber: e.target.value })
                      }
                      placeholder="e.g. 0741 888 252"
                    />
                  </label>
                  {settingsForm.mpesaType === 'Paybill' && (
                    <label>
                      Account number
                      <input
                        value={settingsForm.paybillAccount}
                        onChange={(e) =>
                          setSettingsForm({ ...settingsForm, paybillAccount: e.target.value })
                        }
                        placeholder="e.g. CBE RESOURCE"
                      />
                    </label>
                  )}
                  <label>
                    Payee / recipient name
                    <input
                      value={settingsForm.payeeName}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, payeeName: e.target.value })
                      }
                    />
                  </label>
                  <label>
                    AI Studio 24-hour pass price (KSh)
                    <input
                      type="number"
                      min={0}
                      value={settingsForm.aiAccessPrice}
                      onChange={(e) =>
                        setSettingsForm({
                          ...settingsForm,
                          aiAccessPrice: Number(e.target.value),
                        })
                      }
                    />
                  </label>
                  <label className="wide">
                    Payment instructions shown to buyers
                    <textarea
                      value={settingsForm.instructions}
                      onChange={(e) =>
                        setSettingsForm({ ...settingsForm, instructions: e.target.value })
                      }
                    />
                  </label>
                </div>
                <button
                  className="gold-button full"
                  disabled={busy}
                  onClick={() => void handleSaveSettings()}
                >
                  Save M-Pesa Settings
                </button>
              </div>
            </>
          )}
        </section>
      </main>

      {editingResource && (
        <div className="modal-shade" onClick={() => setEditingResource(null)}>
          <div className="modal edit-modal" onClick={(e) => e.stopPropagation()}>
            <button
              className="close"
              onClick={() => setEditingResource(null)}
              aria-label="Close edit dialog"
            >
              <X />
            </button>
            <span className="eyebrow">EDIT MATERIAL</span>
            <h2>{editingResource.title}</h2>
            <div className="fields">
              <label className="wide">
                Title
                <input
                  value={editForm.title}
                  onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                />
              </label>
              <label>
                Price (KSh)
                <input
                  type="number"
                  min={1}
                  value={editForm.price}
                  onChange={(e) => setEditForm({ ...editForm, price: e.target.value })}
                />
              </label>
              <label>
                Grade
                <select
                  value={editForm.grade}
                  onChange={(e) => setEditForm({ ...editForm, grade: e.target.value })}
                >
                  {GRADES.map((g) => (
                    <option key={g}>{g}</option>
                  ))}
                </select>
              </label>
              <label>
                Learning area
                <select
                  value={editForm.learningArea}
                  onChange={(e) => setEditForm({ ...editForm, learningArea: e.target.value })}
                >
                  {LEARNING_AREAS.map((area) => (
                    <option key={area}>{area}</option>
                  ))}
                </select>
              </label>
              <label>
                Category
                <select
                  value={editForm.category}
                  onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
                >
                  {CATEGORIES.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="wide">
                Description
                <textarea
                  value={editForm.description}
                  onChange={(e) => setEditForm({ ...editForm, description: e.target.value })}
                />
              </label>
              <label className="wide">
                Replace vault file (optional, max 500 KB)
                <input
                  type="file"
                  onChange={(e) => setEditFile(e.target.files?.[0] || null)}
                />
              </label>
              <label className="wide">
                Or replace protected HTTPS link (optional)
                <input
                  value={editForm.externalUrl}
                  onChange={(e) => setEditForm({ ...editForm, externalUrl: e.target.value })}
                  placeholder="https://..."
                />
              </label>
            </div>
            <button
              className="gold-button full"
              disabled={busy}
              onClick={() => void handleSaveEditResource()}
            >
              Save Changes
            </button>
          </div>
        </div>
      )}
    </div>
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
