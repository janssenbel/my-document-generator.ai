import React, { useState, useEffect } from 'react';
import {
  Printer,
  Plus,
  Trash2,
  Calculator,
  Bookmark,
  FileText,
  FolderOpen,
  Search,
  Moon,
  Sun,
  Eye,
  Edit3,
  Download,
  Settings,
  FileCheck2,
  Building2,
  RotateCcw,
} from 'lucide-react';
import {
  buildDocumentReferenceNo,
  createDocumentFromPreset,
  DEFAULT_PROVIDER_PROFILE,
  formatPHP,
  getLocalISODate,
  isStandardSECReferenceNo,
  SEC_TRANSACTION_PRESETS,
} from './data/secPresets';
import {
  DocumentType,
  LineItem,
  LineItemCategory,
  PaymentTermsPreset,
  ProviderProfile,
  SECDocument,
  SECTransactionCategory,
} from './types/document';
import { calculateDocumentTotals, SECCapitalCalculationResult } from './utils/calculations';
import {
  buildA4VectorPdf,
  GeneratedPdfArtifact,
  triggerPdfFileDownload,
  triggerSafariIframePrint,
} from './utils/pdfExporter';
import { syncAppIdentityToDOM } from './hooks/usePWAInstall';
import { DocumentPreview } from './components/DocumentPreview';
import { SECFeeCalculatorModal } from './components/SECFeeCalculatorModal';
import { ProviderProfileModal } from './components/ProviderProfileModal';
import { PdfExportModal } from './components/PdfExportModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { IssueReceiptModal } from './components/IssueReceiptModal';

const STORAGE_KEY_DOCS = 'lexcorp_sec_saved_docs_v2';
const LEGACY_STORAGE_KEY_DOCS = 'lexcorp_sec_saved_docs_v1';
const STORAGE_KEY_PROVIDER = 'lexcorp_sec_provider_v1';
const STORAGE_KEY_THEME = 'lexcorp_sec_theme_v1';
const STORAGE_KEY_TURNAROUND = 'lexcorp_sec_turnaround_v1';

type EditorTab = 'items' | 'client' | 'checklist' | 'saved';

const DOC_TYPE_OPTIONS: {
  id: DocumentType;
  label: string;
  shortLabel: string;
  prefix: string;
  nextType: DocumentType;
  nextLabel: string;
  helperText: string;
}[] = [
  {
    id: 'quotation',
    label: 'Quotation',
    shortLabel: 'Quotation',
    prefix: 'QTN',
    nextType: 'billing',
    nextLabel: 'Convert to Billing Statement',
    helperText: 'Price proposal & checklist of requirements to send to a client before starting.',
  },
  {
    id: 'billing',
    label: 'Billing Statement',
    shortLabel: 'Billing',
    prefix: 'SOA',
    nextType: 'receipt',
    nextLabel: 'Issue Acknowledgement Receipt',
    helperText: 'Statement of account asking the client to pay the downpayment or balance.',
  },
  {
    id: 'receipt',
    label: 'Acknowledgement Receipt',
    shortLabel: 'Receipt',
    prefix: 'AR',
    nextType: 'quotation',
    nextLabel: 'Start New Quotation',
    helperText: 'Official proof of payment confirming money received from the client.',
  },
];

function computeDownpaymentForPreset(
  preset: PaymentTermsPreset,
  fullFee: number,
  profFee: number,
  reimbFee: number,
  fallbackDownpayment: number
): number {
  if (preset === '50_50' || preset === 'milestone_50_30_20') {
    return Math.round(fullFee * 0.5 * 100) / 100;
  }
  if (preset === '50_prof_100_sec') {
    return Math.round((profFee * 0.5 + reimbFee) * 100) / 100;
  }
  if (preset === '30_70') {
    return Math.round(fullFee * 0.3 * 100) / 100;
  }
  if (preset === '70_30') {
    return Math.round(fullFee * 0.7 * 100) / 100;
  }
  if (preset === '100_upfront') {
    return fullFee;
  }
  return Math.min(fullFee, Math.max(0, fallbackDownpayment));
}

