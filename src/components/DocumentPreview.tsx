import React, { useEffect, useRef, useState } from 'react';
import { Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import { amountToWordsPHP, formatPHP } from '../data/secPresets';
import { LineItemCategory, ProviderProfile, SECDocument } from '../types/document';
import { calculateDocumentTotals } from '../utils/calculations';

interface DocumentPreviewProps {
  doc: SECDocument;
  provider: ProviderProfile;
  onRemovePaymentRecord?: (paymentId: string) => void;
  onRemoveAllPayments?: () => void;
}

const DOC_TYPE_HEADERS: Record<
  SECDocument['docType'],
  { title: string; subtitle: string; refLabel: string; dateLabel: string; secondaryDateLabel: string }
> = {
  quotation: {
    title: 'SERVICE QUOTATION & FEE PROPOSAL',
    subtitle: 'SEC Philippines Corporate Secretarial & Regulatory Assistance',
    refLabel: 'Quotation No.',
    dateLabel: 'Date Issued',
    secondaryDateLabel: 'Valid Until',
  },
  billing: {
    title: 'BILLING STATEMENT',
    subtitle: 'Statement of Account for SEC Corporate Assistance & Statutory Advances',
    refLabel: 'Billing SOA No.',
    dateLabel: 'Billing Date',
    secondaryDateLabel: 'Due Date',
  },
  invoice: {
    title: 'SERVICE INVOICE',
    subtitle: 'Professional Corporate Secretarial & SEC Compliance Services',
    refLabel: 'Invoice No.',
    dateLabel: 'Invoice Date',
    secondaryDateLabel: 'Due Date',
  },
  receipt: {
    title: 'ACKNOWLEDGEMENT RECEIPT',
    subtitle: 'Official Confirmation of Payment & Statutory Fund Advancement',
    refLabel: 'Receipt No.',
    dateLabel: 'Date Received',
    secondaryDateLabel: 'Transaction Date',
  },
};

const CATEGORY_LABELS: Record<LineItemCategory, string> = {
  professional_fee: 'Professional / Assistance Fee',
  sec_statutory_fee: 'SEC Statutory Fee / LRF',
  bir_tax_dst: 'BIR Documentary Stamp Tax',
  out_of_pocket: 'Out-of-Pocket / Notarial',
};

// 210mm in CSS pixels at 96 DPI is ~793.7px
const A4_WIDTH_PX = 794;

export const DocumentPreview: React.FC<DocumentPreviewProps> = ({
  doc,
  provider,
  onRemovePaymentRecord,
  onRemoveAllPayments,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [sheetHeight, setSheetHeight] = useState(1123);
  const [fitToScreen, setFitToScreen] = useState(true);

  useEffect(() => {
    const updateDimensions = () => {
      if (!containerRef.current || !sheetRef.current) return;
      const availableWidth = containerRef.current.clientWidth;
      const rawSheetHeight = sheetRef.current.offsetHeight || 1123;
      setSheetHeight(rawSheetHeight);

      if (fitToScreen && availableWidth < A4_WIDTH_PX) {
        const computedScale = Math.max(0.35, (availableWidth - 4) / A4_WIDTH_PX);
        setScale(computedScale);
      } else {
        setScale(1);
      }
    };

    updateDimensions();
    const observer = new ResizeObserver(updateDimensions);
    if (containerRef.current) observer.observe(containerRef.current);
    if (sheetRef.current) observer.observe(sheetRef.current);
    window.addEventListener('resize', updateDimensions);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateDimensions);
    };
  }, [doc, provider, fitToScreen]);

  const totals = calculateDocumentTotals(doc);
  const headerMeta = DOC_TYPE_HEADERS[doc.docType];

  const profItems = doc.lineItems.filter((i) => i.category === 'professional_fee');
  const reimbursableItems = doc.lineItems.filter((i) => i.category !== 'professional_fee');

  // Simplified Full Service Fee, Downpayment / Initial Payment & Remaining Balance
  const effectiveContractTotal = totals.effectiveFullServiceFee;
  const effectiveAmountReceived = totals.effectiveDownpayment;
  const remainingAfterReceipt = totals.effectiveRemainingBalance;
  const amountInWords = amountToWordsPHP(effectiveAmountReceived);
  const displayPaymentChannel =
    doc.receiptDetails.paymentMethod === 'Others' && doc.receiptDetails.customPaymentMethod
      ? doc.receiptDetails.customPaymentMethod
      : doc.receiptDetails.paymentMethod;
  const paymentTermsText =
    doc.taxConfig.trancheDescription || '50% Downpayment and 50% Upon Completion';

  return (
    <div ref={containerRef} className="w-full">
      {/* A4 Paper Format Bar (Hidden on Print) */}
      <div className="no-print flex items-center justify-between gap-2 px-3.5 py-2.5 mb-3 bg-white dark:bg-[#0B192C] border border-[#0B2545]/15 dark:border-[#C59B27]/25 rounded-xl shadow-2xs text-xs text-slate-600 dark:text-slate-300">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 truncate">
          <span className="inline-block w-2 h-2 rounded-full bg-[#C59B27] shrink-0" />
          <span className="font-mono font-semibold text-[#0B2545] dark:text-[#E5B842] whitespace-nowrap">
            A4 Portrait
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono text-[11px] tabular-nums whitespace-nowrap">
            210×297mm
          </span>
          {scale < 1 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                {Math.round(scale * 100)}% Fit
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setFitToScreen((prev) => !prev)}
          className="sm:hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-[#0B2545] dark:text-[#E5B842] bg-[#0B2545]/[0.06] dark:bg-[#133E7C]/40 border border-[#0B2545]/20 dark:border-[#C59B27]/30 rounded-lg active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
        >
          {fitToScreen ? (
            <>
              <ZoomIn className="w-3.5 h-3.5" /> Actual Size
            </>
          ) : (
            <>
              <ZoomOut className="w-3.5 h-3.5" /> Fit Portrait
            </>
          )}
        </button>
      </div>

      {/* Responsive Scale Viewport for True A4 Sheet */}
      <div
        className={`w-full ${!fitToScreen ? 'overflow-x-auto pb-3' : 'overflow-hidden'} flex justify-center`}
        style={{
          height: scale < 1 ? `${Math.ceil(sheetHeight * scale) + 16}px` : 'auto',
        }}
      >
        <div
          style={{
            transform: scale < 1 ? `scale(${scale})` : 'none',
            transformOrigin: 'top center',
            width: `${A4_WIDTH_PX}px`,
          }}
          className="shrink-0"
        >
          {/* Actual A4 Sheet (210mm x 297mm minimum) */}
          <div
            id="a4-printable-sheet"
            ref={sheetRef}
            className="a4-paper-sheet print-only-container bg-white text-slate-900 ring-1 ring-slate-900/[0.08] dark:ring-white/15 shadow-xl rounded-[2px] text-[12.5px] leading-relaxed"
          >
            {/* Top Letterhead with SEC Philippines Navy & Gold Double Rule */}
            <div className="flex flex-row items-start justify-between gap-6 pb-4 border-b-2 border-[#0B2545] relative">
              <div className="max-w-[420px]">
                <h1 className="font-display text-lg font-bold tracking-tight text-[#0B2545] uppercase">
                  {provider.firmName || 'SEC CORPORATE ASSISTANCE PRACTICE'}
                </h1>
                <p className="text-xs font-semibold text-[#9A7418] mt-0.5">
                  {provider.practiceTitle}
                </p>
                <p className="text-xs text-slate-600 mt-1.5 leading-normal">
                  {provider.address}
                </p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600 mt-1.5 font-mono">
                  <span>TIN: {provider.tin}</span>
                  <span aria-hidden="true">·</span>
                  <span>{provider.phone}</span>
                  <span aria-hidden="true">·</span>
                  <span>{provider.email}</span>
                </div>
              </div>

              <div className="text-right shrink-0">
                <div className="font-display text-base font-bold tracking-tight text-[#0B2545] uppercase">
                  {headerMeta.title}
                </div>
                <div className="text-[11px] font-medium text-[#9A7418] mt-0.5">
                  {headerMeta.subtitle}
                </div>

                <dl className="mt-2.5 space-y-0.5 text-xs">
                  <div className="flex justify-end gap-2">
                    <dt className="text-slate-500">{headerMeta.refLabel}:</dt>
                    <dd className="font-mono font-semibold text-[#0B2545] tabular-nums">
                      {doc.referenceNo}
                    </dd>
                  </div>
                  <div className="flex justify-end gap-2">
                    <dt className="text-slate-500">{headerMeta.dateLabel}:</dt>
                    <dd className="font-mono text-slate-800 tabular-nums">{doc.issueDate}</dd>
                  </div>
                  {doc.docType !== 'receipt' && (
                    <div className="flex justify-end gap-2">
                      <dt className="text-slate-500">{headerMeta.secondaryDateLabel}:</dt>
                      <dd className="font-mono text-slate-800 tabular-nums">
                        {doc.validUntilOrDueDate}
                      </dd>
                    </div>
                  )}
                </dl>
              </div>
            </div>
            <div className="h-[3px] bg-[#C59B27] w-full mt-[2px]" />

            {/* Client & Transaction Metadata Grid */}
            <div className="grid grid-cols-12 gap-5 py-4 border-b border-slate-200">
              <div className="col-span-7 space-y-1">
                <div className="text-[10.5px] font-semibold text-slate-500 uppercase tracking-wider">
                  {doc.docType === 'quotation'
                    ? 'Prepared For'
                    : doc.docType === 'billing'
                      ? 'Billed To'
                      : doc.docType === 'invoice'
                        ? 'Sold To (Client Corporation)'
                        : 'Received From'}
                </div>
                <div className="font-display text-sm font-bold text-slate-950">
                  {doc.client.companyName || '[NEW CORPORATION NAME]'}
                </div>
                <div className="text-xs text-slate-600 leading-snug">
                  {doc.client.address || '[Principal Office Address]'}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-xs text-slate-600">
                  <span>
                    <strong className="font-medium text-slate-800">SEC Reg. No.:</strong>{' '}
                    <span className="font-mono tabular-nums">{doc.client.secRegNo || 'N/A'}</span>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    <strong className="font-medium text-slate-800">TIN:</strong>{' '}
                    <span className="font-mono tabular-nums">{doc.client.tin || 'N/A'}</span>
                  </span>
                </div>
                <div className="text-xs text-slate-600">
                  <strong className="font-medium text-slate-800">Attention:</strong>{' '}
                  {doc.client.attentionTo || 'Authorized Representative'}
                  {doc.client.designation ? ` — ${doc.client.designation}` : ''}
                </div>
              </div>

              <div className="col-span-5 border-l border-slate-200 pl-4 space-y-1">
                <div className="text-[10.5px] font-semibold text-slate-500 uppercase tracking-wider">
                  SEC Philippines Transaction Scope
                </div>
                <div className="font-display text-xs font-bold text-slate-900 leading-snug">
                  {doc.transactionTitle}
                </div>
                <div className="text-xs text-slate-600">
                  <span className="font-medium text-slate-700">Filing Track:</span>{' '}
                  {doc.secPortalSystem}
                </div>
                {doc.docType === 'quotation' && doc.processingTimeline && (
                  <div className="text-xs text-slate-600">
                    <span className="font-medium text-slate-700">Est. Turnaround:</span>{' '}
                    {doc.processingTimeline}
                  </div>
                )}
                <div className="text-xs text-[#0B2545] font-medium pt-0.5">
                  <span className="font-semibold">Mode of Payment:</span> {paymentTermsText}
                </div>
              </div>
            </div>

            {/* Special Formal Acknowledgement Block when Document Type is Receipt */}
            {doc.docType === 'receipt' && (
              <div className="my-4 p-4 bg-[#0B2545]/[0.03] border border-[#0B2545]/25 border-l-4 border-l-[#C59B27]">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <div className="text-[10.5px] font-bold text-[#0B2545] uppercase tracking-wider">
                    Official Payment Certification
                  </div>
                  <span
                    className={`px-2 py-0.5 text-[9.5px] font-mono font-bold uppercase tracking-wider ${
                      remainingAfterReceipt === 0
                        ? 'bg-[#0B2545] text-[#E5B842]'
                        : 'bg-[#C59B27]/25 text-[#0B2545]'
                    }`}
                  >
                    {remainingAfterReceipt === 0
                      ? 'FULL SETTLEMENT — PAID IN FULL'
                      : `PARTIAL / TRANCHE PAYMENT · BALANCE: ${formatPHP(remainingAfterReceipt)}`}
                  </span>
                </div>
                <p className="text-[12.5px] text-slate-800 leading-relaxed">
                  RECEIVED from{' '}
                  <strong className="font-semibold text-slate-950">
                    {doc.client.companyName || '[NEW CORPORATION NAME]'}
                  </strong>{' '}
                  (TIN: <span className="font-mono tabular-nums">{doc.client.tin || 'N/A'}</span>),
                  with principal office at {doc.client.address || '[Principal Office Address]'}, the
                  sum of{' '}
                  <strong className="font-semibold text-slate-950 underline decoration-slate-400 underline-offset-4">
                    {amountInWords}
                  </strong>{' '}
                  (
                  <strong className="font-mono font-bold text-[#0B2545] tabular-nums">
                    {formatPHP(effectiveAmountReceived)}
                  </strong>
                  ), Philippine Currency, representing payment for{' '}
                  <strong className="font-semibold text-slate-900">
                    {doc.receiptDetails.paymentPurpose || doc.transactionTitle}
                  </strong>
                  .
                </p>

                <div className="grid grid-cols-4 gap-3 mt-3 pt-2.5 border-t border-slate-200 text-xs">
                  <div>
                    <div className="text-slate-500">Payment Mode</div>
                    <div className="font-medium text-slate-900 mt-0.5">
                      {displayPaymentChannel}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Bank / Channel</div>
                    <div className="font-medium text-slate-900 mt-0.5">
                      {doc.receiptDetails.issuingBank || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Ref / Check No.</div>
                    <div className="font-mono font-medium text-slate-900 mt-0.5 tabular-nums">
                      {doc.receiptDetails.referenceNo || '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Date Credited</div>
                    <div className="font-mono font-medium text-slate-900 mt-0.5 tabular-nums">
                      {doc.receiptDetails.paymentDate || doc.issueDate}
                    </div>
                  </div>
                </div>

                {doc.paymentHistory && doc.paymentHistory.length > 0 && (
                  <div className="mt-3 pt-2.5 border-t border-slate-200">
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <div className="text-[10px] font-bold text-[#0B2545] uppercase tracking-wider">
                        Recorded Payments Made ({doc.paymentHistory.length})
                      </div>
                      {onRemoveAllPayments && (
                        <button
                          type="button"
                          onClick={onRemoveAllPayments}
                          className="no-print inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-600 hover:text-white rounded transition-colors"
                          title="Remove all recorded payments"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                          <span>Remove All Payments</span>
                        </button>
                      )}
                    </div>
                    <table className="w-full text-[11px] border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-left text-slate-500">
                          <th className="py-1 pr-2 font-medium">Receipt No.</th>
                          <th className="py-1 px-2 font-medium">Date</th>
                          <th className="py-1 px-2 font-medium">Channel / Ref No.</th>
                          <th className="py-1 px-2 font-medium">Milestone / Purpose</th>
                          <th className="py-1 pl-2 text-right font-medium">Amount Paid</th>
                          {onRemovePaymentRecord && (
                            <th className="no-print py-1 pl-2 text-right font-medium w-16">
                              Action
                            </th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {doc.paymentHistory.map((p) => (
                          <tr key={p.id}>
                            <td className="py-1 pr-2 font-mono font-semibold text-[#0B2545]">
                              {p.receiptNo}
                            </td>
                            <td className="py-1 px-2 font-mono text-slate-600 tabular-nums">
                              {p.paymentDate}
                            </td>
                            <td className="py-1 px-2 text-slate-700">
                              {p.issuingBank || p.paymentMethod}
                              {p.referenceNo ? ` (${p.referenceNo})` : ''}
                            </td>
                            <td className="py-1 px-2 text-slate-600 truncate max-w-[180px]">
                              {p.paymentPurpose}
                            </td>
                            <td className="py-1 pl-2 text-right font-mono font-semibold text-slate-900 tabular-nums">
                              {formatPHP(p.amountPaid)}
                            </td>
                            {onRemovePaymentRecord && (
                              <td className="no-print py-1 pl-2 text-right">
                                <button
                                  type="button"
                                  onClick={() => onRemovePaymentRecord(p.id)}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-600 hover:text-white rounded transition-colors"
                                  title="Remove this payment"
                                >
                                  <Trash2 className="w-2.5 h-2.5" />
                                  <span>Remove</span>
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Scope Description (Shown on Quotation & Billing) */}
            {(doc.docType === 'quotation' || doc.docType === 'billing') && doc.scopeSummary && (
              <div className="py-3.5 border-b border-slate-200">
                <div className="text-[10.5px] font-semibold text-slate-500 uppercase tracking-wider mb-1">
                  Scope of SEC Corporate Assistance
                </div>
                <p className="text-xs text-slate-700 leading-relaxed">{doc.scopeSummary}</p>
              </div>
            )}

            {/* Line Items Table */}
            <div className="mt-4">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="bg-[#0B2545] text-white border-b-2 border-[#C59B27] text-[10.5px] font-semibold uppercase tracking-wider">
                    <th className="py-2 pl-2.5 pr-2 w-9">#</th>
                    <th className="py-2 px-2">Particulars & Description of SEC Transaction</th>
                    <th className="py-2 px-2 w-40">Fee Classification</th>
                    <th className="py-2 px-2 text-right w-12">Qty</th>
                    <th className="py-2 px-2 text-right w-28">Unit Amount</th>
                    <th className="py-2 pl-2 pr-2.5 text-right w-32">Line Total (PHP)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {/* Section I: Professional Assistance Fees */}
                  {profItems.length > 0 && (
                    <>
                      <tr className="bg-[#0B2545]/[0.05]">
                        <td
                          colSpan={6}
                          className="py-1.5 px-2.5 text-[11px] font-semibold text-[#0B2545]"
                        >
                          I. Professional & Corporate Secretarial Assistance Fees
                        </td>
                      </tr>
                      {profItems.map((item, idx) => {
                        const lineTotal = item.quantity * item.unitPrice;
                        return (
                          <tr key={item.id} className="align-top">
                            <td className="py-2 pl-2.5 pr-2 font-mono text-slate-500 tabular-nums">
                              {String(idx + 1).padStart(2, '0')}
                            </td>
                            <td className="py-2 px-2">
                              <div className="font-semibold text-slate-900">{item.description}</div>
                              {item.subtext && (
                                <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                                  {item.subtext}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-2 text-slate-600">
                              {CATEGORY_LABELS[item.category]}
                            </td>
                            <td className="py-2 px-2 text-right font-mono text-slate-700 tabular-nums">
                              {item.quantity}
                            </td>
                            <td className="py-2 px-2 text-right font-mono text-slate-700 tabular-nums">
                              {formatPHP(item.unitPrice)}
                            </td>
                            <td className="py-2 pl-2 pr-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                              {formatPHP(lineTotal)}
                            </td>
                          </tr>
                        );
                      })}
                    </>
                  )}

                  {/* Section II: Statutory SEC & BIR Reimbursable Fees */}
                  {reimbursableItems.length > 0 && (
                    <>
                      <tr className="bg-[#0B2545]/[0.05]">
                        <td
                          colSpan={6}
                          className="py-1.5 px-2.5 text-[11px] font-semibold text-[#0B2545]"
                        >
                          II. Statutory SEC Filing Fees, BIR Documentary Stamp Tax & Out-of-Pocket
                          Disbursements
                        </td>
                      </tr>
                      {reimbursableItems.map((item, idx) => {
                        const lineTotal = item.quantity * item.unitPrice;
                        return (
                          <tr key={item.id} className="align-top">
                            <td className="py-2 pl-2.5 pr-2 font-mono text-slate-500 tabular-nums">
                              {String(profItems.length + idx + 1).padStart(2, '0')}
                            </td>
                            <td className="py-2 px-2">
                              <div className="font-medium text-slate-900">{item.description}</div>
                              {item.subtext && (
                                <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                                  {item.subtext}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-2 text-slate-600">
                              {CATEGORY_LABELS[item.category]}
                            </td>
                            <td className="py-2 px-2 text-right font-mono text-slate-700 tabular-nums">
                              {item.quantity}
                            </td>
                            <td className="py-2 px-2 text-right font-mono text-slate-700 tabular-nums">
                              {formatPHP(item.unitPrice)}
                            </td>
                            <td className="py-2 pl-2 pr-2.5 text-right font-mono font-medium text-slate-900 tabular-nums">
                              {formatPHP(lineTotal)}
                            </td>
                          </tr>
                        );
                      })}
                    </>
                  )}
                </tbody>
              </table>
            </div>

            {/* Computation & Totals Summary Block */}
            <div className="mt-4 pt-3.5 border-t border-slate-900 grid grid-cols-12 gap-5">
              {/* Left column: Payment Instructions or Tax Notes */}
              <div className="col-span-6 space-y-2 text-xs">
                {doc.docType !== 'receipt' ? (
                  <div className="p-3 bg-slate-50 border border-slate-200 space-y-1">
                    <div className="text-[10.5px] font-semibold text-slate-700 uppercase tracking-wider">
                      Bank Remittance & Settlement Details
                    </div>
                    <div className="text-slate-800">
                      <span className="text-slate-500">Bank:</span>{' '}
                      <strong>{provider.bankName}</strong>
                    </div>
                    <div className="text-slate-800">
                      <span className="text-slate-500">Account Name:</span>{' '}
                      <strong>{provider.bankAccountName}</strong>
                    </div>
                    <div className="text-slate-800 font-mono tabular-nums">
                      <span className="font-sans text-slate-500">Account No.:</span>{' '}
                      <strong>{provider.bankAccountNo}</strong>
                    </div>
                    {provider.altPaymentInfo && (
                      <div className="text-[10.5px] text-slate-600 pt-1 border-t border-slate-200/80 mt-1">
                        {provider.altPaymentInfo}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-3 bg-slate-50 border border-slate-200 space-y-1">
                    <div className="text-[10.5px] font-semibold text-slate-700 uppercase tracking-wider">
                      Payment & Settlement Summary
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>Full Service Fee:</span>
                      <span className="font-mono font-medium tabular-nums">
                        {formatPHP(effectiveContractTotal)}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-900 font-semibold">
                      <span>
                        {totals.isFullyPaid
                          ? 'Full Amount Paid / Settled:'
                          : 'Downpayment / Initial Payment:'}
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatPHP(effectiveAmountReceived)}
                      </span>
                    </div>
                    <div className="flex justify-between pt-1 border-t border-slate-300 font-bold text-[#0B2545]">
                      <span>Remaining Balance:</span>
                      <span className="font-mono tabular-nums">
                        {totals.isFullyPaid ? '₱0.00 (FULLY PAID)' : formatPHP(remainingAfterReceipt)}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Right column: Financial Breakdown */}
              <div className="col-span-6 space-y-1 text-xs">
                <div className="flex justify-between py-0.5 text-slate-700">
                  <span>Professional / Assistance Fees:</span>
                  <span className="font-mono font-medium text-slate-900 tabular-nums">
                    {formatPHP(totals.profFeeNetReceivable)}
                  </span>
                </div>

                <div className="flex justify-between py-0.5 text-slate-700">
                  <span>SEC Statutory Filing Fees & LRF:</span>
                  <span className="font-mono tabular-nums">
                    {formatPHP(totals.secStatutoryTotal)}
                  </span>
                </div>

                {totals.birTaxDstTotal > 0 && (
                  <div className="flex justify-between py-0.5 text-slate-700">
                    <span>BIR Documentary Stamp Tax (DST):</span>
                    <span className="font-mono tabular-nums">
                      {formatPHP(totals.birTaxDstTotal)}
                    </span>
                  </div>
                )}

                {totals.outOfPocketTotal > 0 && (
                  <div className="flex justify-between py-0.5 text-slate-700">
                    <span>Notarial, Publication & Out-of-Pocket Costs:</span>
                    <span className="font-mono tabular-nums">
                      {formatPHP(totals.outOfPocketTotal)}
                    </span>
                  </div>
                )}

                <div className="flex justify-between py-1.5 border-t-2 border-[#0B2545] text-sm font-bold text-[#0B2545]">
                  <span>FULL SERVICE FEE:</span>
                  <span className="font-mono tabular-nums">
                    {formatPHP(effectiveContractTotal)}
                  </span>
                </div>

                {/* Simplified Tranche / Downpayment / Settlement Box */}
                <div className="mt-1.5 p-2.5 bg-[#0B2545] border-l-4 border-[#C59B27] text-white space-y-1">
                  <div className="flex justify-between text-[11px] text-slate-200">
                    <span>Mode of Payment:</span>
                    <span className="font-semibold text-right pl-2">{paymentTermsText}</span>
                  </div>
                  <div className="flex justify-between pt-1 border-t border-[#C59B27]/40 text-xs font-bold text-[#E5B842]">
                    <span>
                      {totals.isFullyPaid
                        ? 'AMOUNT PAID (FULLY SETTLED):'
                        : doc.docType === 'receipt'
                          ? 'AMOUNT RECEIVED:'
                          : 'DOWNPAYMENT / INITIAL PAYMENT:'}
                    </span>
                    <span className="font-mono text-sm tabular-nums">
                      {formatPHP(effectiveAmountReceived)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-200">
                    <span>Remaining Balance:</span>
                    <span className="font-mono font-semibold tabular-nums">
                      {totals.isFullyPaid
                        ? '₱0.00 (FULLY PAID)'
                        : formatPHP(remainingAfterReceipt)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Documentary Requirements Checklist (For Quotations) */}
            {doc.docType === 'quotation' && doc.requirementsChecklist.length > 0 && (
              <div className="mt-5 pt-4 border-t border-slate-200">
                <div className="text-[10.5px] font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                  SEC Documentary Requirements & Client Deliverables Checklist
                </div>
                <ol className="list-decimal list-inside space-y-0.5 text-[11.5px] text-slate-700">
                  {doc.requirementsChecklist.map((req, index) => (
                    <li key={index} className="leading-snug">
                      <span className="text-slate-700">{req}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {/* Terms, Conditions & Regulatory Notes */}
            {doc.notesAndTerms.length > 0 && (
              <div className="mt-4 pt-3.5 border-t border-slate-200">
                <div className="text-[10.5px] font-semibold text-slate-700 uppercase tracking-wider mb-1">
                  {doc.docType === 'quotation'
                    ? 'Engagement Terms & Statutory Notes'
                    : doc.docType === 'invoice'
                      ? 'Tax & Invoicing Notes'
                      : 'Important Remarks'}
                </div>
                <ul className="space-y-0.5 text-[11px] text-slate-600 list-disc list-inside">
                  {doc.notesAndTerms.map((note, idx) => (
                    <li key={idx} className="leading-normal">
                      {note}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Signatory Footer */}
            <div className="mt-8 pt-5 border-t border-slate-200 grid grid-cols-2 gap-8 text-xs">
              <div>
                <div className="text-[10.5px] text-slate-500 uppercase tracking-wider mb-6">
                  {doc.docType === 'receipt'
                    ? 'Payment Received & Acknowledged By:'
                    : doc.docType === 'quotation'
                      ? 'Prepared & Submitted By:'
                      : 'Certified Correct & Approved By:'}
                </div>
                <div className="border-b border-slate-900 w-64 pb-1 font-display font-bold text-slate-950 uppercase">
                  {provider.signatoryName}
                </div>
                <div className="text-slate-600 mt-1">{provider.signatoryTitle}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {provider.accreditationNo}
                </div>
              </div>

              <div>
                {doc.docType === 'quotation' ? (
                  <>
                    <div className="text-[10.5px] text-slate-500 uppercase tracking-wider mb-6">
                      Conforme (Client Acceptance & Authorization to Proceed):
                    </div>
                    <div className="border-b border-slate-900 w-64 pb-1 font-display font-bold text-slate-950 uppercase">
                      {doc.client.attentionTo || 'AUTHORIZED REPRESENTATIVE'}
                    </div>
                    <div className="text-slate-600 mt-1">
                      {doc.client.designation ? `${doc.client.designation} · ` : ''}
                      {doc.client.companyName || '[NEW CORPORATION NAME]'}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Date Signed: _______________________
                    </div>
                  </>
                ) : (
                  <>
                    <div className="text-[10.5px] text-slate-500 uppercase tracking-wider mb-6">
                      {doc.docType === 'receipt'
                        ? 'Client Copy Received By:'
                        : 'Prepared & Verified By:'}
                    </div>
                    <div className="border-b border-slate-400 w-64 pb-1 font-display font-semibold text-slate-900 uppercase">
                      {doc.docType === 'receipt'
                        ? doc.client.attentionTo || 'CLIENT REPRESENTATIVE'
                        : provider.preparedByName}
                    </div>
                    <div className="text-slate-600 mt-1">
                      {doc.docType === 'receipt'
                        ? doc.client.companyName || '[NEW CORPORATION NAME]'
                        : provider.preparedByTitle}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
