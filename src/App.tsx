import React, { useState, useEffect } from 'react';
import {
  Printer,
  Plus,
  Trash2,
  Calculator,
  Copy,
  Check,
  ArrowRight,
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
  createDocumentFromPreset,
  DEFAULT_PROVIDER_PROFILE,
  formatPHP,
  SEC_TRANSACTION_PRESETS,
  amountToWordsPHP,
} from './data/secPresets';
import {
  DocumentType,
  LineItem,
  LineItemCategory,
  PaymentChannelOption,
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

type EditorTab = 'items' | 'client' | 'tax_receipt' | 'checklist' | 'saved';

const DOC_TYPE_OPTIONS: {
  id: DocumentType;
  label: string;
  shortLabel: string;
  prefix: string;
  nextType: DocumentType;
  nextLabel: string;
}[] = [
  {
    id: 'quotation',
    label: 'Quotation',
    shortLabel: 'Quotation',
    prefix: 'QTN',
    nextType: 'billing',
    nextLabel: 'Convert to Billing Statement',
  },
  {
    id: 'billing',
    label: 'Billing Statement',
    shortLabel: 'Billing',
    prefix: 'SOA',
    nextType: 'invoice',
    nextLabel: 'Convert to Service Invoice',
  },
  {
    id: 'invoice',
    label: 'Service Invoice',
    shortLabel: 'Invoice',
    prefix: 'INV',
    nextType: 'receipt',
    nextLabel: 'Issue Acknowledgement Receipt',
  },
  {
    id: 'receipt',
    label: 'Acknowledgement Receipt',
    shortLabel: 'Receipt',
    prefix: 'AR',
    nextType: 'quotation',
    nextLabel: 'Start New Quotation',
  },
];

const PAYMENT_TERMS_OPTIONS: {
  id: PaymentTermsPreset;
  label: string;
}[] = [
  {
    id: '50_50',
    label: '50% Downpayment and 50% Upon Completion',
  },
  {
    id: '50_prof_100_sec',
    label: '50% Assistance Fee + 100% SEC Fees Upfront, 50% Upon Completion',
  },
  {
    id: '30_70',
    label: '30% Downpayment and 70% Upon Completion',
  },
  {
    id: '70_30',
    label: '70% Downpayment and 30% Upon Completion',
  },
  {
    id: '100_upfront',
    label: '100% Full Payment Upon Engagement',
  },
  {
    id: 'milestone_50_30_20',
    label: '50% Downpayment · 30% Upon SEC Filing · 20% Upon SEC Approval',
  },
  {
    id: 'other',
    label: 'Others (Specify Custom Mode of Payment / Schedule)',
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

  const [doc, setDoc] = useState<SECDocument>(() =>
    createDocumentFromPreset('amendment', 'quotation')
  );

  const [savedDocs, setSavedDocs] = useState<SECDocument[]>(() => {
    try {
      localStorage.removeItem(LEGACY_STORAGE_KEY_DOCS);
      const raw = localStorage.getItem(STORAGE_KEY_DOCS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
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
  const [copiedSummary, setCopiedSummary] = useState(false);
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
    updatedSourceDoc: SECDocument,
    exportPdfNow: boolean
  ) => {
    setSavedDocs((prev) => {
      const next = [...prev];
      const srcIdx = next.findIndex((d) => d.id === updatedSourceDoc.id);
      if (srcIdx >= 0) {
        next[srcIdx] = updatedSourceDoc;
      } else if (updatedSourceDoc.id !== receiptDoc.id) {
        next.unshift(updatedSourceDoc);
      }

      const recIdx = next.findIndex((d) => d.id === receiptDoc.id);
      if (recIdx >= 0) {
        next[recIdx] = receiptDoc;
      } else {
        next.unshift(receiptDoc);
      }
      return next;
    });

    setDoc(receiptDoc);
    showNotice(`Generated Acknowledgement Receipt ${receiptDoc.referenceNo}`);

    if (exportPdfNow) {
      const generated = buildA4VectorPdf(receiptDoc, provider);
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
    const currentNumberSuffix =
      activeDoc.referenceNo.split('-').slice(-2).join('-') || '2026-0108';

    const updatedDoc: SECDocument = {
      ...activeDoc,
      docType: shouldRevertReceiptType ? 'billing' : activeDoc.docType,
      referenceNo: shouldRevertReceiptType
        ? `SEC-SOA-${currentNumberSuffix}`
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
        .filter((d) => !(removedPayment && d.docType === 'receipt' && d.referenceNo === removedPayment.receiptNo))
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

    const currentNumberSuffix =
      activeDoc.referenceNo.split('-').slice(-2).join('-') || '2026-0108';
    const shouldRevertReceiptType = activeDoc.docType === 'receipt';

    const updatedDoc: SECDocument = {
      ...activeDoc,
      docType: shouldRevertReceiptType ? 'quotation' : activeDoc.docType,
      referenceNo: shouldRevertReceiptType
        ? `SEC-QTN-${currentNumberSuffix}`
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
        .filter((d) => !(d.docType === 'receipt' && removedReceiptNos.has(d.referenceNo)))
        .map((d) => (d.id === updatedDoc.id ? updatedDoc : d))
    );
    showNotice('Removed payment made (Reset to ₱0.00 paid)');
  };

  // Switch between Quotation, Billing, Invoice, and Acknowledgement Receipt
  const handleSelectDocType = (newType: DocumentType) => {
    const meta = DOC_TYPE_OPTIONS.find((d) => d.id === newType)!;
    const preset = SEC_TRANSACTION_PRESETS[doc.secCategory];
    const currentNumberSuffix = doc.referenceNo.split('-').slice(-2).join('-') || '2026-0108';

    setDoc((prev) => ({
      ...prev,
      docType: newType,
      referenceNo: `SEC-${meta.prefix}-${currentNumberSuffix}`,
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
        processingTimeline: preset.processingTimeline,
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
    const today = new Date().toISOString().slice(0, 10);
    const validDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const randomSeq = Math.floor(1000 + Math.random() * 9000);
    const currentMeta = DOC_TYPE_OPTIONS.find((d) => d.id === doc.docType)!;
    const newRef = `SEC-${currentMeta.prefix}-${today.slice(0, 4)}-${randomSeq}`;

    if (mode === 'registration_template') {
      const freshDoc = createDocumentFromPreset('registration', doc.docType);
      setDoc({
        ...freshDoc,
        id: `doc-${Date.now()}`,
        referenceNo: newRef,
        issueDate: today,
        validUntilOrDueDate: validDate,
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

  // Convert current document to the next stage in workflow & save current snapshot
  const handleConvertWorkflow = () => {
    const currentMeta = DOC_TYPE_OPTIONS.find((d) => d.id === doc.docType)!;
    const nextMeta = DOC_TYPE_OPTIONS.find((d) => d.id === currentMeta.nextType)!;
    const randomSeq = Math.floor(1000 + Math.random() * 9000);
    const preset = SEC_TRANSACTION_PRESETS[doc.secCategory];

    setSavedDocs((prev) => {
      const exists = prev.some((d) => d.id === doc.id);
      if (exists) {
        return prev.map((d) => (d.id === doc.id ? doc : d));
      }
      return [doc, ...prev];
    });

    const convertedDoc: SECDocument = {
      ...doc,
      id: `doc-${Date.now()}`,
      docType: nextMeta.id,
      referenceNo: `SEC-${nextMeta.prefix}-2026-${randomSeq}`,
      notesAndTerms: [...preset.defaultNotes[nextMeta.id]],
      receiptDetails: {
        ...doc.receiptDetails,
        totalContractPrice: totals.effectiveFullServiceFee,
        amountReceived: totals.effectiveDownpayment,
        paymentPurpose:
          doc.receiptDetails.paymentPurpose || `Payment for ${doc.transactionTitle}`,
      },
      updatedAt: new Date().toISOString(),
    };

    setDoc(convertedDoc);
    setSavedDocs((prev) => [convertedDoc, ...prev]);
    showNotice(`Converted to ${nextMeta.label} & saved`);
  };

  const handleSaveToLedger = () => {
    const updated = { ...doc, updatedAt: new Date().toISOString() };
    setDoc(updated);
    setSavedDocs((prev) => {
      const exists = prev.some((d) => d.id === updated.id);
      if (exists) {
        return prev.map((d) => (d.id === updated.id ? updated : d));
      }
      return [updated, ...prev];
    });
    showNotice(`Saved ${updated.referenceNo} to Ledger`);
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
            {
              id: `calc-dst-${Date.now()}`,
              description: `BIR Documentary Stamp Tax on Subscribed Capital (${formatPHP(res.subscribedCapital)})`,
              subtext:
                'Computed at ₱2.00 per ₱200.00 (1.0%) of Subscribed Capital Stock + ₱30 stamp',
              category: 'bir_tax_dst',
              quantity: 1,
              unitPrice: res.birDstFee,
            },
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
            {
              id: `calc-dst-${Date.now()}`,
              description: `BIR Documentary Stamp Tax on New Subscriptions (${formatPHP(res.subscribedCapital)})`,
              subtext:
                'Computed at ₱2.00 per ₱200.00 (1.0%) of newly subscribed shares under BIR Form 2000',
              category: 'bir_tax_dst',
              quantity: 1,
              unitPrice: res.birDstFee,
            },
          ];

    setDoc((prev) =>
      syncDocWithNewLineItems(prev, [...keptProfessionalAndOop, ...computedStatutoryItems])
    );
    showNotice('Applied statutory SEC & BIR capital fees');
  };

  const handleCopyClientSummary = () => {
    const docLabel = DOC_TYPE_OPTIONS.find((d) => d.id === doc.docType)?.label.toUpperCase();
    const lines = [
      `${docLabel} — ${doc.referenceNo}`,
      `Client: ${doc.client.companyName}`,
      `SEC Transaction: ${doc.transactionTitle}`,
      `Date: ${doc.issueDate}`,
      `----------------------------------------`,
      `Professional / Assistance Fee (Net): ${formatPHP(totals.profFeeNetReceivable)}`,
      `SEC Statutory Fees & LRF: ${formatPHP(totals.secStatutoryTotal)}`,
      ...(totals.birTaxDstTotal > 0
        ? [`BIR Documentary Stamp Tax: ${formatPHP(totals.birTaxDstTotal)}`]
        : []),
      ...(totals.outOfPocketTotal > 0
        ? [`Out-of-Pocket / Notarial: ${formatPHP(totals.outOfPocketTotal)}`]
        : []),
      `TOTAL AMOUNT: ${formatPHP(totals.fullNetPayable)}`,
      ...(doc.taxConfig.applyTrancheSplit
        ? [`AMOUNT DUE THIS TRANCHE: ${formatPHP(totals.trancheTotalDueNow)}`]
        : []),
      `----------------------------------------`,
      `Bank Remittance: ${provider.bankName}`,
      `Account Name: ${provider.bankAccountName}`,
      `Account No.: ${provider.bankAccountNo}`,
    ];
    navigator.clipboard.writeText(lines.join('\n'));
    setCopiedSummary(true);
    setTimeout(() => setCopiedSummary(false), 2000);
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
            Saved Ledger ({savedDocs.length})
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

      {/* Workspace Control Bar (SEC Philippines Navy & Gold Accents) */}
      <div className="no-print bg-white dark:bg-[#0B192C] border-b border-[#0B2545]/15 dark:border-[#C59B27]/20 px-3 sm:px-6 py-2.5 sm:py-3">
        <div className="max-w-[1440px] mx-auto flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          {/* Document Type Segmented Switcher */}
          <div className="flex items-center gap-2">
            <span className="hidden sm:inline text-xs font-semibold text-[#0B2545] dark:text-[#E5B842] mr-1 shrink-0">
              Document:
            </span>
            <div className="grid grid-cols-4 sm:flex items-center gap-1 p-1 bg-[#0B2545]/[0.06] dark:bg-[#071526] border border-[#0B2545]/15 dark:border-[#C59B27]/25 rounded-xl w-full sm:w-auto">
              {DOC_TYPE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSelectDocType(opt.id)}
                  className={`min-h-[36px] sm:min-h-[32px] px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold rounded-lg transition-all whitespace-nowrap shrink-0 ${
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
          </div>

          {/* Right Toolbar: Single-Row Horizontal Scroll on iPhone Portrait */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5 sm:flex-wrap sm:justify-end">
            {savedToast && (
              <span className="text-xs font-semibold text-[#0B2545] dark:text-[#E5B842] px-2.5 py-1 bg-[#C59B27]/20 border border-[#C59B27]/50 rounded-lg whitespace-nowrap shrink-0">
                {savedToast}
              </span>
            )}

            {/* + New Corporation Button */}
            <button
              type="button"
              onClick={() => handleStartNewCorporation('registration_template', 'client')}
              className="min-h-[38px] sm:min-h-[34px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold border border-[#C59B27] bg-[#0B2545] hover:bg-[#133E7C] text-white rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0"
              title="Start a new document for a New Corporation"
            >
              <Building2 className="w-3.5 h-3.5 text-[#E5B842]" />
              <span>+ New Corporation</span>
            </button>

            {/* Studio & Firm Settings Button */}
            <button
              type="button"
              onClick={() => setIsProviderOpen(true)}
              className={secondaryActionBtnClass}
            >
              <Settings className="w-3.5 h-3.5 text-[#C59B27]" />
              <span>Studio Settings</span>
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
                <>
                  <Sun className="w-3.5 h-3.5 text-[#E5B842]" />
                  <span>Light</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-[#0B2545]" />
                  <span>Dark</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDirectSafariPrint}
              className={secondaryActionBtnClass}
            >
              <Printer className="w-3.5 h-3.5 text-[#C59B27]" />
              <span>Safari Print</span>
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
              onClick={handleCopyClientSummary}
              className={secondaryActionBtnClass}
            >
              {copiedSummary ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-[#C59B27]" />
                  <span>Copy Summary</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setReceiptModalSourceDoc(doc)}
              className="min-h-[38px] sm:min-h-[34px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold border border-[#C59B27] bg-[#0B2545] hover:bg-[#133E7C] text-white rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0"
            >
              <FileCheck2 className="w-3.5 h-3.5 text-[#E5B842]" />
              <span>Issue Receipt</span>
            </button>

            <button
              type="button"
              onClick={handleConvertWorkflow}
              className="min-h-[38px] sm:min-h-[34px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold border border-[#C59B27] bg-[#C59B27]/15 hover:bg-[#0B2545] dark:hover:bg-[#C59B27] text-[#0B2545] dark:text-[#E5B842] hover:text-white dark:hover:text-[#07182E] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <span>{DOC_TYPE_OPTIONS.find((d) => d.id === doc.docType)?.nextLabel}</span>
              <ArrowRight className="w-3.5 h-3.5" />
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
            <span className="truncate">Edit Details</span>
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
            <span className="truncate">A4 Sheet ({formatPHP(totals.fullNetPayable)})</span>
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      <main
        id="workspace"
        className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 py-3.5 sm:py-6 grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start"
      >
        {/* Left Column: Editor & SEC Presets (5 Cols on Desktop, Toggled on Mobile, Hidden on Print) */}
        <section
          className={`no-print lg:col-span-5 bg-white dark:bg-[#0B192C] border border-[#0B2545]/15 dark:border-[#C59B27]/25 shadow-xs rounded-2xl overflow-hidden flex flex-col ${
            mobilePane === 'preview' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* SEC Transaction Template Dropdown Selector — SEC Navy & Seal Gold Header */}
          <div className="p-3.5 sm:p-4 border-b border-[#0B2545]/15 dark:border-[#C59B27]/25 bg-[#0B2545]/[0.04] dark:bg-[#071526] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="sec-transaction-template-select"
                className="text-xs font-bold text-[#0B2545] dark:text-[#E5B842]"
              >
                SEC Philippines Transaction Template
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleStartNewCorporation('registration_template')}
                  className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-[#C59B27] hover:bg-[#E5B842] text-[#07182E] rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0"
                  title="Start New Corporation Registration (eSPARC / OneSEC)"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Corporation</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsCalcOpen(true)}
                  className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#0B2545] dark:bg-[#133E7C] border border-[#C59B27]/60 rounded-lg text-white hover:bg-[#133E7C] transition-colors whitespace-nowrap shrink-0"
                >
                  <Calculator className="w-3.5 h-3.5 text-[#E5B842]" />
                  <span>Fee Calculator</span>
                </button>
              </div>
            </div>

            <select
              id="sec-transaction-template-select"
              value={doc.secCategory}
              onChange={(e) =>
                handleSelectSECPreset(e.target.value as SECTransactionCategory)
              }
              className="w-full min-h-[44px] sm:min-h-[40px] px-3.5 py-2 text-xs font-semibold bg-white dark:bg-[#081526] border border-[#0B2545]/25 dark:border-[#C59B27]/35 text-[#0B2545] dark:text-slate-100 rounded-xl focus:outline-none focus:border-[#0B2545] dark:focus:border-[#E5B842] focus:ring-2 focus:ring-[#C59B27]/25 transition-all"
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
              {
                id: 'tax_receipt',
                label: '3. Tranche & Receipt',
              },
              { id: 'checklist', label: '4. Checklist & Notes' },
              { id: 'saved', label: `5. Ledger (${savedDocs.length})` },
            ].map((tab) => {
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setActiveTab(tab.id as EditorTab)}
                  className={`flex-1 sm:flex-initial min-h-[40px] px-3 py-2 text-xs font-semibold rounded-xl border transition-all whitespace-nowrap text-center justify-center inline-flex items-center ${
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
          <div className="p-3.5 sm:p-5 space-y-5 text-xs">
            {/* TAB 1: PARTICULARS, SCOPE & LINE ITEMS */}
            {activeTab === 'items' && (
              <div className="space-y-4">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label className="block font-semibold text-[#0B2545] dark:text-slate-200">
                      Corporate Name / Proposed Company Name
                    </label>
                    <button
                      type="button"
                      onClick={() => handleStartNewCorporation('keep_template')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#0B2545] dark:text-[#E5B842] bg-[#C59B27]/20 hover:bg-[#C59B27]/35 border border-[#C59B27]/60 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Plus className="w-3 h-3" />
                      <span>New Corporation Client</span>
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    value={doc.client.companyName}
                    onChange={(e) =>
                      setDoc({
                        ...doc,
                        client: { ...doc.client, companyName: e.target.value },
                      })
                    }
                    placeholder="Enter Corporate Name or Proposed Company Name (e.g., APEX VENTURES OPC / INC.)..."
                    className={textareaBaseClass}
                  />
                </div>

                <div>
                  <label className="block font-semibold text-[#0B2545] dark:text-slate-200 mb-1.5">
                    SEC Transaction Title / Subject
                  </label>
                  <textarea
                    rows={3}
                    value={doc.transactionTitle}
                    onChange={(e) => setDoc({ ...doc, transactionTitle: e.target.value })}
                    className={textareaBaseClass}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block font-semibold text-[#0B2545] dark:text-slate-200 mb-1.5">
                      SEC Portal / Division Track
                    </label>
                    <textarea
                      rows={3}
                      value={doc.secPortalSystem}
                      onChange={(e) => setDoc({ ...doc, secPortalSystem: e.target.value })}
                      className={textareaBaseClass}
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#0B2545] dark:text-slate-200 mb-1.5">
                      Estimated Processing Timeline
                    </label>
                    <textarea
                      rows={3}
                      value={doc.processingTimeline}
                      onChange={(e) => setDoc({ ...doc, processingTimeline: e.target.value })}
                      className={textareaBaseClass}
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-[#0B2545] dark:text-slate-200 mb-1.5">
                    Scope of Corporate Secretarial Assistance
                  </label>
                  <textarea
                    rows={4}
                    value={doc.scopeSummary}
                    onChange={(e) => setDoc({ ...doc, scopeSummary: e.target.value })}
                    className={`${textareaBaseClass} min-h-[96px]`}
                  />
                </div>

                {/* Line Items List */}
                <div className="pt-4 border-t border-[#0B2545]/15 dark:border-[#C59B27]/20">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-3.5">
                    <span className="font-bold text-[#0B2545] dark:text-[#E5B842]">
                      Itemized Fee Breakdown ({doc.lineItems.length} items)
                    </span>
                    <div className="grid grid-cols-3 sm:flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleAddLineItem('professional_fee')}
                        className="min-h-[38px] sm:min-h-[32px] inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-[#0B2545] dark:bg-[#C59B27] text-white dark:text-[#07182E] border border-[#C59B27] rounded-lg hover:bg-[#133E7C] dark:hover:bg-[#E5B842] transition-colors whitespace-nowrap"
                      >
                        <Plus className="w-3 h-3 shrink-0" />
                        <span>Assistance</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAddLineItem('sec_statutory_fee')}
                        className="min-h-[38px] sm:min-h-[32px] inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-medium border border-[#0B2545]/20 dark:border-[#C59B27]/30 bg-white dark:bg-[#0F243C] hover:border-[#C59B27] text-[#0B2545] dark:text-slate-100 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Plus className="w-3 h-3 text-[#C59B27] shrink-0" />
                        <span>SEC Fee</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAddLineItem('out_of_pocket')}
                        className="min-h-[38px] sm:min-h-[32px] inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-medium border border-[#0B2545]/20 dark:border-[#C59B27]/30 bg-white dark:bg-[#0F243C] hover:border-[#C59B27] text-[#0B2545] dark:text-slate-100 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Plus className="w-3 h-3 text-[#C59B27] shrink-0" />
                        <span>Out-of-Pocket</span>
                      </button>
                    </div>
                  </div>

                  <div className="space-y-4">
                    {doc.lineItems.map((item, idx) => (
                      <div
                        key={item.id}
                        className="p-3.5 sm:p-4 border border-[#0B2545]/15 dark:border-[#C59B27]/25 bg-[#0B2545]/[0.02] dark:bg-[#071526] rounded-2xl space-y-3.5"
                      >
                        {/* Card Top Header: Optimized for iPhone Portrait so Category Select gets full width */}
                        <div className="space-y-2 sm:space-y-0 sm:flex sm:items-center sm:justify-between gap-2">
                          <div className="flex items-center justify-between">
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-[#0B2545] text-[#E5B842] font-mono text-[11px] font-bold">
                              Item #{String(idx + 1).padStart(2, '0')}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveLineItem(item.id)}
                              className="sm:hidden min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                              title="Remove line item"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>

                          <div className="flex items-center gap-2 flex-1 sm:max-w-[300px] justify-end">
                            <select
                              value={item.category}
                              onChange={(e) =>
                                handleUpdateLineItem(item.id, {
                                  category: e.target.value as LineItemCategory,
                                })
                              }
                              className="w-full min-h-[40px] sm:min-h-[34px] px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-white/10 text-slate-800 dark:text-slate-200 rounded-xl focus:outline-none focus:border-slate-900 dark:focus:border-slate-300"
                            >
                              <option value="professional_fee">
                                Professional / SEC Assistance Fee
                              </option>
                              <option value="sec_statutory_fee">
                                SEC Statutory Filing Fee / LRF
                              </option>
                              <option value="bir_tax_dst">
                                BIR Documentary Stamp Tax (DST)
                              </option>
                              <option value="out_of_pocket">
                                Out-of-Pocket / Notarial / Publication
                              </option>
                            </select>
                            <button
                              type="button"
                              onClick={() => handleRemoveLineItem(item.id)}
                              className="hidden sm:flex min-h-[36px] min-w-[36px] items-center justify-center text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors shrink-0"
                              title="Remove line item"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                            Particulars / Line Item Description
                          </label>
                          <textarea
                            rows={3}
                            value={item.description}
                            onChange={(e) =>
                              handleUpdateLineItem(item.id, { description: e.target.value })
                            }
                            placeholder="Line item title and description"
                            className={`${textareaBaseClass} font-medium`}
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                            Statutory Computation Basis / Sub-details (Optional)
                          </label>
                          <textarea
                            rows={3}
                            value={item.subtext || ''}
                            onChange={(e) =>
                              handleUpdateLineItem(item.id, { subtext: e.target.value })
                            }
                            placeholder="Statutory basis or sub-details (optional)"
                            className={`${textareaBaseClass} text-slate-600 dark:text-slate-300`}
                          />
                        </div>

                        {/* iPhone Portrait-Friendly Pricing Row: 2 columns for Qty & Unit Price, plus clear Subtotal bar */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1 items-end">
                          <div>
                            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                              Quantity
                            </label>
                            <input
                              type="number"
                              min={1}
                              value={item.quantity}
                              onChange={(e) =>
                                handleUpdateLineItem(item.id, {
                                  quantity: Math.max(1, Number(e.target.value)),
                                })
                              }
                              className="w-full min-h-[42px] sm:min-h-[38px] px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-white/10 font-mono text-slate-900 dark:text-slate-100 rounded-xl tabular-nums focus:outline-none focus:border-slate-900 dark:focus:border-slate-300"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                              Unit Price (PHP)
                            </label>
                            <input
                              type="number"
                              min={0}
                              step={100}
                              value={item.unitPrice}
                              onChange={(e) =>
                                handleUpdateLineItem(item.id, {
                                  unitPrice: Math.max(0, Number(e.target.value)),
                                })
                              }
                              className="w-full min-h-[42px] sm:min-h-[38px] px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-white/10 font-mono text-slate-900 dark:text-slate-100 rounded-xl tabular-nums focus:outline-none focus:border-slate-900 dark:focus:border-slate-300"
                            />
                          </div>
                          <div className="col-span-2 sm:col-span-1 flex sm:block items-center justify-between px-3 py-2 sm:p-0 sm:pb-1.5 bg-white/80 dark:bg-slate-900/60 sm:bg-transparent dark:sm:bg-transparent border border-slate-200/60 dark:border-white/[0.06] sm:border-0 rounded-xl text-right">
                            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              Line Subtotal
                            </span>
                            <div className="font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums sm:mt-0.5">
                              {formatPHP(item.quantity * item.unitPrice)}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: CLIENT CORPORATION & DOCUMENT METADATA */}
            {activeTab === 'client' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  <div className="sm:col-span-3">
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Document Ref. No.
                    </label>
                    <textarea
                      rows={3}
                      value={doc.referenceNo}
                      onChange={(e) => setDoc({ ...doc, referenceNo: e.target.value })}
                      className={`${textareaBaseClass} font-mono`}
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Issue / Billing Date
                    </label>
                    <input
                      type="date"
                      value={doc.issueDate}
                      onChange={(e) => setDoc({ ...doc, issueDate: e.target.value })}
                      className={`${inputBaseClass} font-mono`}
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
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

                <div className="pt-4 border-t border-slate-200/70 dark:border-white/[0.08] space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-bold text-[#0B2545] dark:text-[#E5B842]">
                      Client Corporation / Incorporator Details
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleStartNewCorporation('registration_template', 'client')}
                        className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-[#0B2545] dark:bg-[#C59B27] text-white dark:text-[#07182E] border border-[#C59B27] rounded-lg hover:bg-[#133E7C] dark:hover:bg-[#E5B842] transition-colors whitespace-nowrap"
                      >
                        <Building2 className="w-3.5 h-3.5" />
                        <span>+ New Corporation (Registration)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStartNewCorporation('keep_template', 'client')}
                        className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-[#0B2545]/20 dark:border-[#C59B27]/35 bg-white dark:bg-[#0F243C] text-[#0B2545] dark:text-slate-100 rounded-lg hover:border-[#C59B27] transition-colors whitespace-nowrap"
                        title="Clear client fields for a new corporation while keeping current fee items"
                      >
                        <RotateCcw className="w-3 h-3 text-[#C59B27]" />
                        <span>Clear for New Corp</span>
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Corporate Name / Proposed Company Name
                    </label>
                    <textarea
                      rows={3}
                      value={doc.client.companyName}
                      onChange={(e) =>
                        setDoc({
                          ...doc,
                          client: { ...doc.client, companyName: e.target.value },
                        })
                      }
                      placeholder="Enter Corporate Name or Proposed Company Name..."
                      className={textareaBaseClass}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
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
                        placeholder="e.g., CS201948219 or For Registration"
                        className={`${textareaBaseClass} font-mono`}
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Client Corporate TIN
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

                  <div>
                    <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Principal Office Address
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
                      className={textareaBaseClass}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Attention To (Authorized Representative)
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
                        className={textareaBaseClass}
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Designation / Corporate Position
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
                        placeholder="e.g., Corporate Secretary / President"
                        className={textareaBaseClass}
                      />
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t border-slate-200/70 dark:border-white/[0.08] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-800 dark:text-slate-200">
                      Studio Name, iPhone Icon & Firm Letterhead
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {provider.appBrandName} · {provider.firmName}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsProviderOpen(true)}
                    className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold border border-slate-200/90 dark:border-white/10 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 rounded-xl transition-colors whitespace-nowrap shrink-0"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    Studio Settings
                  </button>
                </div>
              </div>
            )}

            {/* TAB 3: SIMPLIFIED TRANCHE & RECEIPT */}
            {activeTab === 'tax_receipt' && (
              <div className="space-y-4">
                {/* 1. Mode of Payment / Payment Schedule Selector */}
                <div className="p-4 border border-[#0B2545]/15 dark:border-[#C59B27]/25 bg-[#0B2545]/[0.02] dark:bg-[#071526] rounded-2xl space-y-3.5">
                  <div>
                    <label
                      htmlFor="payment-terms-preset-select"
                      className="block font-bold text-[#0B2545] dark:text-[#E5B842] mb-1.5"
                    >
                      1. Mode of Payment / Payment Terms
                    </label>
                    <select
                      id="payment-terms-preset-select"
                      value={doc.receiptDetails.paymentTermsPreset || '50_50'}
                      onChange={(e) => {
                        const chosenPreset = e.target.value as PaymentTermsPreset;
                        const optMeta = PAYMENT_TERMS_OPTIONS.find((o) => o.id === chosenPreset);
                        const fullFee = totals.effectiveFullServiceFee;
                        const nextDownpayment = computeDownpaymentForPreset(
                          chosenPreset,
                          fullFee,
                          totals.profFeeNetReceivable,
                          totals.totalReimbursables,
                          totals.effectiveDownpayment
                        );
                        const nextFullyPaid = chosenPreset === '100_upfront';

                        setDoc({
                          ...doc,
                          taxConfig: {
                            ...doc.taxConfig,
                            applyTrancheSplit: true,
                            trancheDescription:
                              chosenPreset === 'other'
                                ? doc.taxConfig.trancheDescription
                                : optMeta?.label || '50% Downpayment and 50% Upon Completion',
                          },
                          receiptDetails: {
                            ...doc.receiptDetails,
                            paymentTermsPreset: chosenPreset,
                            isFullyPaid: nextFullyPaid,
                            overrideAutoAmount: true,
                            totalContractPrice: fullFee,
                            previousPayments: 0,
                            amountReceived: nextDownpayment,
                            paymentPurpose: nextFullyPaid
                              ? `Full Payment for ${doc.transactionTitle}`
                              : `${optMeta?.label || 'Downpayment'} — ${doc.transactionTitle}`,
                          },
                        });
                      }}
                      className={inputBaseClass}
                    >
                      {PAYMENT_TERMS_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* When "Others" is selected for Payment Terms, show 3-line box to encode custom payment schedule */}
                  {doc.receiptDetails.paymentTermsPreset === 'other' && (
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Specify Custom Mode of Payment / Schedule
                      </label>
                      <textarea
                        rows={3}
                        value={doc.taxConfig.trancheDescription}
                        onChange={(e) =>
                          setDoc({
                            ...doc,
                            taxConfig: {
                              ...doc.taxConfig,
                              trancheDescription: e.target.value,
                            },
                          })
                        }
                        placeholder="e.g., 40% Downpayment upon signing, 40% upon SEC filing, and 20% upon release of SEC Certificate"
                        className={textareaBaseClass}
                      />
                    </div>
                  )}

                  {/* Payment Channel (Bank Transfer, Check, GCash/Maya, Cash, or Others) */}
                  <div>
                    <label
                      htmlFor="payment-channel-select"
                      className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Payment Channel / Remittance Mode
                    </label>
                    <select
                      id="payment-channel-select"
                      value={doc.receiptDetails.paymentMethod}
                      onChange={(e) =>
                        setDoc({
                          ...doc,
                          receiptDetails: {
                            ...doc.receiptDetails,
                            paymentMethod: e.target.value as PaymentChannelOption,
                          },
                        })
                      }
                      className={inputBaseClass}
                    >
                      <option value="Bank Transfer / PESONet / InstaPay">
                        Bank Transfer / PESONet / InstaPay
                      </option>
                      <option value="Corporate / Manager's Check">
                        Corporate / Manager&apos;s Check
                      </option>
                      <option value="Digital Wallet (GCash / Maya)">
                        Digital Wallet (GCash / Maya)
                      </option>
                      <option value="Cash">Cash</option>
                      <option value="Others">Others (Specify Custom Payment Channel)</option>
                    </select>
                  </div>

                  {doc.receiptDetails.paymentMethod === 'Others' && (
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Specify Other Payment Channel
                      </label>
                      <textarea
                        rows={3}
                        value={doc.receiptDetails.customPaymentMethod || ''}
                        onChange={(e) =>
                          setDoc({
                            ...doc,
                            receiptDetails: {
                              ...doc.receiptDetails,
                              customPaymentMethod: e.target.value,
                            },
                          })
                        }
                        placeholder="e.g., International Wire Transfer / Wise / PayPal / Split Check & Cash"
                        className={textareaBaseClass}
                      />
                    </div>
                  )}
                </div>

                {/* 2. Simple 3-Box Fee Encoder: Full Service Fee, Downpayment / Initial Payment, Remaining Balance */}
                <div className="p-4 border border-[#0B2545]/15 dark:border-[#C59B27]/25 bg-[#0B2545]/[0.02] dark:bg-[#071526] rounded-2xl space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[#0B2545] dark:text-[#E5B842]">
                      2. Service Fee, Downpayment & Balance
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {(totals.effectiveDownpayment > 0 || totals.isFullyPaid) && (
                        <button
                          type="button"
                          onClick={() => handleRemoveAllPayments('reset_to_zero')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 hover:bg-rose-600 hover:text-white rounded-lg transition-colors"
                          title="Remove payment made and reset paid amount to ₱0.00"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Remove Payment (₱0.00)</span>
                        </button>
                      )}
                      {totals.effectiveFullServiceFee !==
                        totals.profFeeNetReceivable + totals.totalReimbursables && (
                        <button
                          type="button"
                          onClick={() => {
                            const itemSum =
                              totals.profFeeNetReceivable + totals.totalReimbursables;
                            const preset = doc.receiptDetails.paymentTermsPreset || '50_50';
                            const nextDown = doc.receiptDetails.isFullyPaid
                              ? itemSum
                              : computeDownpaymentForPreset(
                                  preset,
                                  itemSum,
                                  totals.profFeeNetReceivable,
                                  totals.totalReimbursables,
                                  itemSum * 0.5
                                );
                            setDoc({
                              ...doc,
                              receiptDetails: {
                                ...doc.receiptDetails,
                                overrideAutoAmount: true,
                                totalContractPrice: itemSum,
                                amountReceived: nextDown,
                              },
                            });
                          }}
                          className="text-[11px] font-semibold text-[#0B2545] dark:text-[#E5B842] underline underline-offset-2"
                        >
                          Sync Itemized Total (
                          {formatPHP(totals.profFeeNetReceivable + totals.totalReimbursables)})
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {/* Box 1: Full Service Fee */}
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Full Service Fee (PHP)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={100}
                        value={totals.effectiveFullServiceFee}
                        onChange={(e) => {
                          const newFull = Math.max(0, Number(e.target.value));
                          const preset = doc.receiptDetails.paymentTermsPreset || '50_50';
                          const nextDown = doc.receiptDetails.isFullyPaid
                            ? newFull
                            : preset === 'other'
                              ? Math.min(newFull, totals.effectiveDownpayment)
                              : computeDownpaymentForPreset(
                                  preset,
                                  newFull,
                                  totals.profFeeNetReceivable,
                                  totals.totalReimbursables,
                                  newFull * 0.5
                                );
                          setDoc({
                            ...doc,
                            receiptDetails: {
                              ...doc.receiptDetails,
                              overrideAutoAmount: true,
                              totalContractPrice: newFull,
                              previousPayments: 0,
                              amountReceived: nextDown,
                            },
                          });
                        }}
                        className={`${inputBaseClass} font-mono font-bold tabular-nums`}
                      />
                    </div>

                    {/* Box 2: Downpayment / Initial Payment */}
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Downpayment / Initial (PHP)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={100}
                        value={totals.effectiveDownpayment}
                        onChange={(e) => {
                          const newDown = Math.min(
                            totals.effectiveFullServiceFee,
                            Math.max(0, Number(e.target.value))
                          );
                          const isNowFull =
                            newDown >= totals.effectiveFullServiceFee &&
                            totals.effectiveFullServiceFee > 0;
                          setDoc({
                            ...doc,
                            receiptDetails: {
                              ...doc.receiptDetails,
                              overrideAutoAmount: true,
                              isFullyPaid: isNowFull,
                              totalContractPrice: totals.effectiveFullServiceFee,
                              previousPayments: 0,
                              amountReceived: newDown,
                            },
                          });
                        }}
                        className={`${inputBaseClass} font-mono font-bold tabular-nums`}
                      />
                    </div>

                    {/* Box 3: Remaining Balance */}
                    <div>
                      <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                        Remaining Balance (PHP)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={100}
                        value={totals.effectiveRemainingBalance}
                        onChange={(e) => {
                          const newRem = Math.min(
                            totals.effectiveFullServiceFee,
                            Math.max(0, Number(e.target.value))
                          );
                          const computedDown = Math.max(
                            0,
                            Math.round((totals.effectiveFullServiceFee - newRem) * 100) / 100
                          );
                          setDoc({
                            ...doc,
                            receiptDetails: {
                              ...doc.receiptDetails,
                              overrideAutoAmount: true,
                              isFullyPaid: newRem === 0,
                              totalContractPrice: totals.effectiveFullServiceFee,
                              previousPayments: 0,
                              amountReceived: computedDown,
                            },
                          });
                        }}
                        className={`${inputBaseClass} font-mono font-bold tabular-nums`}
                      />
                    </div>
                  </div>
                </div>

                {/* 3. Option to Mark as Fully Paid Once Settled, Remove Wrongfully Selected Payment + Generate Acknowledgement Receipt */}
                <div className="p-4 border border-[#0B2545]/20 dark:border-[#C59B27]/30 bg-white dark:bg-[#081526] rounded-2xl space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[#0B2545] dark:text-[#E5B842]">
                      3. Settlement Status & Acknowledgement Receipt
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-md font-mono text-[10px] font-bold uppercase ${
                        totals.isFullyPaid
                          ? 'bg-emerald-700 text-white'
                          : totals.effectiveDownpayment === 0
                            ? 'bg-rose-700 text-white'
                            : 'bg-[#0B2545] text-[#E5B842] border border-[#C59B27]/50'
                      }`}
                    >
                      {totals.isFullyPaid
                        ? 'FULLY PAID / SETTLED (₱0 BALANCE)'
                        : totals.effectiveDownpayment === 0
                          ? `NO PAYMENT MADE (BALANCE: ${formatPHP(totals.effectiveRemainingBalance)})`
                          : `BALANCE: ${formatPHP(totals.effectiveRemainingBalance)}`}
                    </span>
                  </div>

                  {/* Three-button toggle: Downpayment / Partial vs. Fully Paid Once Settled vs. Remove Payment Made */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const preset =
                          doc.receiptDetails.paymentTermsPreset === '100_upfront'
                            ? '50_50'
                            : doc.receiptDetails.paymentTermsPreset || '50_50';
                        const downAmt = computeDownpaymentForPreset(
                          preset,
                          totals.effectiveFullServiceFee,
                          totals.profFeeNetReceivable,
                          totals.totalReimbursables,
                          totals.effectiveFullServiceFee * 0.5
                        );
                        setDoc({
                          ...doc,
                          receiptDetails: {
                            ...doc.receiptDetails,
                            paymentTermsPreset: preset,
                            isFullyPaid: false,
                            overrideAutoAmount: true,
                            totalContractPrice: totals.effectiveFullServiceFee,
                            previousPayments: 0,
                            amountReceived:
                              downAmt >= totals.effectiveFullServiceFee
                                ? Math.round(totals.effectiveFullServiceFee * 0.5 * 100) / 100
                                : downAmt,
                            paymentPurpose: `Downpayment / Initial Payment for ${doc.transactionTitle}`,
                          },
                        });
                        showNotice('Set to Downpayment / With Balance');
                      }}
                      className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-between gap-1.5 transition-all ${
                        !totals.isFullyPaid && totals.effectiveDownpayment > 0
                          ? 'bg-[#0B2545] dark:bg-[#C59B27] text-white dark:text-[#07182E] border-[#C59B27] shadow-xs'
                          : 'bg-slate-50 dark:bg-[#0B192C] text-slate-700 dark:text-slate-300 border-[#0B2545]/20 dark:border-[#C59B27]/25'
                      }`}
                    >
                      <span className="truncate">Downpayment</span>
                      <span className="font-mono font-bold tabular-nums shrink-0">
                        {formatPHP(
                          !totals.isFullyPaid && totals.effectiveDownpayment > 0
                            ? totals.effectiveDownpayment
                            : Math.round(totals.effectiveFullServiceFee * 0.5 * 100) / 100
                        )}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setDoc({
                          ...doc,
                          receiptDetails: {
                            ...doc.receiptDetails,
                            isFullyPaid: true,
                            overrideAutoAmount: true,
                            totalContractPrice: totals.effectiveFullServiceFee,
                            previousPayments: 0,
                            amountReceived: totals.effectiveFullServiceFee,
                            paymentPurpose: `Full Settlement (100% Paid) for ${doc.transactionTitle}`,
                          },
                        });
                        showNotice('Marked as Fully Paid / Settled');
                      }}
                      className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-between gap-1.5 transition-all ${
                        totals.isFullyPaid
                          ? 'bg-emerald-700 text-white border-emerald-500 shadow-xs ring-2 ring-emerald-500/30'
                          : 'bg-slate-50 dark:bg-[#0B192C] text-slate-700 dark:text-slate-300 border-[#0B2545]/20 dark:border-[#C59B27]/25 hover:border-emerald-600'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1 truncate">
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Fully Paid</span>
                      </span>
                      <span className="font-mono font-bold tabular-nums shrink-0">
                        {formatPHP(totals.effectiveFullServiceFee)}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleRemoveAllPayments('reset_to_zero')}
                      className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-between gap-1.5 transition-all ${
                        !totals.isFullyPaid && totals.effectiveDownpayment === 0
                          ? 'bg-rose-700 text-white border-rose-500 shadow-xs ring-2 ring-rose-500/30'
                          : 'bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60 hover:bg-rose-600 hover:text-white'
                      }`}
                      title="Remove payment made once wrongfully selected"
                    >
                      <span className="inline-flex items-center gap-1 truncate">
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Remove Payment</span>
                      </span>
                      <span className="font-mono font-bold tabular-nums shrink-0">₱0.00</span>
                    </button>
                  </div>

                  {/* Quick Undo / Remove Wrongfully Selected Payment Action Bar */}
                  {(totals.isFullyPaid ||
                    totals.effectiveDownpayment > 0 ||
                    doc.docType === 'receipt' ||
                    (doc.paymentHistory && doc.paymentHistory.length > 0)) && (
                    <div className="p-3 bg-rose-50/70 dark:bg-rose-950/25 border border-rose-200/90 dark:border-rose-800/50 rounded-xl space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-rose-900 dark:text-rose-200">
                          Wrongfully selected a payment? Undo or remove it below:
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {totals.isFullyPaid && (
                            <button
                              type="button"
                              onClick={() =>
                                handleRemoveAllPayments('revert_full_to_downpayment')
                              }
                              className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-[#0B2545] dark:text-[#E5B842] bg-white dark:bg-[#0B192C] border border-[#0B2545]/25 dark:border-[#C59B27]/40 hover:border-[#C59B27] rounded-lg transition-colors"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Undo Full Payment (Revert to Downpayment)</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleRemoveAllPayments('reset_to_zero')}
                            className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-2xs transition-colors"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Remove Payment Made (Reset to ₱0.00)</span>
                          </button>
                        </div>
                      </div>

                      {/* List of Individual Recorded Payments Made (with individual Remove buttons) */}
                      {doc.paymentHistory && doc.paymentHistory.length > 0 && (
                        <div className="divide-y divide-rose-200/60 dark:divide-rose-800/40 border border-rose-200/80 dark:border-rose-800/50 rounded-xl bg-white dark:bg-[#081526] overflow-hidden">
                          {doc.paymentHistory.map((item) => (
                            <div
                              key={item.id}
                              className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]"
                            >
                              <div className="min-w-0">
                                <div className="font-mono font-bold text-[#0B2545] dark:text-[#E5B842]">
                                  {item.receiptNo} · {item.paymentDate}
                                </div>
                                <div className="text-slate-600 dark:text-slate-400 truncate">
                                  {item.paymentPurpose}
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                                  {formatPHP(item.amountPaid)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleRemovePaymentRecord(item.id)}
                                  className="min-h-[30px] inline-flex items-center gap-1 px-2.5 py-1 text-[10px] font-bold text-rose-700 dark:text-rose-300 bg-rose-100 dark:bg-rose-900/40 hover:bg-rose-600 hover:text-white rounded-lg transition-colors"
                                  title="Remove this recorded payment"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Remove</span>
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Quick Generate Acknowledgement Receipt Button */}
                  <div className="pt-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const today = new Date().toISOString().slice(0, 10);
                        const seq = Math.floor(1000 + Math.random() * 9000);
                        const arRef = doc.referenceNo.startsWith('SEC-AR-')
                          ? doc.referenceNo
                          : `SEC-AR-${today.slice(0, 4)}-${seq}`;
                        const preset = SEC_TRANSACTION_PRESETS[doc.secCategory];
                        const receiptDoc: SECDocument = {
                          ...doc,
                          docType: 'receipt',
                          referenceNo: arRef,
                          issueDate: today,
                          notesAndTerms:
                            preset && preset.defaultNotes.receipt
                              ? [...preset.defaultNotes.receipt]
                              : doc.notesAndTerms,
                          receiptDetails: {
                            ...doc.receiptDetails,
                            overrideAutoAmount: true,
                            paymentDate: today,
                            totalContractPrice: totals.effectiveFullServiceFee,
                            amountReceived: totals.effectiveDownpayment,
                            paymentPurpose: totals.isFullyPaid
                              ? `Full Payment (100% Settled) for ${doc.transactionTitle}`
                              : `Downpayment / Initial Payment for ${doc.transactionTitle}`,
                          },
                          updatedAt: new Date().toISOString(),
                        };
                        setDoc(receiptDoc);
                        setSavedDocs((prev) => {
                          const exists = prev.some((d) => d.id === receiptDoc.id);
                          return exists
                            ? prev.map((d) => (d.id === receiptDoc.id ? receiptDoc : d))
                            : [receiptDoc, ...prev];
                        });
                        showNotice(`Generated Acknowledgement Receipt ${arRef}`);
                      }}
                      className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-[#07182E] bg-[#C59B27] hover:bg-[#E5B842] rounded-xl shadow-xs transition-colors"
                    >
                      <FileCheck2 className="w-4 h-4" />
                      <span>
                        {totals.isFullyPaid
                          ? `Generate Full Payment Receipt (${formatPHP(totals.effectiveFullServiceFee)})`
                          : `Generate Downpayment Receipt (${formatPHP(totals.effectiveDownpayment)})`}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 4: REQUIREMENTS CHECKLIST & NOTES */}
            {activeTab === 'checklist' && (
              <div className="space-y-6">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className="font-bold text-[#0B2545] dark:text-[#E5B842]">
                      SEC Documentary Requirements Checklist ({doc.requirementsChecklist.length})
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
                      className="min-h-[38px] sm:min-h-[32px] inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold bg-[#0B2545] dark:bg-[#C59B27] text-white dark:text-[#07182E] border border-[#C59B27] rounded-lg hover:bg-[#133E7C] dark:hover:bg-[#E5B842] transition-colors whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Requirement
                    </button>
                  </div>

                  <div className="space-y-3">
                    {doc.requirementsChecklist.map((req, idx) => (
                      <div
                        key={idx}
                        className="p-3.5 sm:p-4 border border-[#0B2545]/15 dark:border-[#C59B27]/25 bg-[#0B2545]/[0.02] dark:bg-[#071526] rounded-2xl space-y-2.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-[#0B2545] text-[#E5B842] font-mono text-[11px] font-bold">
                            Requirement #{String(idx + 1).padStart(2, '0')}
                          </span>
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
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                            title="Remove requirement"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                        <textarea
                          rows={3}
                          value={req}
                          onChange={(e) => {
                            const updated = [...doc.requirementsChecklist];
                            updated[idx] = e.target.value;
                            setDoc({ ...doc, requirementsChecklist: updated });
                          }}
                          placeholder="Enter documentary requirement..."
                          className={textareaBaseClass}
                        />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="pt-5 border-t border-[#0B2545]/15 dark:border-[#C59B27]/20">
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className="font-bold text-[#0B2545] dark:text-[#E5B842]">
                      Engagement Terms, Tax Remarks & Footnotes ({doc.notesAndTerms.length})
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
                      className="min-h-[38px] sm:min-h-[32px] inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold bg-[#0B2545] dark:bg-[#C59B27] text-white dark:text-[#07182E] border border-[#C59B27] rounded-lg hover:bg-[#133E7C] dark:hover:bg-[#E5B842] transition-colors whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3.5 h-3.5" /> Add Note
                    </button>
                  </div>

                  <div className="space-y-3">
                    {doc.notesAndTerms.map((note, idx) => (
                      <div
                        key={idx}
                        className="p-3.5 sm:p-4 border border-[#0B2545]/15 dark:border-[#C59B27]/25 bg-[#0B2545]/[0.02] dark:bg-[#071526] rounded-2xl space-y-2.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-md bg-[#0B2545] text-[#E5B842] font-mono text-[11px] font-bold">
                            Note #{String(idx + 1).padStart(2, '0')}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setDoc({
                                ...doc,
                                notesAndTerms: doc.notesAndTerms.filter((_, i) => i !== idx),
                              })
                            }
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                            title="Remove note"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                        <textarea
                          rows={3}
                          value={note}
                          onChange={(e) => {
                            const updated = [...doc.notesAndTerms];
                            updated[idx] = e.target.value;
                            setDoc({ ...doc, notesAndTerms: updated });
                          }}
                          placeholder="Enter engagement term or statutory note..."
                          className={textareaBaseClass}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 5: SAVED DOCUMENT LEDGER */}
            {activeTab === 'saved' && (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3.5 sm:top-3" />
                    <input
                      type="text"
                      value={ledgerSearch}
                      onChange={(e) => setLedgerSearch(e.target.value)}
                      placeholder="Search client, ref no., or SEC service..."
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
                    <option value="invoice">Service Invoices</option>
                    <option value="receipt">Acknowledgement Receipts</option>
                  </select>
                </div>

                {filteredLedger.length === 0 ? (
                  <div className="p-8 text-center border border-[#0B2545]/15 dark:border-[#C59B27]/25 bg-[#0B2545]/[0.02] dark:bg-[#071526] rounded-2xl space-y-3">
                    <FolderOpen className="w-6 h-6 text-[#C59B27] mx-auto" />
                    <div className="space-y-1">
                      <div className="font-semibold text-[#0B2545] dark:text-[#E5B842]">
                        {savedDocs.length === 0
                          ? 'Your Saved Ledger is Empty'
                          : 'No Matching SEC Documents'}
                      </div>
                      <p className="text-slate-500 dark:text-slate-400">
                        {savedDocs.length === 0
                          ? 'No pre-loaded documents. Save your current Quotation, Billing, Invoice, or Receipt to store it here.'
                          : 'Clear the search or type filter above to view your saved records.'}
                      </p>
                    </div>
                    {savedDocs.length === 0 && (
                      <button
                        type="button"
                        onClick={handleSaveToLedger}
                        className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#0B2545] dark:bg-[#C59B27] text-white dark:text-[#07182E] border border-[#C59B27] rounded-xl hover:bg-[#133E7C] dark:hover:bg-[#E5B842] transition-colors"
                      >
                        <Bookmark className="w-3.5 h-3.5" />
                        <span>Save Current Document ({doc.referenceNo})</span>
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
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">{item.issueDate}</span>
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
                              {item.docType !== 'receipt' && (
                                <button
                                  type="button"
                                  onClick={() => setReceiptModalSourceDoc(item)}
                                  className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-[#C59B27] bg-[#C59B27]/15 text-[#0B2545] dark:text-[#E5B842] rounded-lg hover:bg-[#C59B27] hover:text-[#07182E] transition-colors"
                                  title="Record payment made and generate Acknowledgement Receipt"
                                >
                                  <FileCheck2 className="w-3 h-3" /> Issue AR
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setDoc(item);
                                  setActiveTab('items');
                                  showNotice(`Loaded ${item.referenceNo}`);
                                }}
                                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-[#0B2545] dark:bg-[#C59B27] text-white dark:text-[#07182E] rounded-lg hover:bg-[#133E7C] dark:hover:bg-[#E5B842] transition-colors"
                              >
                                <FileText className="w-3 h-3" /> Open
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setSavedDocs((prev) => prev.filter((d) => d.id !== item.id))
                                }
                                className="min-h-[34px] min-w-[34px] flex items-center justify-center text-slate-400 hover:text-rose-600 transition-colors"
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
          <span className="text-[10px] mt-1 tracking-tight">Ledger</span>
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