function normalizeCorpName(name?: string): string {
  return (name || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

function dedupeSavedCorporations(docs: SECDocument[]): SECDocument[] {
  const sorted = [...docs].sort((a, b) =>
    (b.updatedAt || '').localeCompare(a.updatedAt || '')
  );
  const seenIds = new Set<string>();
  const seenCorps = new Set<string>();
  const result: SECDocument[] = [];

  for (const item of sorted) {
    if (!item || typeof item !== 'object') continue;
    const corpKey = normalizeCorpName(item.client?.companyName);
    if (seenIds.has(item.id)) continue;
    if (corpKey && seenCorps.has(corpKey)) continue;
    seenIds.add(item.id);
    if (corpKey) seenCorps.add(corpKey);
    result.push(item);
  }
  return result;
}

function upsertSavedCorporation(
  list: SECDocument[],
  incoming: SECDocument
): { nextList: SECDocument[]; savedItem: SECDocument; wasUpdated: boolean } {
  const incomingCorp = normalizeCorpName(incoming.client?.companyName);

  const matchById = list.find((d) => d.id === incoming.id);
  const matchByCorp = incomingCorp
    ? list.find((d) => normalizeCorpName(d.client?.companyName) === incomingCorp)
    : undefined;
  const primaryMatch = matchById || matchByCorp;

  const savedItem: SECDocument = {
    ...incoming,
    id: primaryMatch ? primaryMatch.id : incoming.id,
    updatedAt: new Date().toISOString(),
  };

  if (!primaryMatch) {
    return {
      nextList: [savedItem, ...list],
      savedItem,
      wasUpdated: false,
    };
  }

  let inserted = false;
  const nextList: SECDocument[] = [];
  for (const item of list) {
    const isSameId = item.id === savedItem.id || item.id === incoming.id;
    const isSameCorp =
      Boolean(incomingCorp) && normalizeCorpName(item.client?.companyName) === incomingCorp;

    if (isSameId || isSameCorp) {
      if (!inserted) {
        nextList.push(savedItem);
        inserted = true;
      }
      continue;
    }
    nextList.push(item);
  }

  if (!inserted) {
    nextList.unshift(savedItem);
  }

  return {
    nextList,
    savedItem,
    wasUpdated: true,
  };
}

export default function App() {
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_THEME);
      if (saved === 'dark') return true;
      if (saved === 'light') return false;
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute('content', isDark ? '#07182E' : '#0B2545');
    }
    try {
      localStorage.setItem(STORAGE_KEY_THEME, isDark ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [isDark]);

  const [provider, setProvider] = useState<ProviderProfile>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_PROVIDER);
      if (raw) {
        const parsed = JSON.parse(raw);
        const rawBrand =
          typeof parsed.appBrandName === 'string'
            ? parsed.appBrandName.replace(/^LexCorp\s*/i, '').trim()
            : '';
        return {
          ...DEFAULT_PROVIDER_PROFILE,
          ...parsed,
          appBrandName: rawBrand || DEFAULT_PROVIDER_PROFILE.appBrandName,
        };
      }
      return DEFAULT_PROVIDER_PROFILE;
    } catch {
      return DEFAULT_PROVIDER_PROFILE;
    }
  });

  const [customTurnarounds, setCustomTurnarounds] = useState<
    Partial<Record<SECTransactionCategory, string>>
  >(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_TURNAROUND);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore
    }
    return {};
  });

  const [doc, setDoc] = useState<SECDocument>(() => {
    const initial = createDocumentFromPreset('amendment', 'quotation');
    try {
      const raw = localStorage.getItem(STORAGE_KEY_TURNAROUND);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.amendment === 'string') {
          return { ...initial, processingTimeline: parsed.amendment };
        }
      }
    } catch {
      // ignore
    }
    return initial;
  });

  const [savedDocs, setSavedDocs] = useState<SECDocument[]>(() => {
    try {
      localStorage.removeItem(LEGACY_STORAGE_KEY_DOCS);
      const raw = localStorage.getItem(STORAGE_KEY_DOCS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return dedupeSavedCorporations(parsed);
      }
    } catch {
      // ignore storage error
    }
    return [];
  });

  const [activeTab, setActiveTab] = useState<EditorTab>('items');
  const [mobilePane, setMobilePane] = useState<'edit' | 'preview'>('edit');
  const [isCalcOpen, setIsCalcOpen] = useState(false);
  const [isProviderOpen, setIsProviderOpen] = useState(false);
  const [receiptModalSourceDoc, setReceiptModalSourceDoc] = useState<SECDocument | null>(null);
  const [pdfArtifact, setPdfArtifact] = useState<GeneratedPdfArtifact | null>(null);
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [ledgerFilterType, setLedgerFilterType] = useState<DocumentType | 'all'>('all');

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_PROVIDER, JSON.stringify(provider));
    } catch {
      // ignore
    }
    // Sync Studio Brand Name & Dynamic iPhone Apple Touch Icon to DOM
    syncAppIdentityToDOM(
      provider.appBrandName || 'SEC Studio',
      provider.appIconMonogram || 'SEC'
    );
  }, [provider]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_DOCS, JSON.stringify(savedDocs));
    } catch {
      // ignore
    }
  }, [savedDocs]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_TURNAROUND, JSON.stringify(customTurnarounds));
    } catch {
      // ignore
    }
  }, [customTurnarounds]);

  const showNotice = (msg: string) => {
    setSavedToast(msg);
    setTimeout(() => setSavedToast(null), 2600);
  };

  const totals = calculateDocumentTotals(doc);

  // Generate A4 PDF & open Safari / iPhone compatible Export & Print Modal
  const handleExportOrPrintA4 = () => {
    const generated = buildA4VectorPdf(doc, provider);
    setPdfArtifact(generated);
    triggerPdfFileDownload(generated);
    setIsPdfModalOpen(true);
  };

  const handleDirectSafariPrint = () => {
    triggerSafariIframePrint('a4-printable-sheet');
  };

  const handleIssueReceiptFromModal = (
    receiptDoc: SECDocument,
    _updatedSourceDoc: SECDocument,
    exportPdfNow: boolean
  ) => {
    const { nextList, savedItem } = upsertSavedCorporation(savedDocs, receiptDoc);
    setSavedDocs(nextList);
    setDoc(savedItem);
    showNotice(`Generated Acknowledgement Receipt ${savedItem.referenceNo}`);

    if (exportPdfNow) {
      const generated = buildA4VectorPdf(savedItem, provider);
      setPdfArtifact(generated);
      triggerPdfFileDownload(generated);
      setIsPdfModalOpen(true);
    }
  };

  // Remove a single recorded payment entry when wrongfully selected/issued
  const handleRemovePaymentRecord = (paymentId: string, baseDoc?: SECDocument) => {
    const activeDoc = baseDoc || doc;
    const currentHistory = activeDoc.paymentHistory || [];
    const removedPayment = currentHistory.find((p) => p.id === paymentId);
    const remainingHistory = currentHistory.filter((p) => p.id !== paymentId);

    const activeTotals = calculateDocumentTotals(activeDoc);
    const fullFee = activeTotals.effectiveFullServiceFee;
    const preset = SEC_TRANSACTION_PRESETS[activeDoc.secCategory];

    let nextAmountReceived = 0;
    let nextPreviousPayments = 0;
    let nextIsFullyPaid = false;
    let nextPurpose = `Payment for ${activeDoc.transactionTitle}`;

    if (remainingHistory.length > 0) {
      const lastEntry = remainingHistory[remainingHistory.length - 1];
      const priorSum = remainingHistory
        .slice(0, -1)
        .reduce((sum, p) => sum + (Number(p.amountPaid) || 0), 0);
      nextAmountReceived = Number(lastEntry.amountPaid) || 0;
      nextPreviousPayments = priorSum;
      nextIsFullyPaid = priorSum + nextAmountReceived >= fullFee && fullFee > 0;
      nextPurpose = lastEntry.paymentPurpose || nextPurpose;
    }

    const shouldRevertReceiptType =
      activeDoc.docType === 'receipt' && remainingHistory.length === 0;

    const updatedDoc: SECDocument = {
      ...activeDoc,
      docType: shouldRevertReceiptType ? 'billing' : activeDoc.docType,
      referenceNo: shouldRevertReceiptType
        ? buildDocumentReferenceNo('billing', activeDoc.issueDate, activeDoc.client.companyName)
        : activeDoc.referenceNo,
      notesAndTerms:
        shouldRevertReceiptType && preset?.defaultNotes.billing
          ? [...preset.defaultNotes.billing]
          : activeDoc.notesAndTerms,
      paymentHistory: remainingHistory,
      receiptDetails: {
        ...activeDoc.receiptDetails,
        overrideAutoAmount: true,
        isFullyPaid: nextIsFullyPaid,
        totalContractPrice: fullFee,
        previousPayments: nextPreviousPayments,
        amountReceived: nextAmountReceived,
        paymentPurpose: nextPurpose,
      },
      updatedAt: new Date().toISOString(),
    };

    setDoc(updatedDoc);
    if (receiptModalSourceDoc && receiptModalSourceDoc.id === activeDoc.id) {
      setReceiptModalSourceDoc(updatedDoc);
    }

    setSavedDocs((prev) =>
      prev
        .filter(
          (d) =>
            d.id === updatedDoc.id ||
            !(removedPayment && d.docType === 'receipt' && d.referenceNo === removedPayment.receiptNo)
        )
        .map((d) => (d.id === updatedDoc.id ? updatedDoc : d))
    );

    showNotice(
      removedPayment
        ? `Removed payment ${removedPayment.receiptNo} (${formatPHP(removedPayment.amountPaid)})`
        : 'Removed recorded payment'
    );
  };

  // Remove / Reset payment made when wrongfully selected (either revert Full Payment to Downpayment, or reset paid amount to 0)
  const handleRemoveAllPayments = (
    mode: 'reset_to_zero' | 'revert_full_to_downpayment' = 'reset_to_zero',
    baseDoc?: SECDocument
  ) => {
    const activeDoc = baseDoc || doc;
    const activeTotals = calculateDocumentTotals(activeDoc);
    const fullFee = activeTotals.effectiveFullServiceFee;
    const presetMeta = SEC_TRANSACTION_PRESETS[activeDoc.secCategory];
    const removedReceiptNos = new Set((activeDoc.paymentHistory || []).map((p) => p.receiptNo));
    if (activeDoc.docType === 'receipt' && activeDoc.referenceNo.startsWith('SEC-AR-')) {
      removedReceiptNos.add(activeDoc.referenceNo);
    }

    if (mode === 'revert_full_to_downpayment') {
      const preset =
        activeDoc.receiptDetails.paymentTermsPreset === '100_upfront'
          ? '50_50'
          : activeDoc.receiptDetails.paymentTermsPreset || '50_50';
      const downAmt = computeDownpaymentForPreset(
        preset,
        fullFee,
        activeTotals.profFeeNetReceivable,
        activeTotals.totalReimbursables,
        fullFee * 0.5
      );
      const safeDown =
        downAmt >= fullFee ? Math.round(fullFee * 0.5 * 100) / 100 : downAmt;

      const updatedDoc: SECDocument = {
        ...activeDoc,
        receiptDetails: {
          ...activeDoc.receiptDetails,
          paymentTermsPreset: preset,
          isFullyPaid: false,
          overrideAutoAmount: true,
          totalContractPrice: fullFee,
          previousPayments: 0,
          amountReceived: safeDown,
          paymentPurpose: `Downpayment / Initial Payment for ${activeDoc.transactionTitle}`,
        },
        updatedAt: new Date().toISOString(),
      };

      setDoc(updatedDoc);
      if (receiptModalSourceDoc && receiptModalSourceDoc.id === activeDoc.id) {
        setReceiptModalSourceDoc(updatedDoc);
      }
      setSavedDocs((prev) => prev.map((d) => (d.id === updatedDoc.id ? updatedDoc : d)));
      showNotice('Removed Full Payment status (reverted to Downpayment & Balance)');
      return;
    }

    const shouldRevertReceiptType = activeDoc.docType === 'receipt';

    const updatedDoc: SECDocument = {
      ...activeDoc,
      docType: shouldRevertReceiptType ? 'quotation' : activeDoc.docType,
      referenceNo: shouldRevertReceiptType
        ? buildDocumentReferenceNo('quotation', activeDoc.issueDate, activeDoc.client.companyName)
        : activeDoc.referenceNo,
      notesAndTerms:
        shouldRevertReceiptType && presetMeta?.defaultNotes.quotation
          ? [...presetMeta.defaultNotes.quotation]
          : activeDoc.notesAndTerms,
      paymentHistory: [],
      receiptDetails: {
        ...activeDoc.receiptDetails,
        isFullyPaid: false,
        overrideAutoAmount: true,
        totalContractPrice: fullFee,
        previousPayments: 0,
        amountReceived: 0,
        paymentPurpose: `Payment for ${activeDoc.transactionTitle}`,
      },
      updatedAt: new Date().toISOString(),
    };

    setDoc(updatedDoc);
    if (receiptModalSourceDoc && receiptModalSourceDoc.id === activeDoc.id) {
      setReceiptModalSourceDoc(updatedDoc);
    }
    setSavedDocs((prev) =>
      prev
        .filter(
          (d) =>
            d.id === updatedDoc.id ||
            !(d.docType === 'receipt' && removedReceiptNos.has(d.referenceNo))
        )
        .map((d) => (d.id === updatedDoc.id ? updatedDoc : d))
    );
    showNotice('Removed payment made (Reset to ₱0.00 paid)');
  };

  // Update Corporation Name and auto-sync Reference No. (date MMDD + corp acronym)
  const handleCompanyNameChange = (newCompanyName: string) => {
    setDoc((prev) => {
      const shouldSyncRef =
        !prev.referenceNo.trim() ||
        prev.referenceNo ===
          buildDocumentReferenceNo(prev.docType, prev.issueDate, prev.client.companyName) ||
        isStandardSECReferenceNo(prev.referenceNo);

      return {
        ...prev,
        referenceNo: shouldSyncRef
          ? buildDocumentReferenceNo(prev.docType, prev.issueDate, newCompanyName)
          : prev.referenceNo,
        client: { ...prev.client, companyName: newCompanyName },
      };
    });
  };

  // Update Issue Date and auto-sync Reference No. (date MMDD + corp acronym)
  const handleIssueDateChange = (newIssueDate: string) => {
    setDoc((prev) => {
      const shouldSyncRef =
        !prev.referenceNo.trim() ||
        prev.referenceNo ===
          buildDocumentReferenceNo(prev.docType, prev.issueDate, prev.client.companyName) ||
        isStandardSECReferenceNo(prev.referenceNo);

      return {
        ...prev,
        issueDate: newIssueDate,
        referenceNo: shouldSyncRef
          ? buildDocumentReferenceNo(prev.docType, newIssueDate, prev.client.companyName)
          : prev.referenceNo,
      };
    });
  };

  // Switch between Quotation, Billing Statement, and Acknowledgement Receipt
  const handleSelectDocType = (newType: DocumentType) => {
    const preset = SEC_TRANSACTION_PRESETS[doc.secCategory];

    setDoc((prev) => ({
      ...prev,
      docType: newType,
      referenceNo: buildDocumentReferenceNo(newType, prev.issueDate, prev.client.companyName),
      notesAndTerms:
        preset && preset.defaultNotes[newType]
          ? [...preset.defaultNotes[newType]]
          : prev.notesAndTerms,
      receiptDetails: {
        ...prev.receiptDetails,
        totalContractPrice: totals.effectiveFullServiceFee,
        amountReceived: totals.effectiveDownpayment,
        paymentPurpose:
          prev.receiptDetails.paymentPurpose || `Payment for ${prev.transactionTitle}`,
      },
      updatedAt: new Date().toISOString(),
    }));
  };

  const syncDocWithNewLineItems = (prev: SECDocument, nextLineItems: LineItem[]): SECDocument => {
    const newFullTotal = nextLineItems.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);
    const newProfTotal = nextLineItems
      .filter((i) => i.category === 'professional_fee')
      .reduce((sum, i) => sum + i.quantity * i.unitPrice, 0);
    const newReimbTotal = newFullTotal - newProfTotal;
    const activePreset = prev.receiptDetails.paymentTermsPreset || '50_50';
    const nextDownpayment = prev.receiptDetails.isFullyPaid
      ? newFullTotal
      : computeDownpaymentForPreset(
          activePreset,
          newFullTotal,
          newProfTotal,
          newReimbTotal,
          prev.receiptDetails.amountReceived
        );

    return {
      ...prev,
      lineItems: nextLineItems,
      receiptDetails: {
        ...prev.receiptDetails,
        totalContractPrice: newFullTotal,
        amountReceived: nextDownpayment,
        overrideAutoAmount: true,
      },
      updatedAt: new Date().toISOString(),
    };
  };

  // Apply SEC Transaction Preset from Dropdown List
  const handleSelectSECPreset = (category: SECTransactionCategory) => {
    const preset = SEC_TRANSACTION_PRESETS[category];
    const savedTurnaround = customTurnarounds[category] ?? preset.processingTimeline;
    const newLineItems: LineItem[] = preset.defaultLineItems.map((item, idx) => ({
      ...item,
      id: `item-${category}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    }));

    setDoc((prev) => {
      const synced = syncDocWithNewLineItems(prev, newLineItems);
      return {
        ...synced,
        secCategory: category,
        transactionTitle: preset.transactionTitle,
        secPortalSystem: preset.secPortalSystem,
        processingTimeline: savedTurnaround,
        scopeSummary: preset.scopeSummary,
        requirementsChecklist: [...preset.requirementsChecklist],
        notesAndTerms: [...preset.defaultNotes[prev.docType]],
        receiptDetails: {
          ...synced.receiptDetails,
          paymentPurpose: `Payment for ${preset.transactionTitle}`,
        },
      };
    });
    showNotice(`Loaded ${preset.shortLabel} template`);
  };

  // Start a New Corporation Document (either full New Corporation SEC Registration or clearing client fields for a new corporation)
  const handleStartNewCorporation = (
    mode: 'registration_template' | 'keep_template' = 'registration_template',
    targetTab?: EditorTab
  ) => {
    const today = getLocalISODate();
    const validDate = getLocalISODate(new Date(Date.now() + 30 * 86400000));
    const newRef = buildDocumentReferenceNo(doc.docType, today, '');

    if (mode === 'registration_template') {
      const freshDoc = createDocumentFromPreset('registration', doc.docType);
      const regTurnaround =
        customTurnarounds.registration ?? SEC_TRANSACTION_PRESETS.registration.processingTimeline;
      setDoc({
        ...freshDoc,
        id: `doc-${Date.now()}`,
        referenceNo: newRef,
        issueDate: today,
        validUntilOrDueDate: validDate,
        processingTimeline: regTurnaround,
        client: {
          companyName: '',
          secRegNo: 'For eSPARC Incorporation',
          tin: '',
          address: '',
          attentionTo: '',
          designation: 'Incorporator / Authorized Representative',
          email: '',
        },
        updatedAt: new Date().toISOString(),
      });
      setMobilePane('edit');
      if (targetTab) {
        setActiveTab(targetTab);
      }
      showNotice(`New Corporation Registration ready (${newRef})`);
    } else {
      const fullFee = totals.effectiveFullServiceFee;
      const preset = doc.receiptDetails.paymentTermsPreset || '50_50';
      const nextDown = computeDownpaymentForPreset(
        preset,
        fullFee,
        totals.profFeeNetReceivable,
        totals.totalReimbursables,
        fullFee * 0.5
      );
      setDoc((prev) => ({
        ...prev,
        id: `doc-${Date.now()}`,
        referenceNo: newRef,
        issueDate: today,
        validUntilOrDueDate: validDate,
        client: {
          companyName: '',
          secRegNo: prev.secCategory === 'registration' ? 'For eSPARC Incorporation' : '',
          tin: '',
          address: '',
          attentionTo: '',
          designation: '',
          email: '',
        },
        receiptDetails: {
          ...prev.receiptDetails,
          isFullyPaid: preset === '100_upfront',
          previousPayments: 0,
          amountReceived: nextDown,
        },
        paymentHistory: [],
        updatedAt: new Date().toISOString(),
      }));
      setMobilePane('edit');
      if (targetTab) {
        setActiveTab(targetTab);
      }
      showNotice(`Cleared Client Details for New Corporation (${newRef})`);
    }
  };

  const handleSaveToLedger = () => {
    const { nextList, savedItem, wasUpdated } = upsertSavedCorporation(savedDocs, doc);
    setDoc(savedItem);
    setSavedDocs(nextList);
    showNotice(
      wasUpdated
        ? `Updated ${savedItem.client.companyName || savedItem.referenceNo} in Corporation`
        : `Saved ${savedItem.referenceNo} to Corporation`
    );
  };

  const handleAddLineItem = (category: LineItemCategory) => {
    const defaultTitles: Record<LineItemCategory, string> = {
      professional_fee: 'SEC Corporate Assistance & Secretarial Fee',
      sec_statutory_fee: 'SEC Statutory Filing Fee & Legal Research Fee (LRF)',
      bir_tax_dst: 'BIR Documentary Stamp Tax (DST — BIR Form 2000)',
      out_of_pocket: 'Notarial, Certification & Dossier Transmittal Expenses',
    };
    const newItem: LineItem = {
      id: `item-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      description: defaultTitles[category],
      subtext: '',
      category,
      quantity: 1,
      unitPrice: category === 'professional_fee' ? 10000 : 1500,
    };
    setDoc((prev) => syncDocWithNewLineItems(prev, [...prev.lineItems, newItem]));
  };

  const handleUpdateLineItem = (id: string, patch: Partial<LineItem>) => {
    setDoc((prev) =>
      syncDocWithNewLineItems(
        prev,
        prev.lineItems.map((item) => (item.id === id ? { ...item, ...patch } : item))
      )
    );
  };

  const handleRemoveLineItem = (id: string) => {
    setDoc((prev) =>
      syncDocWithNewLineItems(
        prev,
        prev.lineItems.filter((item) => item.id !== id)
      )
    );
  };

  const handleApplyCalculatorResult = (
    res: SECCapitalCalculationResult,
    mode: 'registration' | 'increase_acs'
  ) => {
    const keptProfessionalAndOop = doc.lineItems.filter(
      (i) => i.category === 'professional_fee' || i.category === 'out_of_pocket'
    );

    const computedStatutoryItems: LineItem[] =
      mode === 'registration'
        ? [
            {
              id: `calc-name-${Date.now()}`,
              description: 'SEC Corporate Name Reservation Fee',
              subtext: '30-day corporate name reservation via SEC eSPARC',
              category: 'sec_statutory_fee',
              quantity: 1,
              unitPrice: res.nameReservationFee,
            },
            {
              id: `calc-aoi-${Date.now()}`,
              description: `SEC Filing Fee — Articles of Incorporation & By-Laws (ACS: ${formatPHP(res.authorizedCapitalOrIncrease)})`,
              subtext: `Computed at 1/5 of 1% of Authorized Capital Stock (${formatPHP(res.aoiFilingFee)}) + ₱1,000 By-Laws + ₱470 STB`,
              category: 'sec_statutory_fee',
              quantity: 1,
              unitPrice: res.aoiFilingFee + res.bylawsOrAmendedFee + res.stbFee,
            },
            {
              id: `calc-lrf-${Date.now()}`,
              description: 'SEC Legal Research Fee (LRF — 1% of Filing Fee)',
              subtext: 'Mandatory 1% UP Law Center Legal Research Fund fee (min. ₱20.00)',
              category: 'sec_statutory_fee',
              quantity: 1,
              unitPrice: res.lrfFee,
            },
            ...(res.includeBirDst
              ? [
                  {
                    id: `calc-dst-${Date.now()}`,
                    description: `BIR Documentary Stamp Tax on Subscribed Capital (${formatPHP(res.subscribedCapital)})`,
                    subtext:
                      'Computed at ₱2.00 per ₱200.00 (1.0%) of Subscribed Capital Stock + ₱30 stamp',
                    category: 'bir_tax_dst' as const,
                    quantity: 1,
                    unitPrice: res.birDstFee,
                  },
                ]
              : []),
          ]
        : [
            {
              id: `calc-inc-${Date.now()}`,
              description: `SEC Filing Fee — Increase of Authorized Capital Stock (Increase: ${formatPHP(res.authorizedCapitalOrIncrease)})`,
              subtext: `Computed at 1/5 of 1% of Capital Increase (${formatPHP(res.aoiFilingFee)}) + ₱2,000 Amended AOI`,
              category: 'sec_statutory_fee',
              quantity: 1,
              unitPrice: res.totalSecFilingFee,
            },
            {
              id: `calc-lrf-${Date.now()}`,
              description: 'SEC Legal Research Fee (LRF — 1% of SEC Filing Fee)',
              subtext: 'Mandatory 1% UP Law Center Legal Research Fund fee',
              category: 'sec_statutory_fee',
              quantity: 1,
              unitPrice: res.lrfFee,
            },
            ...(res.includeBirDst
              ? [
                  {
                    id: `calc-dst-${Date.now()}`,
                    description: `BIR Documentary Stamp Tax on New Subscriptions (${formatPHP(res.subscribedCapital)})`,
                    subtext:
                      'Computed at ₱2.00 per ₱200.00 (1.0%) of newly subscribed shares under BIR Form 2000',
                    category: 'bir_tax_dst' as const,
                    quantity: 1,
                    unitPrice: res.birDstFee,
                  },
                ]
              : []),
          ];

    setDoc((prev) =>
      syncDocWithNewLineItems(prev, [...keptProfessionalAndOop, ...computedStatutoryItems])
    );
    showNotice(
      res.includeBirDst
        ? 'Applied statutory SEC & BIR DST capital fees'
        : 'Applied statutory SEC capital fees'
    );
  };

  const filteredLedger = savedDocs.filter((item) => {
    const matchesType = ledgerFilterType === 'all' || item.docType === ledgerFilterType;
    const q = ledgerSearch.trim().toLowerCase();
    const matchesQuery =
      !q ||
      item.client.companyName.toLowerCase().includes(q) ||
      item.referenceNo.toLowerCase().includes(q) ||
      item.transactionTitle.toLowerCase().includes(q);
    return matchesType && matchesQuery;
  });

  const inputBaseClass =
    'w-full min-h-[44px] sm:min-h-[38px] px-3.5 py-2 bg-white dark:bg-[#081526] border border-[#0B2545]/20 dark:border-[#C59B27]/25 text-slate-900 dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#0B2545] dark:focus:border-[#E5B842] focus:ring-2 focus:ring-[#C59B27]/25 transition-all';

  const textareaBaseClass =
    'w-full min-h-[84px] px-3.5 py-2.5 bg-white dark:bg-[#081526] border border-[#0B2545]/20 dark:border-[#C59B27]/25 text-slate-900 dark:text-slate-100 rounded-xl leading-relaxed focus:outline-none focus:border-[#0B2545] dark:focus:border-[#E5B842] focus:ring-2 focus:ring-[#C59B27]/25 transition-all';

  const secondaryActionBtnClass =
    'min-h-[38px] sm:min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-[#0B2545]/15 dark:border-[#C59B27]/25 bg-white dark:bg-[#0F243C] hover:border-[#C59B27] hover:bg-[#0B2545]/[0.03] dark:hover:bg-[#133E7C]/40 text-[#0B2545] dark:text-slate-100 rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0';

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6F9] dark:bg-[#06101E] text-slate-900 dark:text-slate-100 pb-24 lg:pb-8">
      {/* Top Bar Contract: Strictly 3 zones separated by gap-8 — SEC Philippines Sovereign Navy & Seal Gold Motif */}
      <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-4 sm:gap-8 px-3.5 sm:px-6 py-2.5 sm:py-3 bg-[#0B2545] dark:bg-[#07182E] border-b-2 border-[#C59B27] text-white pt-safe">
        {/* Zone 1: Brand Icon (White Printer on Pink Background) + Studio Title */}
        <a
          href="#studio-settings"
          onClick={(e) => {
            e.preventDefault();
            setIsProviderOpen(true);
          }}
          title="Click to edit Studio Brand Name & Settings"
          className="inline-flex items-center gap-2.5 font-display text-sm sm:text-base font-bold tracking-tight text-white hover:text-[#E5B842] transition-colors min-w-0 max-w-[230px] sm:max-w-none"
        >
          <svg
            viewBox="0 0 180 180"
            aria-hidden="true"
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl shadow-xs shrink-0"
          >
            <defs>
              <linearGradient id="headerPinkBg" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#EC4899" />
                <stop offset="100%" stopColor="#DB2777" />
              </linearGradient>
            </defs>
            <rect width="180" height="180" fill="url(#headerPinkBg)" />
            <rect x="54" y="26" width="72" height="25" rx="6" fill="#FFFFFF" />
            <rect x="28" y="56" width="124" height="64" rx="16" fill="#FFFFFF" />
            <circle cx="130" cy="76" r="5.5" fill="#DB2777" />
            <circle cx="114" cy="76" r="4" fill="#F472B6" />
            <rect x="48" y="98" width="84" height="26" rx="6" fill="#DB2777" />
            <rect x="54" y="104" width="72" height="48" rx="6" fill="#FFFFFF" />
            <rect x="66" y="118" width="48" height="5.5" rx="2.75" fill="#EC4899" />
            <rect x="66" y="131" width="34" height="5.5" rx="2.75" fill="#EC4899" />
          </svg>
          <span className="truncate">
            {(provider.appBrandName || 'SEC Studio').replace(/^LexCorp\s*/i, '').trim() ||
              'SEC Studio'}
          </span>
        </a>

        {/* Zone 2: 4 concise single-line navigation links */}
        <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-200">
          <button
            type="button"
            onClick={() => {
              setActiveTab('items');
              setMobilePane('edit');
            }}
            className={`hover:text-[#E5B842] transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'items'
                ? 'text-[#E5B842] font-semibold underline decoration-[#C59B27] decoration-2 underline-offset-4'
                : ''
            }`}
          >
            Document Builder
          </button>
          <button
            type="button"
            onClick={() => setIsCalcOpen(true)}
            className="hover:text-[#E5B842] transition-colors whitespace-nowrap shrink-0"
          >
            SEC Fee Calculator
          </button>
          <button
            type="button"
            onClick={() => setIsProviderOpen(true)}
            className="hover:text-[#E5B842] transition-colors whitespace-nowrap shrink-0"
          >
            Studio Settings
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('saved');
              setMobilePane('edit');
            }}
            className={`hover:text-[#E5B842] transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'saved'
                ? 'text-[#E5B842] font-semibold underline decoration-[#C59B27] decoration-2 underline-offset-4'
                : ''
            }`}
          >
            Corporation ({savedDocs.length})
          </button>
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={handleExportOrPrintA4}
            className="min-h-[38px] sm:min-h-[40px] inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs font-bold text-[#07182E] bg-[#C59B27] hover:bg-[#E5B842] rounded-xl shadow-xs transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="sm:hidden">Export A4 PDF</span>
            <span className="hidden sm:inline">Print / Export A4 PDF</span>
          </button>
        </div>
      </header>

      {/* Workspace Control Bar (Clean & Simple SEC Philippines Navy & Gold Motif) */}
      <div className="no-print bg-white dark:bg-[#0B192C] border-b border-[#0B2545]/15 dark:border-[#C59B27]/20 px-3 sm:px-6 py-2.5">
        <div className="max-w-[1440px] mx-auto flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          {/* Document Type Segmented Switcher */}
          <div className="grid grid-cols-3 sm:flex items-center gap-1 p-1 bg-[#0B2545]/[0.06] dark:bg-[#071526] border border-[#0B2545]/15 dark:border-[#C59B27]/25 rounded-xl w-full sm:w-auto">
            {DOC_TYPE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleSelectDocType(opt.id)}
                className={`min-h-[36px] sm:min-h-[32px] px-2 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 ${
                  doc.docType === opt.id
                    ? 'bg-[#0B2545] dark:bg-[#C59B27] text-white dark:text-[#07182E] border border-[#C59B27] shadow-xs'
                    : 'text-slate-700 dark:text-slate-300 hover:text-[#0B2545] dark:hover:text-[#E5B842]'
                }`}
              >
                <span className="sm:hidden">{opt.shortLabel}</span>
                <span className="hidden sm:inline">{opt.label}</span>
              </button>
            ))}
          </div>

          {/* Right Toolbar: Clean Essential Actions */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5 sm:flex-wrap sm:justify-end">
            {savedToast && (
              <span className="text-xs font-semibold text-[#0B2545] dark:text-[#E5B842] px-2.5 py-1 bg-[#C59B27]/20 border border-[#C59B27]/50 rounded-lg whitespace-nowrap shrink-0">
                {savedToast}
              </span>
            )}

            {/* + New Corporation Button */}
            <button
              type="button"
              onClick={() => handleStartNewCorporation('registration_template', 'items')}
              className="min-h-[36px] sm:min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold border border-[#C59B27] bg-[#0B2545] hover:bg-[#133E7C] text-white rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0"
            >
              <Building2 className="w-3.5 h-3.5 text-[#E5B842]" />
              <span>+ New Corporation</span>
            </button>

            <button
              type="button"
              onClick={() => setReceiptModalSourceDoc(doc)}
              className="min-h-[36px] sm:min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold border border-[#C59B27] bg-[#C59B27] hover:bg-[#E5B842] text-[#07182E] rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0"
            >
              <FileCheck2 className="w-3.5 h-3.5" />
              <span>Issue Receipt</span>
            </button>

            <button
              type="button"
              onClick={handleSaveToLedger}
              className={secondaryActionBtnClass}
            >
              <Bookmark className="w-3.5 h-3.5 text-[#C59B27]" />
              <span>Save</span>
            </button>

            <button
              type="button"
              onClick={handleDirectSafariPrint}
              className={secondaryActionBtnClass}
            >
              <Printer className="w-3.5 h-3.5 text-[#C59B27]" />
              <span>Print</span>
            </button>

            {/* In-App PWA / iPhone Home Screen Icon Button */}
            <PWAInstallButton
              appBrandName={(provider.appBrandName || 'SEC Studio').replace(/^LexCorp\s*/i, '').trim() || 'SEC Studio'}
              appIconMonogram={provider.appIconMonogram || 'SEC'}
              onOpenSettings={() => setIsProviderOpen(true)}
            />

            {/* Dark Mode Toggle */}
            <button
              type="button"
              onClick={() => setIsDark((prev) => !prev)}
              className={secondaryActionBtnClass}
              aria-label="Toggle dark mode"
            >
              {isDark ? (
                <Sun className="w-3.5 h-3.5 text-[#E5B842]" />
              ) : (
                <Moon className="w-3.5 h-3.5 text-[#0B2545]" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile-Only View Switcher Banner (Edit Form vs. Live A4 Sheet) */}
      <div className="no-print lg:hidden px-3 sm:px-4 pt-3">
        <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#0B2545]/10 dark:bg-[#0B192C] border border-[#0B2545]/15 dark:border-[#C59B27]/25 rounded-xl">
          <button
            type="button"
            onClick={() => setMobilePane('edit')}
            className={`min-h-[42px] flex items-center justify-center gap-1.5 px-2 text-xs font-semibold rounded-lg transition-all ${
              mobilePane === 'edit'
                ? 'bg-[#0B2545] dark:bg-[#C59B27] text-white dark:text-[#07182E] border border-[#C59B27] shadow-xs'
                : 'text-slate-700 dark:text-slate-300'
            }`}
          >
            <Edit3 className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Edit Form</span>
          </button>
          <button
            type="button"
            onClick={() => setMobilePane('preview')}
            className={`min-h-[42px] flex items-center justify-center gap-1.5 px-2 text-xs font-semibold rounded-lg transition-all ${
              mobilePane === 'preview'
                ? 'bg-[#0B2545] dark:bg-[#C59B27] text-white dark:text-[#07182E] border border-[#C59B27] shadow-xs'
                : 'text-slate-700 dark:text-slate-300'
            }`}
          >
            <Eye className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">A4 Preview ({formatPHP(totals.fullNetPayable)})</span>
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <main
        id="workspace"
        className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 py-3.5 sm:py-6 grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start"
      >
        {/* Left Column: Simple & Direct Editor (5 Cols on Desktop) */}
        <section
          className={`no-print lg:col-span-5 bg-white dark:bg-[#0B192C] border border-[#0B2545]/15 dark:border-[#C59B27]/25 shadow-xs rounded-2xl overflow-hidden flex flex-col ${
            mobilePane === 'preview' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* SEC Service Template Dropdown Selector */}
          <div className="p-3.5 sm:p-4 border-b border-[#0B2545]/15 dark:border-[#C59B27]/25 bg-[#0B2545]/[0.04] dark:bg-[#071526]">
            <div className="flex items-center justify-between gap-2 mb-2">
              <label
                htmlFor="sec-transaction-template-select"
                className="text-xs font-bold text-[#0B2545] dark:text-[#E5B842]"
              >
                SEC Service Template
              </label>
              <button
                type="button"
                onClick={() => setIsCalcOpen(true)}
                className="min-h-[30px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#0B2545] dark:bg-[#133E7C] border border-[#C59B27]/60 rounded-lg text-white hover:bg-[#133E7C] transition-colors whitespace-nowrap shrink-0"
              >
                <Calculator className="w-3.5 h-3.5 text-[#E5B842]" />
                <span>SEC Fee Calculator</span>
              </button>
            </div>
            <select
              id="sec-transaction-template-select"
              value={doc.secCategory}
              onChange={(e) =>
                handleSelectSECPreset(e.target.value as SECTransactionCategory)
              }
              className="w-full min-h-[42px] px-3.5 py-2 text-xs font-semibold bg-white dark:bg-[#081526] border border-[#0B2545]/25 dark:border-[#C59B27]/35 text-[#0B2545] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#0B2545] dark:focus:border-[#E5B842] focus:ring-2 focus:ring-[#C59B27]/25 transition-all"
            >
              {(Object.keys(SEC_TRANSACTION_PRESETS) as SECTransactionCategory[]).map(
                (catKey) => {
                  const preset = SEC_TRANSACTION_PRESETS[catKey];
                  return (
                    <option key={catKey} value={catKey}>
                      {preset.shortLabel} — {preset.transactionTitle}
                    </option>
                  );
                }
              )}
            </select>
          </div>

          {/* Editor Navigation Tabs — Bordered & Highlighted in SEC Royal Navy & Seal Gold */}
          <div
            role="tablist"
            aria-label="Document Builder Sections"
            className="flex flex-wrap items-center gap-1.5 p-2.5 sm:p-3 border-b border-[#0B2545]/15 dark:border-[#C59B27]/25 bg-[#0B2545]/[0.06] dark:bg-[#061222]"
          >
            {[
              { id: 'items', label: '1. Fees & Scope' },
              { id: 'client', label: '2. Client & Dates' },
              { id: 'checklist', label: '3. Checklist & Notes' },
              { id: 'saved', label: `4. Corporation (${savedDocs.length})` },
            ].map((tab) => {
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setActiveTab(tab.id as EditorTab)}
                  className={`flex-1 sm:flex-initial min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-xl border transition-all whitespace-nowrap text-center justify-center inline-flex items-center ${
                    isSelected
                      ? 'bg-[#0B2545] dark:bg-[#C59B27] text-white dark:text-[#07182E] border-[#C59B27] shadow-sm ring-2 ring-[#C59B27]/35'
                      : 'bg-white dark:bg-[#0B192C] text-slate-700 dark:text-slate-200 border-[#0B2545]/20 dark:border-[#C59B27]/25 hover:border-[#C59B27] hover:bg-[#0B2545]/[0.03] dark:hover:bg-[#133E7C]/30 hover:text-[#0B2545] dark:hover:text-[#E5B842]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Editor Tab Body */}
          <div className="p-3.5 sm:p-5 space-y-4 text-xs">
            {/* TAB 1: FEES & SCOPE */}
            {activeTab === 'items' && (
              <div className="space-y-4">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="font-semibold text-[#0B2545] dark:text-slate-200">
                      Client / Corporation Name
                    </label>
                    <button
                      type="button"
                      onClick={() => handleStartNewCorporation('keep_template')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#0B2545] dark:text-[#E5B842] bg-[#C59B27]/20 hover:bg-[#C59B27]/35 border border-[#C59B27]/60 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Plus className="w-3 h-3" />
                      <span>New Corporation</span>
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    value={doc.client.companyName}
                    onChange={(e) => handleCompanyNameChange(e.target.value)}
                    placeholder="Enter Corporate Name or Proposed Company Name..."
                    className={textareaBaseClass}
                  />
                </div>

                <div>
                  <label className="block font-semibold text-[#0B2545] dark:text-slate-200 mb-1.5">
                    SEC Service / Transaction Title
                  </label>
                  <textarea
                    rows={3}
                    value={doc.transactionTitle}
                    onChange={(e) => setDoc({ ...doc, transactionTitle: e.target.value })}
                    className={textareaBaseClass}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="font-semibold text-[#0B2545] dark:text-slate-200">
                      Turnaround Time (Estimated Processing Timeline)
                    </label>
                    {customTurnarounds[doc.secCategory] !== undefined &&
                      doc.processingTimeline !==
                        SEC_TRANSACTION_PRESETS[doc.secCategory].processingTimeline && (
                        <button
                          type="button"
                          onClick={() => {
                            const defaultVal =
                              SEC_TRANSACTION_PRESETS[doc.secCategory].processingTimeline;
                            setDoc({ ...doc, processingTimeline: defaultVal });
                            setCustomTurnarounds((prev) => {
                              const next = { ...prev };
                              delete next[doc.secCategory];
                              return next;
                            });
                            showNotice('Reset turnaround time to template default');
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-[#0B2545] dark:text-[#E5B842] bg-[#C59B27]/20 hover:bg-[#C59B27]/35 border border-[#C59B27]/60 rounded-lg transition-colors whitespace-nowrap"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Reset Default</span>
                        </button>
                      )}
                  </div>
                  <textarea
                    rows={3}
                    value={doc.processingTimeline}
                    onChange={(e) => {
                      const val = e.target.value;
                      setDoc({ ...doc, processingTimeline: val });
                      setCustomTurnarounds((prev) => ({
                        ...prev,
                        [doc.secCategory]: val,
                      }));
                    }}
                    placeholder="e.g., 7 to 12 Working Days upon complete signatory execution..."
                    className={textareaBaseClass}
                  />
                </div>

                <div>
                  <label className="block font-semibold text-[#0B2545] dark:text-slate-200 mb-1.5">
                    Scope of Service Summary
                  </label>
                  <textarea
                    rows={3}
                    value={doc.scopeSummary}
                    onChange={(e) => setDoc({ ...doc, scopeSummary: e.target.value })}
                    className={textareaBaseClass}
                  />
                </div>

                {/* Line Items List */}
                <div className="pt-3 border-t border-[#0B2545]/15 dark:border-[#C59B27]/20">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <span className="font-bold text-[#0B2545] dark:text-[#E5B842]">
                      Fee Breakdown ({doc.lineItems.length})
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleAddLineItem('professional_fee')}
                        className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#0B2545] dark:bg-[#C59B27] text-white dark:text-[#07182E] border border-[#C59B27] rounded-lg hover:bg-[#133E7C] dark:hover:bg-[#E5B842] transition-colors"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Our Fee</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAddLineItem('sec_statutory_fee')}
                        className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-[#0B2545]/20 dark:border-[#C59B27]/30 bg-white dark:bg-[#0F243C] hover:border-[#C59B27] text-[#0B2545] dark:text-slate-100 rounded-lg transition-colors"
                      >
                        <Plus className="w-3 h-3 text-[#C59B27]" />
                        <span>SEC Fee</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAddLineItem('out_of_pocket')}
                        className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-[#0B2545]/20 dark:border-[#C59B27]/30 bg-white dark:bg-[#0F243C] hover:border-[#C59B27] text-[#0B2545] dark:text-slate-100 rounded-lg transition-colors"
                      >
                        <Plus className="w-3 h-3 text-[#C59B27]" />
                        <span>Other</span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {doc.lineItems.map((item, idx) => (
                      <div
                        key={item.id}
                        className="p-3.5 border border-[#0B2545]/15 dark:border-[#C59B27]/25 bg-[#0B2545]/[0.02] dark:bg-[#071526] rounded-xl space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#0B2545] text-[#E5B842] font-mono text-[11px] font-bold shrink-0">
                            #{idx + 1}
                          </span>
                          <select
                            value={item.category}
                            onChange={(e) =>
                              handleUpdateLineItem(item.id, {
                                category: e.target.value as LineItemCategory,
                              })
                            }
                            className="flex-1 min-h-[34px] px-2.5 py-1 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-white/10 text-slate-800 dark:text-slate-200 rounded-lg focus:outline-none focus:border-slate-900"
                          >
                            <option value="professional_fee">Our Service / Assistance Fee</option>
                            <option value="sec_statutory_fee">SEC Filing Fee / LRF</option>
                            <option value="bir_tax_dst">BIR Documentary Stamp Tax</option>
                            <option value="out_of_pocket">Out-of-Pocket / Notarial</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => handleRemoveLineItem(item.id)}
                            className="min-h-[34px] min-w-[34px] flex items-center justify-center text-slate-400 hover:text-rose-600 transition-colors shrink-0"
                            title="Remove fee item"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        <textarea
                          rows={3}
                          value={item.description}
                          onChange={(e) =>
                            handleUpdateLineItem(item.id, { description: e.target.value })
                          }
                          placeholder="Fee description..."
                          className={`${textareaBaseClass} font-medium`}
                        />

                        <div className="flex items-center justify-between gap-3">
                          <label className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                            Amount (PHP)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step={100}
                            value={item.unitPrice}
                            onChange={(e) =>
                              handleUpdateLineItem(item.id, {
                                quantity: 1,
                                unitPrice: Math.max(0, Number(e.target.value)),
                              })
                            }
                            className="w-44 min-h-[38px] px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-white/10 font-mono font-bold text-right text-slate-900 dark:text-slate-100 rounded-xl tabular-nums focus:outline-none focus:border-slate-900"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: CLIENT & DATES */}
            {activeTab === 'client' && (
              <div className="space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-[#0B2545] dark:text-[#E5B842]">
                    Client Corporation Details
                  </span>
                  <button
                    type="button"
                    onClick={() => handleStartNewCorporation('keep_template', 'client')}
                    className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-[#C59B27] bg-[#C59B27]/15 text-[#0B2545] dark:text-[#E5B842] rounded-lg hover:bg-[#C59B27] hover:text-[#07182E] transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Clear for New Corp</span>
                  </button>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Corporate Name / Proposed Company Name
                  </label>
                  <textarea
                    rows={3}
                    value={doc.client.companyName}
                    onChange={(e) => handleCompanyNameChange(e.target.value)}
                    placeholder="Enter Corporate Name..."
                    className={textareaBaseClass}
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Company Address
                  </label>
                  <textarea
                    rows={3}
                    value={doc.client.address}
                    onChange={(e) =>
                      setDoc({
                        ...doc,
                        client: { ...doc.client, address: e.target.value },
                      })
                    }
                    placeholder="Principal Office Address..."
                    className={textareaBaseClass}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Contact Person (Attention To)
                    </label>
                    <textarea
                      rows={3}
                      value={doc.client.attentionTo}
                      onChange={(e) =>
                        setDoc({
                          ...doc,
                          client: { ...doc.client, attentionTo: e.target.value },
                        })
                      }
                      placeholder="Representative Name"
                      className={textareaBaseClass}
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Position / Title
                    </label>
                    <textarea
                      rows={3}
                      value={doc.client.designation}
                      onChange={(e) =>
                        setDoc({
                          ...doc,
                          client: { ...doc.client, designation: e.target.value },
                        })
                      }
                      placeholder="e.g., President / Corporate Secretary"
                      className={textareaBaseClass}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      SEC Registration No.
                    </label>
                    <textarea
                      rows={3}
                      value={doc.client.secRegNo}
                      onChange={(e) =>
                        setDoc({
                          ...doc,
                          client: { ...doc.client, secRegNo: e.target.value },
                        })
                      }
                      placeholder="CS201948219 or For Registration"
                      className={`${textareaBaseClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Company TIN
                    </label>
                    <textarea
                      rows={3}
                      value={doc.client.tin}
                      onChange={(e) =>
                        setDoc({
                          ...doc,
                          client: { ...doc.client, tin: e.target.value },
                        })
                      }
                      placeholder="000-000-000-000"
                      className={`${textareaBaseClass} font-mono`}
                    />
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-200/70 dark:border-white/[0.08] grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Date Issued
                    </label>
                    <input
                      type="date"
                      value={doc.issueDate}
                      onChange={(e) => handleIssueDateChange(e.target.value)}
                      className={`${inputBaseClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Valid Until / Due Date
                    </label>
                    <input
                      type="date"
                      value={doc.validUntilOrDueDate}
                      onChange={(e) => setDoc({ ...doc, validUntilOrDueDate: e.target.value })}
                      className={`${inputBaseClass} font-mono`}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="font-semibold text-slate-700 dark:text-slate-300">
                      Reference No.
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setDoc((prev) => ({
                          ...prev,
                          referenceNo: buildDocumentReferenceNo(
                            prev.docType,
                            prev.issueDate,
                            prev.client.companyName
                          ),
                        }))
                      }
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-[#0B2545] dark:text-[#E5B842] bg-[#C59B27]/20 hover:bg-[#C59B27]/35 border border-[#C59B27]/60 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Auto-Format</span>
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    value={doc.referenceNo}
                    onChange={(e) => setDoc({ ...doc, referenceNo: e.target.value })}
                    className={`${textareaBaseClass} font-mono`}
                  />
                </div>
              </div>
            )}

            {/* TAB 3: REQUIREMENTS CHECKLIST & NOTES */}
            {activeTab === 'checklist' && (
              <div className="space-y-5">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <span className="font-bold text-[#0B2545] dark:text-[#E5B842]">
                      Documentary Requirements ({doc.requirementsChecklist.length})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setDoc({
                          ...doc,
                          requirementsChecklist: [
                            ...doc.requirementsChecklist,
                            'Signed Secretary’s Certificate / Board Resolution',
                          ],
                        })
                      }
                      className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#0B2545] dark:bg-[#C59B27] text-white dark:text-[#07182E] border border-[#C59B27] rounded-lg hover:bg-[#133E7C] transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {doc.requirementsChecklist.map((req, idx) => (
                      <div key={idx} className="flex items-start gap-2">
                        <textarea
                          rows={3}
                          value={req}
                          onChange={(e) => {
                            const updated = [...doc.requirementsChecklist];
                            updated[idx] = e.target.value;
                            setDoc({ ...doc, requirementsChecklist: updated });
                          }}
                          className={textareaBaseClass}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setDoc({
                              ...doc,
                              requirementsChecklist: doc.requirementsChecklist.filter(
                                (_, i) => i !== idx
                              ),
                            })
                          }
                          className="min-h-[36px] min-w-[36px] mt-1 flex items-center justify-center text-slate-400 hover:text-rose-600 transition-colors shrink-0"
                          title="Remove requirement"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="pt-4 border-t border-[#0B2545]/15 dark:border-[#C59B27]/20">
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <span className="font-bold text-[#0B2545] dark:text-[#E5B842]">
                      Notes & Terms ({doc.notesAndTerms.length})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setDoc({
                          ...doc,
                          notesAndTerms: [
                            ...doc.notesAndTerms,
                            'All statutory SEC filing fees are subject to actual SEC Payment Assessment Form (PAF) verification.',
                          ],
                        })
                      }
                      className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#0B2545] dark:bg-[#C59B27] text-white dark:text-[#07182E] border border-[#C59B27] rounded-lg hover:bg-[#133E7C] transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add
                    </button>
                  </div>

                  {doc.notesAndTerms.length === 0 ? (
                    <div className="p-3 border border-dashed border-[#0B2545]/20 dark:border-[#C59B27]/25 rounded-xl text-[11px] text-slate-500 dark:text-slate-400">
                      No notes or terms by default. Tap <strong>+ Add</strong> to add a note.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {doc.notesAndTerms.map((note, idx) => (
                        <div key={idx} className="flex items-start gap-2">
                          <textarea
                            rows={3}
                            value={note}
                            onChange={(e) => {
                              const updated = [...doc.notesAndTerms];
                              updated[idx] = e.target.value;
                              setDoc({ ...doc, notesAndTerms: updated });
                            }}
                            className={textareaBaseClass}
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setDoc({
                                ...doc,
                                notesAndTerms: doc.notesAndTerms.filter((_, i) => i !== idx),
                              })
                            }
                            className="min-h-[36px] min-w-[36px] mt-1 flex items-center justify-center text-slate-400 hover:text-rose-600 transition-colors shrink-0"
                            title="Remove note"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 5: SAVED CORPORATIONS */}
            {activeTab === 'saved' && (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5 sm:top-3" />
                    <input
                      type="text"
                      value={ledgerSearch}
                      onChange={(e) => setLedgerSearch(e.target.value)}
                      placeholder="Search corporation, ref no., or SEC service..."
                      className={`${inputBaseClass} pl-9`}
                    />
                  </div>
                  <select
                    value={ledgerFilterType}
                    onChange={(e) => setLedgerFilterType(e.target.value as DocumentType | 'all')}
                    className="min-h-[44px] sm:min-h-[38px] px-3 py-1.5 bg-white dark:bg-[#081526] border border-[#0B2545]/20 dark:border-[#C59B27]/25 text-slate-800 dark:text-slate-200 rounded-xl"
                  >
                    <option value="all">All Types</option>
                    <option value="quotation">Quotations</option>
                    <option value="billing">Billing Statements</option>
                    <option value="receipt">Acknowledgement Receipts</option>
                  </select>
                </div>

                {filteredLedger.length === 0 ? (
                  <div className="p-8 text-center border border-[#0B2545]/15 dark:border-[#C59B27]/25 bg-[#0B2545]/[0.02] dark:bg-[#071526] rounded-2xl space-y-3">
                    <FolderOpen className="w-6 h-6 text-[#C59B27] mx-auto" />
                    <div className="space-y-1">
                      <div className="font-semibold text-[#0B2545] dark:text-[#E5B842]">
                        {savedDocs.length === 0
                          ? 'No Saved Corporations Yet'
                          : 'No Matching Corporations'}
                      </div>
                      <p className="text-slate-500 dark:text-slate-400">
                        {savedDocs.length === 0
                          ? 'Save your current Quotation, Billing Statement, or Acknowledgement Receipt to store it here.'
                          : 'Clear the search or type filter above to view your saved corporations.'}
                      </p>
                    </div>
                    {savedDocs.length === 0 && (
                      <button
                        type="button"
                        onClick={handleSaveToLedger}
                        className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#0B2545] dark:bg-[#C59B27] text-white dark:text-[#07182E] border border-[#C59B27] rounded-xl hover:bg-[#133E7C] dark:hover:bg-[#E5B842] transition-colors"
                      >
                        <Bookmark className="w-3.5 h-3.5" />
                        <span>Save Current Document</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-[#0B2545]/10 dark:divide-[#C59B27]/20 border border-[#0B2545]/15 dark:border-[#C59B27]/25 rounded-2xl overflow-hidden">
                    {filteredLedger.map((item) => {
                      const itemTotals = calculateDocumentTotals(item);
                      const isCurrent = item.id === doc.id;
                      return (
                        <div
                          key={item.id}
                          className={`p-3.5 sm:p-4 flex items-start justify-between gap-3 transition-colors ${
                            isCurrent
                              ? 'bg-[#0B2545]/[0.05] dark:bg-[#133E7C]/30'
                              : 'bg-white dark:bg-[#0B192C] hover:bg-[#0B2545]/[0.03] dark:hover:bg-[#133E7C]/20'
                          }`}
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                              <span className="font-mono font-semibold text-[#0B2545] dark:text-[#E5B842]">
                                {item.referenceNo}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="uppercase font-medium text-slate-700 dark:text-slate-300">
                                {item.docType}
                              </span>
                            </div>
                            <div className="font-semibold text-slate-900 dark:text-white truncate">
                              {item.client.companyName}
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                              {item.transactionTitle}
                            </div>
                          </div>

                          <div className="text-right shrink-0 space-y-1.5">
                            <div className="font-mono font-bold text-[#0B2545] dark:text-[#E5B842] tabular-nums">
                              {formatPHP(itemTotals.fullNetPayable)}
                            </div>
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setDoc(item);
                                  setActiveTab('items');
                                  showNotice(`Loaded ${item.referenceNo}`);
                                }}
                                className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#0B2545] dark:bg-[#C59B27] text-white dark:text-[#07182E] rounded-lg hover:bg-[#133E7C] dark:hover:bg-[#E5B842] transition-colors"
                              >
                                <FileText className="w-3 h-3" /> Open
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setSavedDocs((prev) => prev.filter((d) => d.id !== item.id))
                                }
                                className="min-h-[32px] min-w-[32px] flex items-center justify-center text-slate-400 hover:text-rose-600 transition-colors"
                                title="Delete from ledger"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Simple Live Summary Bar at Bottom of Editor */}
            <div className="pt-3 mt-2 border-t border-[#0B2545]/15 dark:border-[#C59B27]/25 space-y-2.5">
              <div className="p-3 bg-[#0B2545] text-white rounded-xl border border-[#C59B27] grid grid-cols-3 gap-2 text-center">
                <div>
                  <div className="text-[10px] text-slate-300">Full Service Fee</div>
                  <div className="font-mono text-xs sm:text-sm font-bold text-white tabular-nums mt-0.5">
                    {formatPHP(totals.effectiveFullServiceFee)}
                  </div>
                </div>
                <div className="border-x border-[#C59B27]/30 px-1">
                  <div className="text-[10px] text-slate-300">
                    {totals.isFullyPaid ? 'Paid in Full' : 'Downpayment'}
                  </div>
                  <div className="font-mono text-xs sm:text-sm font-bold text-[#E5B842] tabular-nums mt-0.5">
                    {formatPHP(totals.effectiveDownpayment)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-slate-300">Balance</div>
                  <div className="font-mono text-xs sm:text-sm font-bold text-white tabular-nums mt-0.5">
                    {totals.isFullyPaid
                      ? '₱0.00'
                      : formatPHP(totals.effectiveRemainingBalance)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReceiptModalSourceDoc(doc)}
                className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-[#07182E] bg-[#C59B27] hover:bg-[#E5B842] rounded-xl shadow-xs transition-colors"
              >
                <FileCheck2 className="w-4 h-4" />
                <span>Issue Receipt / Record Payment</span>
              </button>
            </div>
          </div>
        </section>

        {/* Right Column: Live A4 Document Preview (7 Cols on Desktop, Toggled on Mobile, Full Page on Print) */}
        <section
          className={`lg:col-span-7 w-full ${
            mobilePane === 'edit' ? 'hidden lg:block' : 'block'
          }`}
        >
          <DocumentPreview
            doc={doc}
            provider={provider}
            onRemovePaymentRecord={(paymentId) => handleRemovePaymentRecord(paymentId)}
            onRemoveAllPayments={() => handleRemoveAllPayments('reset_to_zero')}
          />
        </section>
      </main>

      {/* Fixed Bottom Tab Bar for iPhone / Mobile Viewports (< 1024px) — SEC Philippines Navy & Gold Motif */}
      <nav
        aria-label="Mobile quick navigation"
        className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0B2545] dark:bg-[#07182E] border-t-2 border-[#C59B27] text-white grid grid-cols-5 items-center pb-safe"
      >
        <button
          type="button"
          onClick={() => {
            setMobilePane('edit');
            setActiveTab('items');
          }}
          className={`min-h-[54px] flex flex-col items-center justify-center py-1.5 ${
            mobilePane === 'edit' && activeTab !== 'saved'
              ? 'text-[#E5B842] font-bold'
              : 'text-slate-300'
          }`}
        >
          <Edit3 className="w-5 h-5" />
          <span className="text-[10px] mt-1 tracking-tight">Builder</span>
        </button>

        <button
          type="button"
          onClick={() => setMobilePane('preview')}
          className={`min-h-[54px] flex flex-col items-center justify-center py-1.5 ${
            mobilePane === 'preview'
              ? 'text-[#E5B842] font-bold'
              : 'text-slate-300'
          }`}
        >
          <Eye className="w-5 h-5" />
          <span className="text-[10px] mt-1 tracking-tight">A4 View</span>
        </button>

        <button
          type="button"
          onClick={() => setIsProviderOpen(true)}
          className="min-h-[54px] flex flex-col items-center justify-center py-1.5 text-slate-300 hover:text-[#E5B842]"
        >
          <Settings className="w-5 h-5" />
          <span className="text-[10px] mt-1 tracking-tight">Settings</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMobilePane('edit');
            setActiveTab('saved');
          }}
          className={`min-h-[54px] flex flex-col items-center justify-center py-1.5 ${
            mobilePane === 'edit' && activeTab === 'saved'
              ? 'text-[#E5B842] font-bold'
              : 'text-slate-300'
          }`}
        >
          <FolderOpen className="w-5 h-5" />
          <span className="text-[10px] mt-1 tracking-tight">Corporation</span>
        </button>

        <button
          type="button"
          onClick={handleExportOrPrintA4}
          className="min-h-[54px] flex flex-col items-center justify-center py-1.5 text-[#E5B842] font-bold"
        >
          <Download className="w-5 h-5" />
          <span className="text-[10px] mt-1 tracking-tight">A4 PDF</span>
        </button>
      </nav>

      {/* Modals */}
      <SECFeeCalculatorModal
        isOpen={isCalcOpen}
        onClose={() => setIsCalcOpen(false)}
        defaultMode={doc.secCategory === 'increase_acs' ? 'increase_acs' : 'registration'}
        onApplyToDocument={handleApplyCalculatorResult}
      />

      <ProviderProfileModal
        isOpen={isProviderOpen}
        onClose={() => setIsProviderOpen(false)}
        provider={provider}
        onSave={(updated) => {
          setProvider(updated);
          showNotice('Saved Studio Settings & Firm Profile');
        }}
      />

      <PdfExportModal
        isOpen={isPdfModalOpen}
        onClose={() => setIsPdfModalOpen(false)}
        artifact={pdfArtifact}
        referenceNo={doc.referenceNo}
      />

      <IssueReceiptModal
        isOpen={Boolean(receiptModalSourceDoc)}
        onClose={() => setReceiptModalSourceDoc(null)}
        sourceDoc={receiptModalSourceDoc || doc}
        onGenerateReceipt={handleIssueReceiptFromModal}
        onRemovePaymentRecord={(paymentId) =>
          handleRemovePaymentRecord(paymentId, receiptModalSourceDoc || doc)
        }
        onResetAllPayments={() =>
          handleRemoveAllPayments('reset_to_zero', receiptModalSourceDoc || doc)
        }
      />
    </div>
  );
}
