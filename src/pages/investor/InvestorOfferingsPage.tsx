import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Check, CheckCircle2, Copy, ShieldAlert, Upload, Wallet } from 'lucide-react';
import { PortalShell } from '../../components/PortalShell';
import { StatusBadge } from '../../components/StatusBadge';
import { getPlanAmountBounds } from '../../components/RoiCalculator';
import { useAuth } from '../../context/AuthContext';
import { INVESTOR_NAV } from './InvestorDashboardPage';
import { apiRequest } from '../../lib/api';
import { formatCurrency, formatPlanDuration, formatRoi } from '../../lib/format';
import type { ShareOffering } from '../../types';

interface PaymentMethodOption {
  id: number;
  code: string;
  name: string;
  symbol: string;
  network: string;
  wallet: {
    id: number;
    label: string;
    wallet_address: string;
    network: string;
    min_payment_amount: number;
    payment_instructions: string;
    qrDataUrl?: string | null;
  } | null;
}

interface DepositReceipt {
  requestReference: string;
  paymentReference: string;
  status: string;
  planTitle: string;
  amount: number;
  currency: string;
  methodLabel: string;
}

export function InvestorOfferingsPage() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const [offerings, setOfferings] = useState<ShareOffering[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodOption[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [amountInput, setAmountInput] = useState<string>('');
  const [selectedMethodId, setSelectedMethodId] = useState<string>('');
  const [transactionHash, setTransactionHash] = useState('');
  const [investorNotes, setInvestorNotes] = useState('');
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  const [termsConfirmed, setTermsConfirmed] = useState(true);
  const [copiedAddress, setCopiedAddress] = useState(false);

  const [availableCashBalance, setAvailableCashBalance] = useState<number>(0);

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState<DepositReceipt | null>(null);

  const evidenceInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      apiRequest<{ offerings: ShareOffering[] }>('/api/investor/offerings'),
      apiRequest<{ paymentMethods: PaymentMethodOption[] }>('/api/investor/payment-methods'),
      apiRequest<{ metrics?: { availableCashBalance?: number; cashBalance?: number } }>('/api/investor/dashboard').catch(
        () => ({ metrics: { availableCashBalance: 0 } })
      ),
    ])
      .then(([offRes, pmRes, dashRes]) => {
        const list = offRes.offerings || [];
        const methods = pmRes.paymentMethods || [];
        const cashAvail = Number(dashRes?.metrics?.availableCashBalance || 0);
        setOfferings(list);
        setPaymentMethods(methods);
        setAvailableCashBalance(cashAvail);

        const paramId = Number(searchParams.get('select'));
        const initialPlan = list.find((o) => o.id === paramId) || list[0] || null;
        if (initialPlan) {
          setSelectedPlanId(String(initialPlan.id));
          setAmountInput(String(getPlanAmountBounds(initialPlan).minAmount));
        }
        if (cashAvail > 0) {
          setSelectedMethodId('account_balance');
        } else if (methods.length > 0) {
          setSelectedMethodId(String(methods[0].id));
        }
      })
      .catch((err: any) => {
        setError(err?.message || 'Unable to load investment plans and payment methods.');
      })
      .finally(() => setLoading(false));
  }, [searchParams]);

  const selectedPlan = useMemo(
    () => offerings.find((o) => String(o.id) === selectedPlanId) || null,
    [offerings, selectedPlanId]
  );

  const isAccountBalanceSelected = selectedMethodId === 'account_balance';

  const selectedMethod = useMemo(
    () => paymentMethods.find((m) => String(m.id) === selectedMethodId) || null,
    [paymentMethods, selectedMethodId]
  );

  const selectedBounds = useMemo(
    () => (selectedPlan ? getPlanAmountBounds(selectedPlan) : { minAmount: 0, maxAmount: 0 }),
    [selectedPlan]
  );

  const numericAmount = Number(amountInput);
  const isAmountValid =
    Boolean(selectedPlan) &&
    Number.isFinite(numericAmount) &&
    numericAmount > 0 &&
    numericAmount >= selectedBounds.minAmount &&
    numericAmount <= selectedBounds.maxAmount;

  const estimatedProfit =
    selectedPlan && Number.isFinite(numericAmount) && numericAmount > 0
      ? (numericAmount * Number(selectedPlan.roi_percent || 0)) / 100
      : 0;
  const estimatedMaturity =
    Number.isFinite(numericAmount) && numericAmount > 0 ? numericAmount + estimatedProfit : 0;

  const kycBlockedForPlan =
    Boolean(selectedPlan?.requires_kyc) && user?.profile?.kyc_status !== 'approved';

  const handleSelectPlan = (planId: string) => {
    setSelectedPlanId(planId);
    setError('');
    setReceipt(null);
    const plan = offerings.find((o) => String(o.id) === planId);
    if (plan) {
      const bounds = getPlanAmountBounds(plan);
      setAmountInput(String(bounds.minAmount));
    }
  };

  const handleCopyAddress = async () => {
    const addr = selectedMethod?.wallet?.wallet_address;
    if (!addr) return;
    try {
      await navigator.clipboard.writeText(addr);
      setCopiedAddress(true);
      setTimeout(() => setCopiedAddress(false), 2200);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = addr;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopiedAddress(true);
      setTimeout(() => setCopiedAddress(false), 2200);
    }
  };

  const handleConfirmDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setReceipt(null);

    if (!selectedPlan) {
      setError('Please select an investment plan.');
      return;
    }
    if (kycBlockedForPlan) {
      setError('Approved KYC verification is required before submitting a deposit for this investment plan.');
      return;
    }
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError('Please enter a valid deposit amount in USD.');
      return;
    }
    if (numericAmount < selectedBounds.minAmount || numericAmount > selectedBounds.maxAmount) {
      setError(
        `Amount must be between ${formatCurrency(selectedBounds.minAmount, selectedPlan.currency)} and ${formatCurrency(
          selectedBounds.maxAmount,
          selectedPlan.currency
        )} for ${selectedPlan.title}.`
      );
      return;
    }
    if (!isAccountBalanceSelected && (!selectedMethod || !selectedMethod.wallet)) {
      setError('Please select an active payment method.');
      return;
    }
    if (isAccountBalanceSelected && numericAmount > availableCashBalance) {
      setError(
        `Insufficient dashboard cash balance (${formatCurrency(availableCashBalance, selectedPlan.currency)} available).`
      );
      return;
    }
    if (!termsConfirmed) {
      setError('Please confirm that you have reviewed the plan terms and risk disclosures.');
      return;
    }

    setSubmitting(true);
    try {
      if (isAccountBalanceSelected) {
        const idempotencyKey = `bal-${selectedPlan.id}-${numericAmount}-${Date.now()}`;
        const balRes = await apiRequest<{
          ok: boolean;
          requestReference: string;
          allocationReference: string;
          remainingCashBalance?: number;
          summary?: { availableCashBalance?: number; cashBalance?: number };
          status: string;
        }>('/api/investor/investments/from-balance', {
          method: 'POST',
          body: JSON.stringify({
            offeringId: selectedPlan.id,
            amount: numericAmount,
            investorNotes: investorNotes.trim(),
            termsConfirmed: true,
            idempotencyKey,
          }),
        });

        const nextBalance = Number(
          balRes.summary?.availableCashBalance ??
            balRes.remainingCashBalance ??
            Math.max(0, availableCashBalance - numericAmount)
        );
        setAvailableCashBalance(nextBalance);
        setReceipt({
          requestReference: balRes.requestReference,
          paymentReference: balRes.allocationReference,
          status: 'completed',
          planTitle: selectedPlan.title,
          amount: numericAmount,
          currency: selectedPlan.currency || 'USD',
          methodLabel: 'Dashboard Account Balance',
        });
        setInvestorNotes('');
        if (nextBalance <= 0 && paymentMethods.length > 0) {
          setSelectedMethodId(String(paymentMethods[0].id));
        }
        return;
      }

      if (!selectedMethod) return;

      const idempotencyKey = `dep-${selectedPlan.id}-${selectedMethod.id}-${numericAmount}-${Date.now()}`;
      let res: {
        ok: boolean;
        requestReference: string;
        paymentReference: string;
        status: string;
      };

      if (evidenceFile) {
        const fd = new FormData();
        fd.append('offeringId', String(selectedPlan.id));
        fd.append('amount', String(numericAmount));
        fd.append('paymentMethodId', String(selectedMethod.id));
        fd.append('transactionHash', transactionHash.trim());
        fd.append('investorNotes', investorNotes.trim());
        fd.append('idempotencyKey', idempotencyKey);
        fd.append('evidence', evidenceFile);
        res = await apiRequest('/api/investor/deposits', {
          method: 'POST',
          body: fd,
        });
      } else {
        res = await apiRequest('/api/investor/deposits', {
          method: 'POST',
          body: JSON.stringify({
            offeringId: selectedPlan.id,
            amount: numericAmount,
            paymentMethodId: selectedMethod.id,
            transactionHash: transactionHash.trim(),
            investorNotes: investorNotes.trim(),
            idempotencyKey,
          }),
        });
      }

      setReceipt({
        requestReference: res.requestReference,
        paymentReference: res.paymentReference,
        status: res.status || 'verification_pending',
        planTitle: selectedPlan.title,
        amount: numericAmount,
        currency: selectedPlan.currency || 'USD',
        methodLabel: `${selectedMethod.name} (${selectedMethod.network})`,
      });
      setTransactionHash('');
      setInvestorNotes('');
      setEvidenceFile(null);
      if (evidenceInputRef.current) evidenceInputRef.current.value = '';
    } catch (err: any) {
      setError(err?.message || 'Unable to submit deposit notification. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <PortalShell
      portalTitle="Investor Portal"
      breadcrumbLabel="Invest & Deposit"
      navItems={INVESTOR_NAV}
      variant="investor"
    >
      {loading ? (
        <div className="space-y-4">
          <div className="h-64 bg-[#EFECE3]" />
          <div className="h-44 bg-[#EFECE3]" />
        </div>
      ) : (
        <div className="space-y-8 pb-12">
          {/* TASK 1: UNIFIED NEW INVESTMENT & DEPOSIT INTERFACE */}
          <section className="bg-white border border-[#E5E8EE] p-6 sm:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5E8EE] pb-5">
              <div>
                <div className="text-[11px] uppercase tracking-[0.18em] text-[#997837] font-semibold">
                  Capital Subscription &amp; Settlement
                </div>
                <h1 className="font-serif text-3xl font-semibold text-[#0B172A] mt-1">New Investment</h1>
                <p className="text-sm text-[#4A5260] mt-1">Select a plan and make your deposit.</p>
              </div>
              <Link
                to="/portal/orders"
                className="text-xs font-semibold text-[#0B172A] border border-[#D6DAE2] px-4 py-2 hover:bg-[#FCFBF8] self-start sm:self-auto whitespace-nowrap"
              >
                View My Orders &amp; Deposits
              </Link>
            </div>

            {error && (
              <div className="p-3.5 border border-[#991B1B]/30 bg-[#991B1B]/5 text-xs text-[#991B1B]">{error}</div>
            )}

            {receipt && (
              <div className="p-4 sm:p-5 border border-[#146348]/35 bg-[#146348]/5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#146348]">
                    <CheckCircle2 className="w-5 h-5 shrink-0" />
                    <span>
                      {receipt.status === 'completed'
                        ? 'Plan Investment Allocated from Account Balance'
                        : 'Deposit Notification Submitted'}
                    </span>
                  </div>
                  <StatusBadge
                    status={receipt.status}
                    label={receipt.status === 'completed' ? 'Allocated' : 'Pending Verification'}
                  />
                </div>
                <p className="text-xs text-[#1C2026] leading-relaxed">
                  {receipt.status === 'completed' ? (
                    <>
                      Your subscription of{' '}
                      <strong className="font-mono">{formatCurrency(receipt.amount, receipt.currency)}</strong> into{' '}
                      <strong>{receipt.planTitle}</strong> was settled from your{' '}
                      <strong>{receipt.methodLabel}</strong> and allocated immediately to your portfolio ledger.
                    </>
                  ) : (
                    <>
                      Your deposit of{' '}
                      <strong className="font-mono">{formatCurrency(receipt.amount, receipt.currency)}</strong> for{' '}
                      <strong>{receipt.planTitle}</strong> via <strong>{receipt.methodLabel}</strong> has been logged
                      and is awaiting manual administrative verification. Portfolio balances and share allocations are
                      credited only after Treasury confirms receipt on-chain.
                    </>
                  )}
                </p>
                <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-[#0B172A] pt-1">
                  <span>
                    {receipt.status === 'completed' ? 'Allocation Ref:' : 'Deposit Ref:'}{' '}
                    <strong>{receipt.paymentReference}</strong>
                  </span>
                  <span>
                    Order Ref: <strong>{receipt.requestReference}</strong>
                  </span>
                </div>
                <div className="flex flex-wrap gap-3 pt-2">
                  <Link
                    to="/portal"
                    className="px-4 py-2 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542]"
                  >
                    Return to Dashboard
                  </Link>
                  <Link
                    to={receipt.status === 'completed' ? '/portal/portfolio' : '/portal/orders'}
                    className="px-4 py-2 text-xs font-semibold border border-[#0B172A] text-[#0B172A] hover:bg-white"
                  >
                    {receipt.status === 'completed' ? 'View Portfolio' : 'Track Deposit Status'}
                  </Link>
                </div>
              </div>
            )}

            {kycBlockedForPlan && (
              <div className="p-4 border border-[#9A3412]/35 bg-[#9A3412]/5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#9A3412]">
                <div className="flex items-start gap-2.5">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <strong className="font-semibold">KYC Verification Required:</strong> This investment plan requires
                    an approved KYC profile before deposits can be submitted.
                  </div>
                </div>
                <Link
                  to="/portal/kyc"
                  className="px-4 py-2 bg-[#0B172A] text-[#FCFBF8] font-semibold whitespace-nowrap self-start sm:self-auto"
                >
                  Complete KYC Verification
                </Link>
              </div>
            )}

            <form onSubmit={handleConfirmDeposit} noValidate className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Left Column: Plan, Amount, Payment Method, Optional Reference */}
              <div className="lg:col-span-6 space-y-5">
                <div>
                  <label htmlFor="invest-plan-select" className="block text-xs font-semibold text-[#0B172A] mb-1.5">
                    Select Plan *
                  </label>
                  <select
                    id="invest-plan-select"
                    value={selectedPlanId}
                    onChange={(e) => handleSelectPlan(e.target.value)}
                    disabled={offerings.length === 0}
                    className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A] focus:outline-none focus:border-[#0B172A]"
                  >
                    {offerings.length === 0 ? (
                      <option value="">No investment plans currently published</option>
                    ) : (
                      offerings.map((plan) => {
                        const b = getPlanAmountBounds(plan);
                        const dur = formatPlanDuration(
                          plan.duration_months,
                          plan.duration_days,
                          plan.duration_hours,
                          plan.duration_unit,
                          plan.duration_value
                        );
                        return (
                          <option key={plan.id} value={String(plan.id)}>
                            {plan.title} — {formatRoi(plan.roi_percent)} · {dur} ({formatCurrency(b.minAmount, plan.currency)} –{' '}
                            {formatCurrency(b.maxAmount, plan.currency)})
                          </option>
                        );
                      })
                    )}
                  </select>
                </div>

                {selectedPlan && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#FCFBF8] border border-[#E5E8EE] p-3.5 text-xs">
                    <div>
                      <div className="text-[11px] text-[#4A5260]">Target ROI</div>
                      <div className="font-mono font-semibold text-[#146348] tabular-nums mt-0.5">
                        {formatRoi(selectedPlan.roi_percent)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[#4A5260]">Duration</div>
                      <div className="font-mono font-semibold text-[#0B172A] tabular-nums mt-0.5">
                        {formatPlanDuration(
                          selectedPlan.duration_months,
                          selectedPlan.duration_days,
                          selectedPlan.duration_hours,
                          selectedPlan.duration_unit,
                          selectedPlan.duration_value
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[#4A5260]">Min Deposit</div>
                      <div className="font-mono font-semibold text-[#0B172A] tabular-nums mt-0.5">
                        {formatCurrency(selectedBounds.minAmount, selectedPlan.currency)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[#4A5260]">Max Deposit</div>
                      <div className="font-mono font-semibold text-[#0B172A] tabular-nums mt-0.5">
                        {formatCurrency(selectedBounds.maxAmount, selectedPlan.currency)}
                      </div>
                    </div>
                  </div>
                )}

                <div>
                  <label htmlFor="invest-amount-input" className="block text-xs font-semibold text-[#0B172A] mb-1.5">
                    Amount ({selectedPlan?.currency || 'USD'}) *
                  </label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-sm text-[#4A5260]">$</span>
                    <input
                      id="invest-amount-input"
                      type="number"
                      min={selectedBounds.minAmount || 1}
                      max={selectedBounds.maxAmount || undefined}
                      step="any"
                      value={amountInput}
                      onChange={(e) => setAmountInput(e.target.value)}
                      placeholder={selectedPlan ? String(selectedBounds.minAmount) : '2500'}
                      className="w-full pl-8 pr-4 py-2.5 text-sm font-mono tabular-nums border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A] focus:outline-none focus:border-[#0B172A]"
                    />
                  </div>
                  {selectedPlan && (
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span
                        className={
                          amountInput && !isAmountValid ? 'text-[#991B1B] font-medium' : 'text-[#4A5260]'
                        }
                      >
                        Allowed range: {formatCurrency(selectedBounds.minAmount, selectedPlan.currency)} –{' '}
                        {formatCurrency(selectedBounds.maxAmount, selectedPlan.currency)}
                      </span>
                      {Number.isFinite(numericAmount) && numericAmount > 0 && (
                        <span className="font-mono text-[#146348] font-medium tabular-nums">
                          Est. Return: +{formatCurrency(estimatedProfit, selectedPlan.currency)} (Total{' '}
                          {formatCurrency(estimatedMaturity, selectedPlan.currency)})
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label htmlFor="invest-method-select" className="block text-xs font-semibold text-[#0B172A] mb-1.5">
                    Select Payment Method *
                  </label>
                  <select
                    id="invest-method-select"
                    value={selectedMethodId}
                    onChange={(e) => {
                      setSelectedMethodId(e.target.value);
                      setCopiedAddress(false);
                    }}
                    disabled={paymentMethods.length === 0 && availableCashBalance <= 0}
                    className="w-full px-3.5 py-2.5 text-sm border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A] focus:outline-none focus:border-[#0B172A]"
                  >
                    {availableCashBalance > 0 && (
                      <option value="account_balance">
                        Account Balance ({formatCurrency(availableCashBalance, selectedPlan?.currency || 'USD')} Available)
                      </option>
                    )}
                    {paymentMethods.length === 0 && availableCashBalance <= 0 ? (
                      <option value="">No payment methods enabled</option>
                    ) : (
                      paymentMethods.map((m) => (
                        <option key={m.id} value={String(m.id)}>
                          {m.name} ({m.network})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                {!isAccountBalanceSelected && (
                  <div>
                    <label htmlFor="invest-tx-hash" className="block text-xs font-semibold text-[#0B172A] mb-1.5">
                      Transaction Hash / Reference <span className="text-[#4A5260] font-normal">(Optional)</span>
                    </label>
                    <input
                      id="invest-tx-hash"
                      type="text"
                      value={transactionHash}
                      onChange={(e) => setTransactionHash(e.target.value)}
                      placeholder="Paste your blockchain TXID or payment reference if available"
                      autoComplete="off"
                      spellCheck={false}
                      className="w-full px-3.5 py-2.5 text-xs font-mono border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A] focus:outline-none focus:border-[#0B172A]"
                    />
                  </div>
                )}

                <div className={`grid grid-cols-1 ${isAccountBalanceSelected ? '' : 'sm:grid-cols-2'} gap-4`}>
                  {!isAccountBalanceSelected && (
                    <div>
                      <label htmlFor="invest-evidence-file" className="block text-xs font-semibold text-[#0B172A] mb-1.5">
                        Payment Receipt <span className="text-[#4A5260] font-normal">(Optional)</span>
                      </label>
                      <label className="flex items-center gap-2 px-3 py-2 text-xs border border-[#D6DAE2] bg-[#FCFBF8] text-[#4A5260] hover:border-[#0B172A] cursor-pointer">
                        <Upload className="w-3.5 h-3.5 text-[#997837] shrink-0" />
                        <span className="truncate">{evidenceFile ? evidenceFile.name : 'Attach PDF / JPG / PNG'}</span>
                        <input
                          id="invest-evidence-file"
                          ref={evidenceInputRef}
                          type="file"
                          accept=".pdf,.jpg,.jpeg,.png,.webp"
                          onChange={(e) => setEvidenceFile(e.target.files?.[0] || null)}
                          className="sr-only"
                        />
                      </label>
                    </div>
                  )}
                  <div>
                    <label htmlFor="invest-notes" className="block text-xs font-semibold text-[#0B172A] mb-1.5">
                      {isAccountBalanceSelected ? 'Subscription Note' : 'Deposit Note'}{' '}
                      <span className="text-[#4A5260] font-normal">(Optional)</span>
                    </label>
                    <input
                      id="invest-notes"
                      type="text"
                      value={investorNotes}
                      onChange={(e) => setInvestorNotes(e.target.value)}
                      placeholder="Optional note for records"
                      className="w-full px-3 py-2 text-xs border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A]"
                    />
                  </div>
                </div>
              </div>

              {/* Right Column: Dynamic Payment Instructions & Confirm CTA */}
              <div className="lg:col-span-6 space-y-5">
                {isAccountBalanceSelected ? (
                  <div className="border border-[#0B172A]/20 bg-[#FCFBF8] p-5 sm:p-6 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E8EE] pb-3.5">
                      <div className="flex items-center gap-2">
                        <Wallet className="w-4 h-4 text-[#997837]" />
                        <h2 className="font-serif text-xl font-semibold text-[#0B172A]">Account Balance Settlement</h2>
                      </div>
                      <span className="px-2.5 py-0.5 text-[11px] font-mono font-semibold uppercase tracking-wider bg-[#146348] text-white">
                        Instant Allocation
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="bg-white border border-[#E5E8EE] p-3">
                        <div className="text-[#4A5260]">Available Cash Balance</div>
                        <div className="font-mono text-base font-semibold text-[#146348] tabular-nums mt-0.5">
                          {formatCurrency(availableCashBalance, selectedPlan?.currency || 'USD')}
                        </div>
                      </div>
                      <div className="bg-white border border-[#E5E8EE] p-3">
                        <div className="text-[#4A5260]">Remaining Balance After</div>
                        <div className="font-mono text-base font-semibold text-[#0B172A] tabular-nums mt-0.5">
                          {formatCurrency(
                            Math.max(0, availableCashBalance - (Number.isFinite(numericAmount) ? numericAmount : 0)),
                            selectedPlan?.currency || 'USD'
                          )}
                        </div>
                      </div>
                    </div>

                    <p className="text-xs text-[#4A5260] leading-relaxed">
                      Confirming will deduct{' '}
                      <strong className="font-mono text-[#0B172A]">
                        {formatCurrency(
                          Number.isFinite(numericAmount) && numericAmount > 0
                            ? numericAmount
                            : selectedBounds.minAmount,
                          selectedPlan?.currency || 'USD'
                        )}
                      </strong>{' '}
                      from your dashboard cash balance and immediately allocate shares in{' '}
                      <strong className="text-[#0B172A]">{selectedPlan?.title || 'the selected plan'}</strong>.
                    </p>
                  </div>
                ) : selectedMethod && selectedMethod.wallet ? (
                  <div className="border border-[#0B172A]/20 bg-[#FCFBF8] p-5 sm:p-6 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E8EE] pb-3.5">
                      <div className="flex items-center gap-2">
                        <Wallet className="w-4 h-4 text-[#997837]" />
                        <h2 className="font-serif text-xl font-semibold text-[#0B172A]">Payment Instructions</h2>
                      </div>
                      <span className="px-2.5 py-0.5 text-[11px] font-mono font-semibold uppercase tracking-wider bg-[#0B172A] text-[#FCFBF8]">
                        {selectedMethod.symbol} · {selectedMethod.network}
                      </span>
                    </div>

                    <div className="space-y-1.5 text-xs">
                      <div className="text-[#4A5260]">
                        Send exactly{' '}
                        <strong className="font-mono text-[#0B172A] text-sm">
                          {Number.isFinite(numericAmount) && numericAmount > 0
                            ? formatCurrency(numericAmount, selectedPlan?.currency || 'USD')
                            : formatCurrency(selectedBounds.minAmount, selectedPlan?.currency || 'USD')}
                        </strong>{' '}
                        equivalent in <strong className="text-[#0B172A]">{selectedMethod.name}</strong> using the{' '}
                        <strong className="text-[#0B172A]">{selectedMethod.network}</strong> network to the treasury
                        deposit address below.
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#4A5260]">
                          {selectedMethod.wallet.label || `${selectedMethod.name} Deposit Wallet Address`}
                        </span>
                        <button
                          type="button"
                          onClick={handleCopyAddress}
                          className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold border border-[#0B172A] bg-white text-[#0B172A] hover:bg-[#0B172A] hover:text-white transition-colors cursor-pointer"
                        >
                          {copiedAddress ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-[#146348]" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy Wallet Address</span>
                            </>
                          )}
                        </button>
                      </div>
                      <div className="p-3.5 bg-white border border-[#D6DAE2] font-mono text-xs text-[#0B172A] break-all select-all">
                        {selectedMethod.wallet.wallet_address}
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 pt-1">
                      {selectedMethod.wallet.qrDataUrl && (
                        <img
                          src={selectedMethod.wallet.qrDataUrl}
                          alt={`${selectedMethod.name} deposit QR code`}
                          className="w-32 h-32 border border-[#D6DAE2] bg-white p-1.5 shrink-0"
                        />
                      )}
                      <div className="space-y-2 text-xs text-[#4A5260] leading-relaxed">
                        <div className="font-semibold text-[#0B172A]">Settlement Guidance</div>
                        <p>{selectedMethod.wallet.payment_instructions}</p>
                        <p className="text-[11px] text-[#9A3412] font-medium">
                          Important: Sending assets on an unsupported network may result in permanent loss of funds.
                        </p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="border border-[#E5E8EE] bg-[#FCFBF8] p-6 text-xs text-[#4A5260]">
                    No active cryptocurrency payment wallets are currently configured. Please contact Investor
                    Operations.
                  </div>
                )}

                <label className="flex items-start gap-2.5 text-xs text-[#4A5260] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={termsConfirmed}
                    onChange={(e) => setTermsConfirmed(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    {isAccountBalanceSelected ? (
                      <>
                        I confirm that I have reviewed the investment plan terms and risk disclosures, and authorize
                        immediate allocation from my available dashboard balance.
                      </>
                    ) : (
                      <>
                        I confirm that I have reviewed the investment plan terms and risk disclosures, and understand my
                        deposit will remain in <strong>Pending Verification</strong> until confirmed by Treasury
                        Administration.
                      </>
                    )}
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={
                    submitting ||
                    !selectedPlan ||
                    (!isAccountBalanceSelected && !selectedMethod) ||
                    kycBlockedForPlan
                  }
                  className="w-full py-3.5 px-6 text-sm font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542] disabled:opacity-55 cursor-pointer transition-colors"
                >
                  {submitting
                    ? isAccountBalanceSelected
                      ? 'Allocating Plan Investment...'
                      : 'Submitting Deposit Notification...'
                    : isAccountBalanceSelected
                    ? 'Invest from Account Balance'
                    : 'I Have Made The Payment'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </PortalShell>
  );
}
