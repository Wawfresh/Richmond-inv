import fs from 'node:fs';
import { Router } from 'express';
import { z } from 'zod';
import QRCode from 'qrcode';
import { getDb, isMysqlClient } from '../db/connection.ts';
import { generateOpaqueToken, generateReference, hashPassword, sha256, verifyPassword } from '../lib/crypto.ts';
import { writeAuditLog } from '../lib/audit.ts';
import { createNotification, notifyAllAdmins } from '../lib/notifications.ts';
import {
  createPrivateUploader,
  resolveSafeStoragePath,
  saveBase64PrivateFile,
  sendSafePrivateFile,
  verifyDiskFileMagicBytes,
  type SavedPrivateFile,
} from '../lib/uploads.ts';
import {
  evaluateAutomaticCryptoVerification,
  executeShareAllocationTx,
  getCryptoProcessingSettings,
  resolveEffectiveProcessingMode,
} from '../lib/cryptoPayments.ts';
import {
  buildKycWalletChallengeMessage,
  containsForbiddenSecretMaterial,
  recoverPersonalSignAddress,
  resolveWalletProvider,
  SUPPORTED_WALLET_PROVIDERS,
  validatePublicWalletAddress,
} from '../lib/walletVerification.ts';
import { computeInvestorWithdrawableSummary } from '../lib/withdrawals.ts';
import { parseDbTimestamp, processMaturedInvestments } from '../lib/investmentReturns.ts';
import { ensureInvestorReferralCode, getReferralSettings } from '../lib/referrals.ts';
import { generatePortfolioStatementPdf } from '../lib/pdfStatements.ts';
import { requireInvestor } from '../middleware/auth.ts';

export const investorRouter = Router();
investorRouter.use(requireInvestor);

const kycUploader = createPrivateUploader('kyc');
const paymentUploader = createPrivateUploader('payments');

async function evaluateEligibility(
  userId: number,
  offeringId: number,
  input: { amount?: number; quantity?: number }
) {
  const db = getDb();
  const user = await db('users').where({ id: userId }).first();
  const profile = await db('investor_profiles').where({ user_id: userId }).first();
  const offering = await db('share_offerings').where({ id: offeringId }).first();

  if (!offering) {
    return {
      found: false,
      eligible: false,
      kycVerified: false,
      accountActive: false,
      quantityWithinLimits: false,
      sharesAvailable: false,
      effectiveQuantity: 0,
      effectiveAmount: 0,
      summary: 'Investment plan does not exist.',
      offering: null,
    };
  }

  const unitPrice = Math.max(0.01, Number(offering.share_price || 1));
  const minAmount = Number(offering.min_amount || Number(offering.min_quantity || 1) * unitPrice);
  const maxAmount = Number(offering.max_amount || Number(offering.max_quantity || 10000) * unitPrice);

  const hasAmount = typeof input.amount === 'number' && !Number.isNaN(input.amount) && input.amount > 0;
  const effectiveAmount = hasAmount
    ? Number(input.amount!.toFixed(2))
    : Number(((input.quantity || 0) * unitPrice).toFixed(2));
  const effectiveQuantity = hasAmount
    ? Math.max(1, Math.round(effectiveAmount / unitPrice))
    : Math.max(0, Math.floor(input.quantity || 0));

  const accountActive = Boolean(user && user.account_status === 'active');
  const kycVerified = offering.requires_kyc ? profile?.kyc_status === 'approved' : true;
  const quantityWithinLimits = hasAmount
    ? effectiveAmount >= minAmount && effectiveAmount <= maxAmount
    : Number.isInteger(effectiveQuantity) &&
      effectiveQuantity >= offering.min_quantity &&
      effectiveQuantity <= offering.max_quantity;
  const sharesAvailable = offering.status === 'published' && offering.available_quantity >= effectiveQuantity;

  const reasons: string[] = [];
  if (!accountActive) reasons.push('Investor account is not active.');
  if (offering.status !== 'published') reasons.push('Investment plan is not currently open for subscription.');
  if (!kycVerified) reasons.push('Approved KYC verification is required prior to submitting an investment.');
  if (!quantityWithinLimits) {
    reasons.push(
      `Investment amount must be between ${offering.currency} ${minAmount.toLocaleString()} and ${offering.currency} ${maxAmount.toLocaleString()}.`
    );
  }
  if (!sharesAvailable) {
    reasons.push(`Insufficient authorized pool capacity remaining (${offering.available_quantity} units available).`);
  }

  const eligible = accountActive && kycVerified && quantityWithinLimits && sharesAvailable;
  const summary = eligible ? 'All eligibility checks passed.' : reasons.join(' ');

  return {
    found: true,
    eligible,
    kycVerified,
    accountActive,
    quantityWithinLimits,
    sharesAvailable,
    effectiveQuantity,
    effectiveAmount,
    summary,
    offering,
  };
}

investorRouter.get('/dashboard', async (req, res, next) => {
  try {
    const db = getDb();
    const userId = req.authUser!.id;
    await processMaturedInvestments(db, userId);

    const [
      userRow,
      profile,
      portfolios,
      requests,
      dividends,
      recentTransactions,
      notifications,
      unreadRow,
      availableOfferings,
      withdrawals,
      payoutMethods,
      withdrawalSummary,
      recentDeposits,
      latestKycSubmission,
      allocations,
      recentReferralCommissions,
      latestBalanceFundingTx,
    ] = await Promise.all([
      db('users').where({ id: userId }).select('id', 'email', 'account_status', 'last_login_at', 'created_at').first(),
      db('investor_profiles').where({ user_id: userId }).first(),
      db('investor_portfolios')
        .join('share_offerings', 'investor_portfolios.offering_id', 'share_offerings.id')
        .where('investor_portfolios.user_id', userId)
        .select(
          'investor_portfolios.*',
          'share_offerings.title as offering_title',
          'share_offerings.reference_code as offering_reference',
          'share_offerings.sector as offering_category',
          'share_offerings.roi_percent',
          'share_offerings.duration_months',
          'share_offerings.duration_days',
          'share_offerings.duration_hours',
          'share_offerings.duration_unit',
          'share_offerings.duration_value',
          'share_offerings.status as offering_status',
          'share_offerings.share_price as offering_share_price'
        ),
      db('investment_requests')
        .join('share_offerings', 'investment_requests.offering_id', 'share_offerings.id')
        .where('investment_requests.user_id', userId)
        .orderBy('investment_requests.created_at', 'desc')
        .select(
          'investment_requests.*',
          'share_offerings.title as offering_title',
          'share_offerings.reference_code as offering_reference'
        ),
      db('dividend_records')
        .join('share_offerings', 'dividend_records.offering_id', 'share_offerings.id')
        .where('dividend_records.user_id', userId)
        .orderBy('dividend_records.declared_at', 'desc')
        .select('dividend_records.*', 'share_offerings.title as offering_title'),
      db('portfolio_transactions')
        .leftJoin('share_offerings', 'portfolio_transactions.offering_id', 'share_offerings.id')
        .where('portfolio_transactions.user_id', userId)
        .orderBy('portfolio_transactions.occurred_at', 'desc')
        .limit(25)
        .select('portfolio_transactions.*', 'share_offerings.title as offering_title'),
      db('notifications').where({ user_id: userId }).orderBy('created_at', 'desc').limit(8),
      db('notifications').where({ user_id: userId, is_read: false }).count('id as count').first(),
      db('share_offerings').where({ status: 'published' }).orderBy('created_at', 'desc').limit(6),
      db('withdrawal_requests').where({ user_id: userId }).orderBy('created_at', 'desc').limit(20),
      db('payment_methods').where({ is_enabled: true }).orderBy('sort_order', 'asc').orderBy('id', 'asc'),
      computeInvestorWithdrawableSummary(db, userId),
      db('payment_submissions')
        .join('investment_requests', 'payment_submissions.investment_request_id', 'investment_requests.id')
        .join('share_offerings', 'investment_requests.offering_id', 'share_offerings.id')
        .join('payment_methods', 'payment_submissions.payment_method_id', 'payment_methods.id')
        .where('payment_submissions.user_id', userId)
        .orderBy('payment_submissions.created_at', 'desc')
        .limit(15)
        .select(
          'payment_submissions.id',
          'payment_submissions.payment_reference',
          'payment_submissions.submitted_amount',
          'payment_submissions.expected_amount',
          'payment_submissions.currency',
          'payment_submissions.transaction_hash',
          'payment_submissions.status',
          'payment_submissions.verification_notes',
          'payment_submissions.rejection_reason',
          'payment_submissions.created_at',
          'investment_requests.request_reference',
          'investment_requests.status as request_status',
          'share_offerings.title as offering_title',
          'payment_methods.name as payment_method_name',
          'payment_methods.symbol as payment_symbol',
          'payment_methods.network as payment_network'
        ),
      db('kyc_submissions').where({ user_id: userId }).orderBy('created_at', 'desc').first(),
      db('share_allocations')
        .join('share_offerings', 'share_allocations.offering_id', 'share_offerings.id')
        .leftJoin('investment_requests', 'share_allocations.investment_request_id', 'investment_requests.id')
        .where('share_allocations.user_id', userId)
        .orderBy('share_allocations.allocated_at', 'desc')
        .limit(100)
        .select(
          'share_allocations.*',
          'share_offerings.title as offering_title',
          'share_offerings.reference_code as offering_reference',
          'share_offerings.sector as offering_category',
          'investment_requests.admin_notes as request_admin_notes'
        ),
      db('referral_commissions')
        .join('investor_profiles', 'referral_commissions.source_user_id', 'investor_profiles.user_id')
        .leftJoin('share_offerings', 'referral_commissions.offering_id', 'share_offerings.id')
        .where('referral_commissions.beneficiary_user_id', userId)
        .orderBy('referral_commissions.created_at', 'desc')
        .limit(20)
        .select(
          'referral_commissions.*',
          'investor_profiles.first_name as source_first_name',
          'investor_profiles.last_name as source_last_name',
          'investor_profiles.account_number as source_account_number',
          'share_offerings.title as offering_title'
        ),
      db('portfolio_transactions')
        .where({ user_id: userId })
        .whereIn('transaction_type', ['account_credit', 'admin_credit', 'balance_funding', 'cash_deposit'])
        .where('amount', '>', 0)
        .orderBy('occurred_at', 'desc')
        .first(),
    ]);

    const totalShareholdings = portfolios.reduce((sum: number, p: any) => sum + Number(p.total_shares || 0), 0);

    const pendingStatuses = new Set([
      'draft',
      'submitted',
      'under_review',
      'awaiting_payment',
      'payment_submitted',
      'payment_verification_pending',
      'approved',
    ]);
    const pendingRequestsCount = requests.filter((r: any) => pendingStatuses.has(r.status)).length;
    const completedInvestmentsCount = requests.filter((r: any) => r.status === 'completed').length;

    const referralCode = profile ? await ensureInvestorReferralCode(db, userId) : '';
    const updatedProfile = profile ? { ...profile, referral_code: referralCode } : profile;
    const [referralSettings, referralEarnedRow, directRefRow] = await Promise.all([
      getReferralSettings(db),
      db('referral_commissions').where({ beneficiary_user_id: userId }).sum('commission_amount as total').first(),
      db('investor_profiles').where({ referred_by_user_id: userId }).count('id as count').first(),
    ]);

    const referralProfitEarned = Number(Number(referralEarnedRow?.total || 0).toFixed(2));

    // Per-offering dividends earned & allocation dates for active investments
    const dividendsByOffering = new Map<number, number>();
    let declaredDividendsPending = 0;
    for (const d of dividends as any[]) {
      const amt = Number(d.gross_amount || 0);
      if (d.status === 'distributed') {
        dividendsByOffering.set(Number(d.offering_id), (dividendsByOffering.get(Number(d.offering_id)) || 0) + amt);
      } else if (d.status === 'declared') {
        declaredDividendsPending += amt;
      }
    }

    const earliestAllocationByOffering = new Map<number, string>();
    const latestAllocationByOffering = new Map<number, string>();
    for (const a of allocations as any[]) {
      const oid = Number(a.offering_id);
      const ts = String(a.allocated_at || a.created_at || '');
      if (!ts) continue;
      const existingEarliest = earliestAllocationByOffering.get(oid);
      if (!existingEarliest || new Date(ts).getTime() < new Date(existingEarliest).getTime()) {
        earliestAllocationByOffering.set(oid, ts);
      }
      const existingLatest = latestAllocationByOffering.get(oid);
      if (!existingLatest || new Date(ts).getTime() > new Date(existingLatest).getTime()) {
        latestAllocationByOffering.set(oid, ts);
      }
    }

    const activeInvestments = (portfolios as any[])
      .filter((p) => Number(p.total_shares || 0) > 0 || Number(p.total_invested_amount || 0) > 0)
      .map((p) => {
        const oid = Number(p.offering_id);
        const investedAmount = Number(Number(p.total_invested_amount || 0).toFixed(2));
        const shares = Number(p.total_shares || 0);
        const hasValuation = p.current_unit_valuation !== null && p.current_unit_valuation !== undefined;
        const currentValue = Number(
          (hasValuation ? shares * Number(p.current_unit_valuation) : investedAmount).toFixed(2)
        );
        const valuationGain = Number((currentValue - investedAmount).toFixed(2));
        const dividendsEarned = Number((dividendsByOffering.get(oid) || 0).toFixed(2));
        const profitEarned = Number((valuationGain + dividendsEarned).toFixed(2));
        const expectedRoiPercent = Number(p.roi_percent || 0);
        const expectedProfit = Number(((investedAmount * expectedRoiPercent) / 100).toFixed(2));
        const roiEarnedPercent = investedAmount > 0 ? Number(((profitEarned / investedAmount) * 100).toFixed(2)) : 0;

        return {
          id: p.id,
          offering_id: oid,
          offering_title: p.offering_title,
          offering_reference: p.offering_reference,
          offering_category: p.offering_category || 'Investment Plan',
          offering_status: p.offering_status || 'published',
          currency: p.currency || 'USD',
          total_shares: shares,
          average_acquisition_price: Number(p.average_acquisition_price || 0),
          current_unit_valuation: hasValuation ? Number(p.current_unit_valuation) : null,
          invested_amount: investedAmount,
          current_value: currentValue,
          valuation_gain: valuationGain,
          dividends_earned: dividendsEarned,
          profit_earned: profitEarned,
          roi_earned_percent: roiEarnedPercent,
          expected_roi_percent: expectedRoiPercent,
          expected_profit: expectedProfit,
          duration_months: p.duration_months,
          duration_days: p.duration_days,
          duration_hours: p.duration_hours,
          duration_unit: p.duration_unit,
          duration_value: p.duration_value,
          started_at: earliestAllocationByOffering.get(oid) || p.updated_at,
          last_activity_at: latestAllocationByOffering.get(oid) || p.updated_at,
        };
      })
      .sort((a, b) => new Date(b.last_activity_at || 0).getTime() - new Date(a.last_activity_at || 0).getTime());

    const nowMs = Date.now();
    const runningInvestments = (allocations as any[])
      .filter((a) => (a.plan_status || 'active') !== 'cancelled')
      .map((a) => {
        const startDate = parseDbTimestamp(a.allocated_at) || parseDbTimestamp(a.created_at);
        const maturesDate = parseDbTimestamp(a.matures_at);
        const maturedDate = parseDbTimestamp(a.matured_at);
        const nextPayoutDate = parseDbTimestamp(a.next_payout_at);
        const status = a.plan_status || 'active';

        let progressPercent = 0;
        if (status === 'completed') {
          progressPercent = 100;
        } else if (startDate && maturesDate) {
          const totalSpan = Math.max(1, maturesDate.getTime() - startDate.getTime());
          const elapsed = Math.max(0, nowMs - startDate.getTime());
          progressPercent = Math.min(100, Math.max(0, Math.round((elapsed / totalSpan) * 100)));
        }

        const principal = Number(Number(a.total_cost || 0).toFixed(2));
        const roiPercent = Number(Number(a.roi_percent || 0).toFixed(2));
        const expectedProfit = Number(Number(a.expected_profit || 0).toFixed(2));
        const profitCredited = Number(Number(a.profit_credited || 0).toFixed(2));

        return {
          id: a.id,
          allocation_reference: a.allocation_reference,
          offering_id: Number(a.offering_id),
          offering_title: a.offering_title || 'Investment Plan',
          offering_reference: a.offering_reference || '',
          offering_category: a.offering_category || 'Investment Plan',
          currency: a.currency || 'USD',
          allocated_quantity: Number(a.allocated_quantity || 0),
          principal,
          roi_percent: roiPercent,
          duration_unit: a.duration_unit || 'month',
          duration_value: Number(a.duration_value || 1),
          expected_profit: expectedProfit,
          profit_credited: profitCredited,
          total_expected_return: Number((principal + expectedProfit).toFixed(2)),
          payout_cycles_total: Number(a.payout_cycles_total || 1),
          payout_cycles_completed: Number(a.payout_cycles_completed || 0),
          plan_status: status,
          principal_returned: Boolean(a.principal_returned),
          allocated_at: startDate ? startDate.toISOString() : a.allocated_at,
          next_payout_at: nextPayoutDate ? nextPayoutDate.toISOString() : null,
          matures_at: maturesDate ? maturesDate.toISOString() : null,
          matured_at: maturedDate ? maturedDate.toISOString() : null,
          progress_percent: progressPercent,
        };
      });

    const activeRunningPlans = runningInvestments.filter((item) => item.plan_status === 'active');

    const valuationProfit = Number(
      (withdrawalSummary.effectivePortfolioValue - withdrawalSummary.totalInvestedCapital).toFixed(2)
    );
    const investmentProfitsEarned = withdrawalSummary.investmentProfitsEarned;
    const totalProfitEarned = Number(
      (
        investmentProfitsEarned +
        withdrawalSummary.totalDividendsDistributed +
        referralProfitEarned +
        Math.max(0, valuationProfit)
      ).toFixed(2)
    );
    const totalProfitPercent =
      withdrawalSummary.activeInvestmentsTotal > 0
        ? Number(((totalProfitEarned / withdrawalSummary.activeInvestmentsTotal) * 100).toFixed(2))
        : 0;
    const expectedActiveReturn = Number(
      activeRunningPlans.reduce((sum, item) => sum + Number(item.expected_profit || 0), 0).toFixed(2)
    );

    // Determine Last Deposit & Last Withdraw for dashboard summary
    const depositCandidates: Array<{ amount: number; currency: string; occurredAt: string; reference: string }> = [];
    for (const dep of recentDeposits as any[]) {
      if (['approved', 'auto_verified', 'verified', 'completed'].includes(String(dep.status || ''))) {
        const dt = parseDbTimestamp(dep.created_at);
        depositCandidates.push({
          amount: Number(Number(dep.submitted_amount || 0).toFixed(2)),
          currency: dep.currency || 'USD',
          occurredAt: dt ? dt.toISOString() : String(dep.created_at || ''),
          reference: dep.payment_reference || '',
        });
      }
    }
    if (latestBalanceFundingTx && Number(latestBalanceFundingTx.amount || 0) > 0) {
      const dt = parseDbTimestamp(latestBalanceFundingTx.occurred_at || latestBalanceFundingTx.created_at);
      depositCandidates.push({
        amount: Number(Number(latestBalanceFundingTx.amount || 0).toFixed(2)),
        currency: latestBalanceFundingTx.currency || 'USD',
        occurredAt: dt ? dt.toISOString() : String(latestBalanceFundingTx.occurred_at || latestBalanceFundingTx.created_at || ''),
        reference: latestBalanceFundingTx.transaction_reference || '',
      });
    }
    for (const a of allocations as any[]) {
      const isCancelled = (a.plan_status || 'active') === 'cancelled';
      const isFromBalance = String(a.request_admin_notes || '').includes('Settled from investor funded cash balance');
      if (!isCancelled && !a.payment_submission_id && !isFromBalance && Number(a.total_cost || 0) > 0) {
        const dt = parseDbTimestamp(a.allocated_at || a.created_at);
        depositCandidates.push({
          amount: Number(Number(a.total_cost || 0).toFixed(2)),
          currency: a.currency || 'USD',
          occurredAt: dt ? dt.toISOString() : String(a.allocated_at || a.created_at || ''),
          reference: a.allocation_reference || '',
        });
      }
    }
    depositCandidates.sort((a, b) => new Date(b.occurredAt || 0).getTime() - new Date(a.occurredAt || 0).getTime());
    const lastDeposit = depositCandidates.length > 0 ? depositCandidates[0] : null;

    const validWithdrawals = (withdrawals as any[]).filter((w) =>
      ['pending', 'approved', 'completed'].includes(String(w.status || ''))
    );
    const lastWithdrawRow = validWithdrawals.length > 0 ? validWithdrawals[0] : null;
    const lastWithdraw = lastWithdrawRow
      ? {
          amount: Number(Number(lastWithdrawRow.amount || 0).toFixed(2)),
          currency: lastWithdrawRow.currency || 'USD',
          status: lastWithdrawRow.status,
          occurredAt: (parseDbTimestamp(lastWithdrawRow.created_at) || new Date()).toISOString(),
          reference: lastWithdrawRow.withdrawal_reference || '',
        }
      : null;

    const mappedReferralCommissions = (recentReferralCommissions as any[]).map((c) => {
      const lastInit = c.source_last_name ? `${String(c.source_last_name).charAt(0).toUpperCase()}.` : '';
      return {
        id: c.id,
        commission_reference: c.commission_reference,
        tier: Number(c.tier),
        rate_percent: Number(c.rate_percent),
        investment_amount: Number(c.investment_amount),
        commission_amount: Number(c.commission_amount),
        currency: c.currency || 'USD',
        status: c.status || 'credited',
        created_at: c.created_at,
        offering_title: c.offering_title || 'Investment Plan',
        source_name: `${c.source_first_name || ''} ${lastInit}`.trim() || c.source_account_number,
      };
    });

    // Build unified chronological investment activity feed
    const activityFeed: Array<{
      id: string;
      category: 'investment' | 'deposit' | 'profit' | 'withdrawal' | 'referral' | 'funding';
      typeLabel: string;
      title: string;
      reference: string;
      subtitle: string;
      amount: number;
      direction: 'in' | 'out' | 'neutral';
      currency: string;
      status: string;
      occurredAt: string;
      actionPath?: string;
      actionLabel?: string;
    }> = [];

    for (const a of allocations as any[]) {
      if ((a.plan_status || 'active') === 'cancelled') continue;
      const isCompleted = a.plan_status === 'completed';
      activityFeed.push({
        id: `alloc-${a.id}`,
        category: 'investment',
        typeLabel: isCompleted ? 'Completed Plan' : 'Active Plan',
        title: a.offering_title || 'Investment Plan',
        reference: a.allocation_reference,
        subtitle: `${Number(a.roi_percent || 0)}% ROI · Expected +$${Number(a.expected_profit || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        amount: Number(a.total_cost || 0),
        direction: 'neutral',
        currency: a.currency || 'USD',
        status: isCompleted ? 'completed' : 'active',
        occurredAt: (parseDbTimestamp(a.allocated_at || a.created_at) || new Date()).toISOString(),
      });
    }

    for (const r of requests as any[]) {
      if (r.status === 'completed') continue;
      const needsPayment = ['awaiting_payment', 'submitted', 'under_review'].includes(r.status);
      activityFeed.push({
        id: `req-${r.id}`,
        category: 'investment',
        typeLabel: 'Investment Order',
        title: r.offering_title || 'Investment Plan',
        reference: r.request_reference,
        subtitle: `${Number(r.requested_quantity || 0).toLocaleString()} shares requested`,
        amount: Number(r.total_amount || 0),
        direction: 'neutral',
        currency: r.currency || 'USD',
        status: r.status,
        occurredAt: r.created_at,
        actionPath: needsPayment ? `/portal/pay/${r.id}` : undefined,
        actionLabel: needsPayment ? 'Pay Now' : undefined,
      });
    }

    for (const dep of recentDeposits as any[]) {
      activityFeed.push({
        id: `dep-${dep.id}`,
        category: 'deposit',
        typeLabel: 'Crypto Deposit',
        title: dep.offering_title || 'Deposit Settlement',
        reference: dep.payment_reference,
        subtitle: `${dep.payment_method_name} (${dep.payment_network})`,
        amount: Number(dep.submitted_amount || 0),
        direction: 'in',
        currency: dep.currency || 'USD',
        status: dep.status,
        occurredAt: dep.created_at,
      });
    }

    for (const d of dividends as any[]) {
      activityFeed.push({
        id: `div-${d.id}`,
        category: 'profit',
        typeLabel: 'Dividend Profit',
        title: `${d.offering_title || 'Portfolio'} — ${d.period_label}`,
        reference: d.dividend_reference,
        subtitle: `${Number(d.shares_eligible || 0).toLocaleString()} eligible shares`,
        amount: Number(d.gross_amount || 0),
        direction: 'in',
        currency: d.currency || 'USD',
        status: d.status,
        occurredAt: d.distributed_at || d.declared_at || d.created_at,
      });
    }

    for (const c of mappedReferralCommissions) {
      activityFeed.push({
        id: `ref-${c.id}`,
        category: 'referral',
        typeLabel: `Tier ${c.tier} Commission`,
        title: `${c.offering_title} (${c.rate_percent}%)`,
        reference: c.commission_reference,
        subtitle: `From ${c.source_name}`,
        amount: c.commission_amount,
        direction: 'in',
        currency: c.currency,
        status: c.status,
        occurredAt: c.created_at,
      });
    }

    for (const w of withdrawals as any[]) {
      activityFeed.push({
        id: `wd-${w.id}`,
        category: 'withdrawal',
        typeLabel: 'Withdrawal',
        title: `${w.payout_method || 'Payout'}${w.network ? ` (${w.network})` : ''}`,
        reference: w.withdrawal_reference,
        subtitle: w.destination_address
          ? `To ${String(w.destination_address).slice(0, 12)}...${String(w.destination_address).slice(-6)}`
          : 'Payout request',
        amount: Number(w.amount || 0),
        direction: 'out',
        currency: w.currency || 'USD',
        status: w.status,
        occurredAt: w.created_at,
      });
    }

    for (const tx of recentTransactions as any[]) {
      const txType = String(tx.transaction_type || '');
      if (
        [
          'account_credit',
          'admin_credit',
          'balance_funding',
          'cash_deposit',
          'balance_adjustment',
          'balance_investment',
          'valuation_update',
          'investment_profit',
          'principal_return',
        ].includes(txType)
      ) {
        const amt = Number(tx.amount || 0);
        activityFeed.push({
          id: `tx-${tx.id}`,
          category:
            txType === 'valuation_update' || txType === 'investment_profit'
              ? 'profit'
              : txType === 'balance_investment' || txType === 'principal_return'
              ? 'investment'
              : 'funding',
          typeLabel:
            txType === 'investment_profit'
              ? 'ROI Profit Credited'
              : txType === 'principal_return'
              ? 'Principal Returned'
              : txType === 'valuation_update'
              ? 'Valuation Update'
              : txType === 'balance_adjustment'
              ? 'Balance Adjustment'
              : txType === 'balance_investment'
              ? 'Balance Investment'
              : 'Account Funded',
          title: tx.description || 'Account balance credit',
          reference: tx.transaction_reference,
          subtitle: tx.offering_title || 'Dashboard Balance',
          amount: Math.abs(amt),
          direction: amt < 0 ? 'out' : 'in',
          currency: tx.currency || 'USD',
          status: 'completed',
          occurredAt: (parseDbTimestamp(tx.occurred_at || tx.created_at) || new Date()).toISOString(),
        });
      }
    }

    activityFeed.sort((a, b) => new Date(b.occurredAt || 0).getTime() - new Date(a.occurredAt || 0).getTime());

    res.json({
      email: userRow?.email || req.authUser!.email,
      accountStatus: userRow?.account_status || 'active',
      profile: updatedProfile,
      referralSettings,
      referralSummary: {
        referralCode,
        totalEarned: referralProfitEarned,
        directReferralsCount: Number(directRefRow?.count || 0),
      },
      metrics: {
        balance: withdrawalSummary.availableBalance,
        activeInvestments: withdrawalSummary.activeInvestmentsTotal,
        totalEarnings: totalProfitEarned,
        totalWithdraw: withdrawalSummary.totalWithdrawn,
        pendingWithdraw: withdrawalSummary.pendingWithdrawals,
        lastDeposit,
        lastWithdraw,
        investmentProfitsEarned,
        totalInvestedCapital: withdrawalSummary.totalInvestedCapital,
        activeInvestmentsCount: activeRunningPlans.length,
        totalShareholdings,
        portfolioValuation: withdrawalSummary.portfolioValuation,
        effectivePortfolioValue: withdrawalSummary.effectivePortfolioValue,
        valuationProfit,
        referralProfitEarned,
        totalProfitEarned,
        totalProfitPercent,
        expectedActiveReturn,
        declaredDividendsPending: Number(declaredDividendsPending.toFixed(2)),
        cashBalance: withdrawalSummary.cashBalance,
        availableCashBalance: withdrawalSummary.availableCashBalance,
        pendingRequestsCount,
        completedInvestmentsCount,
        totalDividendsDistributed: withdrawalSummary.totalDividendsDistributed,
        availableBalance: withdrawalSummary.availableBalance,
        pendingWithdrawals: withdrawalSummary.pendingWithdrawals,
        totalWithdrawn: withdrawalSummary.totalWithdrawn,
        unreadNotificationsCount: Number(unreadRow?.count || 0),
      },
      runningInvestments,
      activeInvestments,
      activityFeed: activityFeed.slice(0, 40),
      portfolios,
      recentRequests: requests.slice(0, 10),
      recentDeposits,
      latestKycSubmission: latestKycSubmission || null,
      dividends: dividends.slice(0, 20),
      recentReferralCommissions: mappedReferralCommissions,
      recentTransactions,
      notifications,
      availableOfferings,
      withdrawals,
      payoutMethods,
    });
  } catch (err) {
    next(err);
  }
});

investorRouter.get('/offerings', async (_req, res, next) => {
  try {
    const db = getDb();
    const offerings = await db('share_offerings').where({ status: 'published' }).orderBy('created_at', 'desc');
    const docs = await db('offering_documents')
      .where({ is_public: true })
      .select('id', 'offering_id', 'title', 'document_type', 'original_filename', 'summary_notes', 'created_at');
    const docsByOffering = new Map<number, any[]>();
    for (const d of docs) {
      const list = docsByOffering.get(d.offering_id) || [];
      list.push(d);
      docsByOffering.set(d.offering_id, list);
    }
    res.json({
      offerings: offerings.map((o: any) => ({ ...o, documents: docsByOffering.get(o.id) || [] })),
    });
  } catch (err) {
    next(err);
  }
});

investorRouter.post('/offerings/:id/eligibility', async (req, res, next) => {
  try {
    const offeringId = Number(req.params.id);
    const rawAmount = req.body?.amount !== undefined ? Number(req.body.amount) : undefined;
    const rawQuantity = req.body?.quantity !== undefined ? Number(req.body.quantity) : undefined;
    const result = await evaluateEligibility(req.authUser!.id, offeringId, {
      amount: rawAmount,
      quantity: rawQuantity,
    });
    if (!result.found) {
      res.status(404).json({ error: 'Investment plan not found.' });
      return;
    }

    const db = getDb();
    await db('investment_eligibility_records').insert({
      user_id: req.authUser!.id,
      offering_id: offeringId,
      kyc_verified: result.kycVerified,
      account_active: result.accountActive,
      quantity_within_limits: result.quantityWithinLimits,
      shares_available: result.sharesAvailable,
      eligible: result.eligible,
      evaluation_summary: result.summary,
    });

    res.json({
      eligible: result.eligible,
      kycVerified: result.kycVerified,
      accountActive: result.accountActive,
      quantityWithinLimits: result.quantityWithinLimits,
      sharesAvailable: result.sharesAvailable,
      summary: result.summary,
      calculatedTotal: result.effectiveAmount,
      currency: result.offering?.currency || 'USD',
    });
  } catch (err) {
    next(err);
  }
});

const createInvestmentSchema = z
  .object({
    offeringId: z.number().int().positive(),
    amount: z.number().positive().optional(),
    quantity: z.number().int().positive().optional(),
    saveAsDraft: z.boolean().optional().default(false),
    termsConfirmed: z.boolean(),
    investorNotes: z.string().trim().max(1000).optional().default(''),
    idempotencyKey: z.string().trim().min(8).max(128).optional(),
  })
  .refine((d) => d.amount !== undefined || d.quantity !== undefined, {
    message: 'Investment amount is required.',
  });

investorRouter.get('/investments', async (req, res, next) => {
  try {
    const db = getDb();
    const userId = req.authUser!.id;
    const requests = await db('investment_requests')
      .join('share_offerings', 'investment_requests.offering_id', 'share_offerings.id')
      .where('investment_requests.user_id', userId)
      .orderBy('investment_requests.created_at', 'desc')
      .select(
        'investment_requests.*',
        'share_offerings.title as offering_title',
        'share_offerings.reference_code as offering_reference',
        'share_offerings.sector as offering_sector'
      );

    const payments = await db('payment_submissions')
      .join('payment_methods', 'payment_submissions.payment_method_id', 'payment_methods.id')
      .where('payment_submissions.user_id', userId)
      .orderBy('payment_submissions.created_at', 'desc')
      .select(
        'payment_submissions.*',
        'payment_methods.name as payment_method_name',
        'payment_methods.code as payment_method_code',
        'payment_methods.network as payment_network'
      );

    const paymentsByReq = new Map<number, any[]>();
    for (const p of payments) {
      const list = paymentsByReq.get(p.investment_request_id) || [];
      list.push(p);
      paymentsByReq.set(p.investment_request_id, list);
    }

    res.json({
      requests: requests.map((r: any) => ({
        ...r,
        payments: paymentsByReq.get(r.id) || [],
      })),
    });
  } catch (err) {
    next(err);
  }
});

investorRouter.get('/investments/:id', async (req, res, next) => {
  try {
    const db = getDb();
    const userId = req.authUser!.id;
    const requestId = Number(req.params.id);
    if (!Number.isFinite(requestId) || requestId <= 0) {
      res.status(400).json({ error: 'Invalid investment request ID.' });
      return;
    }

    const requestRow = await db('investment_requests')
      .join('share_offerings', 'investment_requests.offering_id', 'share_offerings.id')
      .where({ 'investment_requests.id': requestId, 'investment_requests.user_id': userId })
      .select(
        'investment_requests.*',
        'share_offerings.title as offering_title',
        'share_offerings.reference_code as offering_reference',
        'share_offerings.sector as offering_sector',
        'share_offerings.roi_percent as roi_percent',
        'share_offerings.duration_unit as duration_unit',
        'share_offerings.duration_value as duration_value',
        'share_offerings.duration_months as duration_months',
        'share_offerings.duration_days as duration_days',
        'share_offerings.duration_hours as duration_hours'
      )
      .first();

    if (!requestRow) {
      res.status(404).json({ error: 'Investment request not found.' });
      return;
    }

    const payments = await db('payment_submissions')
      .join('payment_methods', 'payment_submissions.payment_method_id', 'payment_methods.id')
      .where({ 'payment_submissions.investment_request_id': requestRow.id, 'payment_submissions.user_id': userId })
      .orderBy('payment_submissions.created_at', 'desc')
      .select(
        'payment_submissions.*',
        'payment_methods.name as payment_method_name',
        'payment_methods.code as payment_method_code',
        'payment_methods.network as payment_network'
      );

    res.json({ request: { ...requestRow, payments } });
  } catch (err) {
    next(err);
  }
});

investorRouter.post('/investments', async (req, res, next) => {
  try {
    const parsed = createInvestmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid investment request.' });
      return;
    }

    const db = getDb();
    const userId = req.authUser!.id;

    if (parsed.data.idempotencyKey) {
      const dup = await db('investment_requests')
        .where({ user_id: userId, idempotency_key: parsed.data.idempotencyKey })
        .first();
      if (dup) {
        res.status(200).json({ ok: true, request: dup, deduplicated: true });
        return;
      }
    }

    if (!parsed.data.saveAsDraft && !parsed.data.termsConfirmed) {
      res.status(400).json({ error: 'You must confirm offering terms and risk disclosures before submitting.' });
      return;
    }

    const elig = await evaluateEligibility(userId, parsed.data.offeringId, {
      amount: parsed.data.amount,
      quantity: parsed.data.quantity,
    });
    if (!elig.found || !elig.offering) {
      res.status(404).json({ error: 'Investment plan not found.' });
      return;
    }

    if (!parsed.data.saveAsDraft && !elig.eligible) {
      res.status(400).json({ error: elig.summary });
      return;
    }

    const unitPrice = Number(elig.offering.share_price);
    const totalAmount = elig.effectiveAmount;
    const requestedQuantity = elig.effectiveQuantity;
    const requestReference = generateReference('RINV-REQ');
    const initialStatus = parsed.data.saveAsDraft ? 'draft' : 'awaiting_payment';

    let createdId = 0;
    await db.transaction(async (trx) => {
      const [id] = await trx('investment_requests').insert({
        request_reference: requestReference,
        user_id: userId,
        offering_id: elig.offering.id,
        requested_quantity: requestedQuantity,
        unit_price: unitPrice,
        total_amount: totalAmount,
        currency: elig.offering.currency,
        status: initialStatus,
        eligibility_passed: elig.eligible,
        terms_confirmed: parsed.data.termsConfirmed,
        investor_notes: parsed.data.investorNotes || null,
        idempotency_key: parsed.data.idempotencyKey || null,
      });
      createdId = id;

      await trx('investment_eligibility_records').insert({
        investment_request_id: id,
        user_id: userId,
        offering_id: elig.offering.id,
        kyc_verified: elig.kycVerified,
        account_active: elig.accountActive,
        quantity_within_limits: elig.quantityWithinLimits,
        shares_available: elig.sharesAvailable,
        eligible: elig.eligible,
        evaluation_summary: elig.summary,
      });
    });

    const created = await db('investment_requests').where({ id: createdId }).first();

    if (initialStatus === 'awaiting_payment') {
      await createNotification({
        userId,
        category: 'investment_submission',
        title: `Investment Request Created (${requestReference})`,
        message: `Your investment request for ${elig.offering.title} (${elig.offering.currency} ${totalAmount.toLocaleString()}) is awaiting cryptocurrency payment settlement.`,
        relatedEntityType: 'investment_request',
        relatedEntityId: createdId,
      });

      await notifyAllAdmins(
        'investment_submission',
        `New Investment Request (${requestReference})`,
        `An investor submitted ${requestReference} for ${elig.offering.currency} ${totalAmount.toLocaleString()} (awaiting payment).`,
        'investment_request',
        createdId
      );
    }

    await writeAuditLog({
      actorUserId: userId,
      action: `investment_request.${initialStatus}`,
      entityType: 'investment_request',
      entityId: createdId,
      newData: { requestReference, quantity: requestedQuantity, totalAmount },
      req,
    });

    res.status(201).json({ ok: true, request: created });
  } catch (err) {
    next(err);
  }
});

investorRouter.post('/investments/:id/submit', async (req, res, next) => {
  try {
    const db = getDb();
    const userId = req.authUser!.id;
    const reqRow = await db('investment_requests').where({ id: Number(req.params.id), user_id: userId }).first();
    if (!reqRow) {
      res.status(404).json({ error: 'Investment request not found.' });
      return;
    }
    if (reqRow.status !== 'draft') {
      res.status(400).json({ error: 'Only draft investment requests can be submitted.' });
      return;
    }

    const elig = await evaluateEligibility(userId, reqRow.offering_id, {
      amount: Number(reqRow.total_amount),
      quantity: Number(reqRow.requested_quantity),
    });
    if (!elig.eligible) {
      res.status(400).json({ error: elig.summary });
      return;
    }

    await db('investment_requests').where({ id: reqRow.id }).update({
      status: 'awaiting_payment',
      eligibility_passed: true,
      terms_confirmed: true,
      updated_at: new Date(),
    });

    await createNotification({
      userId,
      category: 'investment_submission',
      title: `Investment Request Ready for Payment (${reqRow.request_reference})`,
      message: `Your draft investment request ${reqRow.request_reference} has been submitted and is awaiting payment settlement.`,
      relatedEntityType: 'investment_request',
      relatedEntityId: reqRow.id,
    });

    await notifyAllAdmins(
      'investment_submission',
      `New Investment Request (${reqRow.request_reference})`,
      `Investment request ${reqRow.request_reference} was submitted (awaiting payment).`,
      'investment_request',
      reqRow.id
    );

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

investorRouter.post('/investments/:id/cancel', async (req, res, next) => {
  try {
    const db = getDb();
    const userId = req.authUser!.id;
    const reqRow = await db('investment_requests').where({ id: Number(req.params.id), user_id: userId }).first();
    if (!reqRow) {
      res.status(404).json({ error: 'Investment request not found.' });
      return;
    }
    if (!['draft', 'submitted', 'awaiting_payment'].includes(reqRow.status)) {
      res.status(400).json({ error: 'This investment request can no longer be cancelled.' });
      return;
    }
    await db('investment_requests').where({ id: reqRow.id }).update({
      status: 'cancelled',
      updated_at: new Date(),
    });

    await writeAuditLog({
      actorUserId: userId,
      action: 'investment_request.cancelled_by_investor',
      entityType: 'investment_request',
      entityId: reqRow.id,
      previousData: { status: reqRow.status },
      newData: { status: 'cancelled' },
      req,
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

investorRouter.get('/payment-methods', async (_req, res, next) => {
  try {
    const db = getDb();
    const [methods, wallets, settings] = await Promise.all([
      db('payment_methods').where({ is_enabled: true }).orderBy('sort_order', 'asc').orderBy('id', 'asc'),
      db('payment_wallets').where({ is_active: true }).orderBy('id', 'desc'),
      getCryptoProcessingSettings(db),
    ]);

    const enriched = await Promise.all(
      methods.map(async (m: any) => {
        const wallet = wallets.find((w: any) => w.payment_method_id === m.id) || null;
        let qrDataUrl: string | null = null;
        if (wallet?.wallet_address) {
          qrDataUrl = await QRCode.toDataURL(wallet.wallet_address, {
            width: 220,
            margin: 1,
            color: { dark: '#0B172A', light: '#FFFFFF' },
          });
        }
        return {
          ...m,
          effectiveProcessingMode: resolveEffectiveProcessingMode(m.processing_mode, settings.processingMode),
          wallet: wallet ? { ...wallet, qrDataUrl } : null,
        };
      })
    );

    res.json({
      paymentMethods: enriched.filter((m) => m.wallet !== null),
      globalProcessingMode: settings.processingMode,
    });
  } catch (err) {
    next(err);
  }
});

const depositUploadMiddleware = (req: any, res: any, next: any) => {
  if (req.is('multipart/form-data')) {
    return paymentUploader.single('evidence')(req, res, next);
  }
  return next();
};

/**
 * Unified Invest & Deposit endpoint ("I Have Made The Payment").
 * Atomically creates an investment_request + payment_submission in `verification_pending` status.
 * NEVER auto-credits balances or auto-allocates shares — requires explicit admin verification.
 */
investorRouter.post('/deposits', depositUploadMiddleware, async (req, res, next) => {
  const cleanupEvidence = () => {
    if (req.file?.path) {
      try {
        fs.unlinkSync(req.file.path);
      } catch {
        // Ignore cleanup errors
      }
    }
  };

  try {
    let verifiedEvidenceMime: string | null = null;
    if (req.file) {
      try {
        const verified = verifyDiskFileMagicBytes(req.file);
        verifiedEvidenceMime = verified.mime;
      } catch (fileErr: any) {
        cleanupEvidence();
        res.status(400).json({ error: fileErr?.message || 'Unsupported payment evidence file content.' });
        return;
      }
    }

    const db = getDb();
    const userId = req.authUser!.id;
    const offeringId = Number(req.body?.offeringId);
    const amount = Number(req.body?.amount);
    const paymentMethodId = Number(req.body?.paymentMethodId);
    const transactionHashInput = String(req.body?.transactionHash || '').trim();
    const senderWalletAddress = String(req.body?.senderWalletAddress || '').trim();
    const investorNotes = String(req.body?.investorNotes || '').trim().slice(0, 1000);
    const idempotencyKey = String(req.body?.idempotencyKey || '').trim().slice(0, 128);

    if (!Number.isInteger(offeringId) || offeringId <= 0) {
      cleanupEvidence();
      res.status(400).json({ error: 'Please select a valid investment plan.' });
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      cleanupEvidence();
      res.status(400).json({ error: 'Please enter a valid deposit amount in USD.' });
      return;
    }
    if (!Number.isInteger(paymentMethodId) || paymentMethodId <= 0) {
      cleanupEvidence();
      res.status(400).json({ error: 'Please select an active cryptocurrency payment method.' });
      return;
    }
    if (transactionHashInput.length > 191) {
      cleanupEvidence();
      res.status(400).json({ error: 'Transaction hash / reference cannot exceed 191 characters.' });
      return;
    }
    if (containsForbiddenSecretMaterial(transactionHashInput) || containsForbiddenSecretMaterial(senderWalletAddress)) {
      cleanupEvidence();
      res.status(400).json({
        error: 'Security protection: never enter recovery phrases, private keys, or wallet passwords.',
      });
      return;
    }

    if (idempotencyKey.length >= 8) {
      const existingReq = await db('investment_requests')
        .where({ user_id: userId, idempotency_key: idempotencyKey })
        .first();
      if (existingReq) {
        cleanupEvidence();
        const existingPay = await db('payment_submissions')
          .where({ investment_request_id: existingReq.id, user_id: userId })
          .orderBy('id', 'desc')
          .first();
        res.status(200).json({
          ok: true,
          deduplicated: true,
          requestReference: existingReq.request_reference,
          paymentReference: existingPay?.payment_reference || null,
          status: existingPay?.status || 'verification_pending',
          request: existingReq,
          payment: existingPay || null,
        });
        return;
      }
    }

    const elig = await evaluateEligibility(userId, offeringId, { amount });
    if (!elig.found || !elig.offering) {
      cleanupEvidence();
      res.status(404).json({ error: 'Selected investment plan was not found.' });
      return;
    }
    if (!elig.eligible) {
      cleanupEvidence();
      res.status(400).json({ error: elig.summary });
      return;
    }

    const method = await db('payment_methods').where({ id: paymentMethodId, is_enabled: true }).first();
    const wallet = await db('payment_wallets')
      .where({ payment_method_id: paymentMethodId, is_active: true })
      .orderBy('id', 'desc')
      .first();
    if (!method || !wallet) {
      cleanupEvidence();
      res.status(400).json({ error: 'Selected payment method is not currently active.' });
      return;
    }

    const requestReference = generateReference('RINV-REQ');
    const paymentReference = generateReference('RINV-PAY');
    const storedTxRef = transactionHashInput || paymentReference;
    const unitPrice = Number(elig.offering.share_price);
    const totalAmount = elig.effectiveAmount;
    const requestedQuantity = elig.effectiveQuantity;

    let createdRequestId = 0;
    let createdPaymentId = 0;

    await db.transaction(async (trx) => {
      const [reqId] = await trx('investment_requests').insert({
        request_reference: requestReference,
        user_id: userId,
        offering_id: elig.offering.id,
        requested_quantity: requestedQuantity,
        unit_price: unitPrice,
        total_amount: totalAmount,
        currency: elig.offering.currency || 'USD',
        status: 'payment_verification_pending',
        eligibility_passed: true,
        terms_confirmed: true,
        investor_notes: investorNotes || null,
        idempotency_key: idempotencyKey.length >= 8 ? idempotencyKey : null,
      });
      createdRequestId = reqId;

      await trx('investment_eligibility_records').insert({
        investment_request_id: reqId,
        user_id: userId,
        offering_id: elig.offering.id,
        kyc_verified: elig.kycVerified,
        account_active: elig.accountActive,
        quantity_within_limits: elig.quantityWithinLimits,
        shares_available: elig.sharesAvailable,
        eligible: true,
        evaluation_summary: elig.summary,
      });

      const [payId] = await trx('payment_submissions').insert({
        payment_reference: paymentReference,
        investment_request_id: reqId,
        user_id: userId,
        payment_method_id: method.id,
        payment_wallet_id: wallet.id,
        expected_amount: totalAmount,
        currency: elig.offering.currency || 'USD',
        submitted_amount: totalAmount,
        transaction_hash: storedTxRef,
        sender_wallet_address: senderWalletAddress || null,
        evidence_filename: req.file?.originalname || null,
        evidence_storage_path: req.file?.path || null,
        evidence_mime_type: verifiedEvidenceMime || req.file?.mimetype || null,
        status: 'verification_pending',
        processing_mode: 'manual',
        verification_channel: 'manual_treasury_review',
        verification_notes: 'Deposit submitted via Invest & Deposit form. Awaiting administrative verification.',
        investor_notes: investorNotes || null,
      });
      createdPaymentId = payId;
    });

    const [createdRequest, createdPayment] = await Promise.all([
      db('investment_requests').where({ id: createdRequestId }).first(),
      db('payment_submissions').where({ id: createdPaymentId }).first(),
    ]);

    await createNotification({
      userId,
      category: 'payment_submission',
      title: `Deposit Pending Verification (${paymentReference})`,
      message: `Your deposit of ${elig.offering.currency || 'USD'} ${totalAmount.toLocaleString()} for ${elig.offering.title} via ${method.name} (${method.network}) has been logged and is pending treasury verification.`,
      relatedEntityType: 'payment_submission',
      relatedEntityId: createdPaymentId,
    });

    await notifyAllAdmins(
      'payment_submission',
      `New Deposit Pending Verification (${paymentReference})`,
      `Investor submitted ${elig.offering.currency || 'USD'} ${totalAmount.toLocaleString()} for ${elig.offering.title} via ${method.name} (${method.network}). Administrative approval required.`,
      'payment_submission',
      createdPaymentId
    );

    await writeAuditLog({
      actorUserId: userId,
      action: 'deposit.submitted_pending_verification',
      entityType: 'payment_submission',
      entityId: createdPaymentId,
      newData: {
        requestReference,
        paymentReference,
        offeringId: elig.offering.id,
        offeringTitle: elig.offering.title,
        totalAmount,
        paymentMethod: method.code,
        network: method.network,
        hasUserTxHash: Boolean(transactionHashInput),
      },
      req,
    });

    res.status(201).json({
      ok: true,
      requestReference,
      paymentReference,
      status: 'verification_pending',
      request: createdRequest,
      payment: createdPayment,
    });
  } catch (err) {
    cleanupEvidence();
    next(err);
  }
});

investorRouter.post('/investments/from-balance', async (req, res, next) => {
  try {
    const schema = z.object({
      offeringId: z.coerce.number().int().positive('Please select a valid investment plan.'),
      amount: z.coerce.number().positive('Please enter a valid investment amount in USD.'),
      termsConfirmed: z.boolean(),
      investorNotes: z.string().trim().max(1000).optional().default(''),
      idempotencyKey: z.string().trim().min(8).max(128).optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid balance investment request.' });
      return;
    }

    if (!parsed.data.termsConfirmed) {
      res.status(400).json({ error: 'Please confirm that you have reviewed the investment plan terms.' });
      return;
    }

    const db = getDb();
    const userId = req.authUser!.id;
    await processMaturedInvestments(db, userId);

    if (parsed.data.idempotencyKey) {
      const existingReq = await db('investment_requests')
        .where({ user_id: userId, idempotency_key: parsed.data.idempotencyKey })
        .first();
      if (existingReq) {
        const alloc = await db('share_allocations').where({ investment_request_id: existingReq.id }).first();
        const summary = await computeInvestorWithdrawableSummary(db, userId);
        res.status(200).json({
          ok: true,
          deduplicated: true,
          requestReference: existingReq.request_reference,
          allocationReference: alloc?.allocation_reference || null,
          amount: Number(existingReq.total_amount),
          currency: existingReq.currency,
          summary,
        });
        return;
      }
    }

    const elig = await evaluateEligibility(userId, parsed.data.offeringId, { amount: parsed.data.amount });
    if (!elig.found || !elig.offering) {
      res.status(404).json({ error: 'Selected investment plan was not found.' });
      return;
    }
    if (!elig.eligible) {
      res.status(400).json({ error: elig.summary });
      return;
    }

    const totalAmount = elig.effectiveAmount;
    const unitPrice = Number(elig.offering.share_price);
    const requestedQuantity = elig.effectiveQuantity;
    const requestReference = generateReference('RINV-REQ');
    const now = new Date();

    let createdRequestId = 0;
    let allocationSummary: { allocationRef: string; txRef: string; offeringTitle: string } | null = null;

    try {
      await db.transaction(async (trx) => {
        const summary = await computeInvestorWithdrawableSummary(trx, userId);
        if (summary.availableCashBalance + 0.001 < totalAmount) {
          throw new Error(
            `INSUFFICIENT_BALANCE: Available funded balance ($${summary.availableCashBalance.toLocaleString()}) is below the requested amount ($${totalAmount.toLocaleString()}).`
          );
        }

        const nextCashBalance = Math.max(0, Number((summary.cashBalance - totalAmount).toFixed(2)));
        const updatedProfile = await trx('investor_profiles')
          .where({ user_id: userId })
          .where('cash_balance', '>=', totalAmount)
          .update({
            cash_balance: nextCashBalance,
            updated_at: now,
          });

        if (!updatedProfile) {
          throw new Error('INSUFFICIENT_BALANCE: Concurrent balance update detected. Please verify your balance.');
        }

        const [reqId] = await trx('investment_requests').insert({
          request_reference: requestReference,
          user_id: userId,
          offering_id: elig.offering.id,
          requested_quantity: requestedQuantity,
          unit_price: unitPrice,
          total_amount: totalAmount,
          currency: elig.offering.currency || 'USD',
          status: 'approved',
          eligibility_passed: true,
          terms_confirmed: true,
          investor_notes: parsed.data.investorNotes || 'Funded from dashboard cash balance',
          admin_notes: 'Settled from investor funded cash balance',
          reviewed_at: now,
        });
        createdRequestId = reqId;

        await trx('investment_eligibility_records').insert({
          investment_request_id: reqId,
          user_id: userId,
          offering_id: elig.offering.id,
          kyc_verified: elig.kycVerified,
          account_active: elig.accountActive,
          quantity_within_limits: elig.quantityWithinLimits,
          shares_available: elig.sharesAvailable,
          eligible: true,
          evaluation_summary: elig.summary,
        });

        await trx('portfolio_transactions').insert({
          transaction_reference: generateReference('RINV-TX'),
          user_id: userId,
          offering_id: elig.offering.id,
          investment_request_id: reqId,
          transaction_type: 'balance_investment',
          quantity: 0,
          unit_price: 0,
          amount: -totalAmount,
          currency: elig.offering.currency || 'USD',
          accounting_reference: requestReference,
          description: `Invested from dashboard cash balance into ${elig.offering.title}`,
          recorded_by: userId,
          occurred_at: now,
        });

        const requestRow = await trx('investment_requests').where({ id: reqId }).first();
        allocationSummary = await executeShareAllocationTx(trx, requestRow, null, userId);
      });
    } catch (txErr: any) {
      if (txErr?.message?.startsWith('INSUFFICIENT_BALANCE:')) {
        res.status(400).json({ error: txErr.message.replace('INSUFFICIENT_BALANCE:', '').trim() });
        return;
      }
      throw txErr;
    }

    await createNotification({
      userId,
      category: 'investment_allocation',
      title: `Plan Subscribed from Balance (${requestReference})`,
      message: `Your investment of ${elig.offering.currency || 'USD'} ${totalAmount.toLocaleString()} into ${elig.offering.title} was settled from your dashboard balance (${allocationSummary!.allocationRef}).`,
      relatedEntityType: 'investment_request',
      relatedEntityId: createdRequestId,
    });

    await notifyAllAdmins(
      'investment_allocation',
      `Balance Plan Investment (${requestReference})`,
      `Investor allocated ${elig.offering.currency || 'USD'} ${totalAmount.toLocaleString()} into ${elig.offering.title} from funded account balance.`,
      'investment_request',
      createdRequestId
    );

    await writeAuditLog({
      actorUserId: userId,
      action: 'investment.settled_from_balance',
      entityType: 'investment_request',
      entityId: createdRequestId,
      newData: {
        requestReference,
        allocationRef: allocationSummary!.allocationRef,
        offeringId: elig.offering.id,
        offeringTitle: elig.offering.title,
        totalAmount,
      },
      req,
    });

    const summary = await computeInvestorWithdrawableSummary(db, userId);
    res.status(201).json({
      ok: true,
      requestReference,
      allocationReference: allocationSummary!.allocationRef,
      offeringTitle: elig.offering.title,
      amount: totalAmount,
      currency: elig.offering.currency || 'USD',
      status: 'completed',
      summary,
    });
  } catch (err) {
    next(err);
  }
});

investorRouter.post('/payments', paymentUploader.single('evidence'), async (req, res, next) => {
  const cleanupEvidence = () => {
    if (req.file?.path) {
      try {
        fs.unlinkSync(req.file.path);
      } catch {
        // Ignore cleanup errors
      }
    }
  };
  try {
    let verifiedEvidenceMime: string | null = null;
    if (req.file) {
      try {
        const verified = verifyDiskFileMagicBytes(req.file);
        verifiedEvidenceMime = verified.mime;
      } catch (fileErr: any) {
        res.status(400).json({ error: fileErr?.message || 'Unsupported payment evidence file content.' });
        return;
      }
    }

    const db = getDb();
    const userId = req.authUser!.id;
    const investmentRequestId = Number(req.body?.investmentRequestId);
    const paymentMethodId = Number(req.body?.paymentMethodId);
    const submittedAmount = Number(req.body?.submittedAmount);
    const transactionHash = String(req.body?.transactionHash || '').trim();
    const senderWalletAddress = String(req.body?.senderWalletAddress || '').trim();
    const investorNotes = String(req.body?.investorNotes || '').trim();

    if (!investmentRequestId || !paymentMethodId || !transactionHash || transactionHash.length < 12) {
      cleanupEvidence();
      res.status(400).json({ error: 'Valid investment request, payment method, and blockchain transaction hash are required.' });
      return;
    }

    const reqRow = await db('investment_requests').where({ id: investmentRequestId, user_id: userId }).first();
    if (!reqRow) {
      cleanupEvidence();
      res.status(404).json({ error: 'Investment request not found.' });
      return;
    }

    const allowedReqStatuses = ['submitted', 'under_review', 'awaiting_payment', 'payment_verification_pending'];
    if (!allowedReqStatuses.includes(reqRow.status)) {
      cleanupEvidence();
      res.status(400).json({
        error: 'Payment can only be submitted for active investment requests awaiting settlement.',
      });
      return;
    }

    const existingPending = await db('payment_submissions')
      .where({ investment_request_id: reqRow.id })
      .whereIn('status', ['submitted', 'verification_pending', 'approved'])
      .first();
    if (existingPending) {
      cleanupEvidence();
      res.status(409).json({
        error: 'A payment submission for this request is already awaiting verification or has been approved.',
      });
      return;
    }

    const method = await db('payment_methods').where({ id: paymentMethodId, is_enabled: true }).first();
    const wallet = await db('payment_wallets').where({ payment_method_id: paymentMethodId, is_active: true }).first();
    if (!method || !wallet) {
      cleanupEvidence();
      res.status(400).json({ error: 'Selected cryptocurrency payment method is not currently available.' });
      return;
    }

    const minimumAllowed = Math.min(Number(wallet.min_payment_amount || 0), Number(reqRow.total_amount || 0));
    if (Number.isNaN(submittedAmount) || submittedAmount <= 0 || submittedAmount < minimumAllowed) {
      cleanupEvidence();
      res.status(400).json({
        error: `Submitted settlement amount must be at least ${reqRow.currency} ${minimumAllowed}.`,
      });
      return;
    }

    const paymentReference = generateReference('RINV-PAY');
    const settings = await getCryptoProcessingSettings(db);
    const effectiveMode = resolveEffectiveProcessingMode(method.processing_mode, settings.processingMode);

    let autoCheck: { approved: boolean; reason: string } | null = null;
    if (effectiveMode === 'automatic') {
      autoCheck = await evaluateAutomaticCryptoVerification(db, {
        txHash: transactionHash,
        submittedAmount,
        expectedAmount: Number(reqRow.total_amount),
        minTxidLength: settings.autoMinTxidLength,
        requireFullAmount: settings.autoRequireFullAmount,
      });
    }

    const autoApproved = effectiveMode === 'automatic' && Boolean(autoCheck?.approved);
    let createdPaymentId = 0;
    let allocationSummary: any = null;
    const now = new Date();

    await db.transaction(async (trx) => {
      const [payId] = await trx('payment_submissions').insert({
        payment_reference: paymentReference,
        investment_request_id: reqRow.id,
        user_id: userId,
        payment_method_id: method.id,
        payment_wallet_id: wallet.id,
        expected_amount: reqRow.total_amount,
        currency: reqRow.currency,
        submitted_amount: submittedAmount,
        transaction_hash: transactionHash,
        sender_wallet_address: senderWalletAddress || null,
        evidence_filename: req.file?.originalname || null,
        evidence_storage_path: req.file?.path || null,
        evidence_mime_type: verifiedEvidenceMime || req.file?.mimetype || null,
        status: autoApproved ? 'approved' : 'verification_pending',
        processing_mode: autoApproved ? 'automatic' : 'manual',
        verification_channel: autoApproved ? 'automatic_settlement_engine' : 'manual_treasury_review',
        verification_notes: autoCheck?.reason || null,
        verified_at: autoApproved ? now : null,
        auto_verified_at: autoApproved ? now : null,
        investor_notes: investorNotes || null,
      });
      createdPaymentId = payId;

      if (autoApproved) {
        await trx('investment_requests').where({ id: reqRow.id }).update({
          status: 'approved',
          reviewed_at: now,
          updated_at: now,
        });
        if (settings.autoAllocateShares) {
          allocationSummary = await executeShareAllocationTx(trx, reqRow, payId, null);
        }
      } else {
        await trx('investment_requests').where({ id: reqRow.id }).update({
          status: 'payment_verification_pending',
          updated_at: now,
        });
      }
    });

    await createNotification({
      userId,
      category: autoApproved ? 'payment_approval' : 'payment_submission',
      title: autoApproved
        ? `Payment Automatically Verified (${paymentReference})`
        : `Payment Evidence Submitted (${paymentReference})`,
      message: autoApproved
        ? allocationSummary
          ? `Your cryptocurrency settlement (${transactionHash.slice(0, 16)}...) was automatically verified and allocated (${allocationSummary.allocationRef}).`
          : `Your cryptocurrency settlement (${transactionHash.slice(0, 16)}...) was automatically verified.`
        : `Your cryptocurrency settlement reference (${transactionHash.slice(0, 16)}...) has been logged and is pending manual treasury verification.`,
      relatedEntityType: 'payment_submission',
      relatedEntityId: createdPaymentId,
    });

    await notifyAllAdmins(
      autoApproved ? 'payment_approval' : 'payment_submission',
      autoApproved
        ? `Crypto Payment Auto-Settled (${paymentReference})`
        : `Crypto Payment Pending Verification (${paymentReference})`,
      autoApproved
        ? `Payment ${paymentReference} for request ${reqRow.request_reference} via ${method.name} was automatically verified and settled.`
        : `Payment ${paymentReference} submitted for request ${reqRow.request_reference} via ${method.name}. Manual treasury verification required.`,
      'payment_submission',
      createdPaymentId
    );

    await writeAuditLog({
      actorUserId: userId,
      action: autoApproved ? 'payment.auto_processed' : 'payment.submitted',
      entityType: 'payment_submission',
      entityId: createdPaymentId,
      newData: {
        paymentReference,
        transactionHash,
        method: method.code,
        processingMode: autoApproved ? 'automatic' : 'manual',
        allocationSummary,
      },
      req,
    });

    res.status(201).json({
      ok: true,
      paymentReference,
      status: autoApproved ? 'approved' : 'verification_pending',
      processingMode: autoApproved ? 'automatic' : 'manual',
      autoProcessed: autoApproved,
      allocationSummary,
      reviewReason: !autoApproved && autoCheck ? autoCheck.reason : undefined,
    });
  } catch (err) {
    cleanupEvidence();
    next(err);
  }
});

investorRouter.get('/payments/:id/evidence', async (req, res, next) => {
  try {
    const paymentId = Number(req.params.id);
    if (!Number.isInteger(paymentId) || paymentId <= 0) {
      res.status(400).json({ error: 'Invalid payment identifier.' });
      return;
    }
    const db = getDb();
    const row = await db('payment_submissions')
      .where({ id: paymentId, user_id: req.authUser!.id })
      .first();
    if (!row || !row.evidence_storage_path) {
      res.status(404).json({ error: 'Payment evidence file not found.' });
      return;
    }
    const safePath = resolveSafeStoragePath(row.evidence_storage_path);
    if (!safePath) {
      res.status(404).json({ error: 'Evidence file missing from storage.' });
      return;
    }
    sendSafePrivateFile(res, safePath, {
      filename: row.evidence_filename || 'payment-evidence',
      mimeType: row.evidence_mime_type,
      inline: false,
    });
  } catch (err) {
    next(err);
  }
});

investorRouter.get('/kyc', async (req, res, next) => {
  try {
    const db = getDb();
    const userId = req.authUser!.id;
    const profile = await db('investor_profiles').where({ user_id: userId }).first();
    const submissions = await db('kyc_submissions').where({ user_id: userId }).orderBy('created_at', 'desc');
    const documents = await db('kyc_documents')
      .where({ user_id: userId })
      .select('id', 'kyc_submission_id', 'category', 'original_filename', 'mime_type', 'file_size', 'created_at');
    const history = submissions.length
      ? await db('kyc_status_history')
          .whereIn(
            'kyc_submission_id',
            submissions.map((s: any) => s.id)
          )
          .orderBy('created_at', 'desc')
      : [];

    const hasPendingSubmission = submissions.some((s: any) => ['submitted', 'under_review'].includes(s.status));

    res.json({
      kycStatus: profile?.kyc_status || 'not_submitted',
      hasPendingSubmission,
      supportedWalletProviders: SUPPORTED_WALLET_PROVIDERS,
      submissions,
      documents,
      history,
    });
  } catch (err) {
    next(err);
  }
});

investorRouter.post('/kyc/wallet-challenge', async (req, res, next) => {
  try {
    const rawAddress = String(req.body?.walletAddress || '').trim();
    if (rawAddress && containsForbiddenSecretMaterial(rawAddress)) {
      res.status(400).json({
        error:
          'Security protection: never enter recovery phrases, private keys, or wallet passwords. Only public wallet addresses are accepted.',
      });
      return;
    }
    if (rawAddress) {
      const validated = validatePublicWalletAddress(rawAddress);
      if (!validated.valid) {
        res.status(400).json({ error: validated.error });
        return;
      }
    }

    const provider = resolveWalletProvider(String(req.body?.walletProvider || ''));
    if (!provider) {
      res.status(400).json({ error: 'Please select a supported wallet provider.' });
      return;
    }

    const db = getDb();
    const userId = req.authUser!.id;
    const profile = await db('investor_profiles').where({ user_id: userId }).first();
    const nonce = generateOpaqueToken(16);
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + 15 * 60 * 1000);
    const message = buildKycWalletChallengeMessage({
      accountNumber: profile?.account_number || `INV-${userId}`,
      walletProviderName: provider.name,
      nonce,
      issuedAtIso: issuedAt.toISOString(),
    });

    const [challengeId] = await db('kyc_wallet_challenges').insert({
      user_id: userId,
      wallet_provider: provider.id,
      nonce,
      message,
      verification_status: 'pending',
      expires_at: expiresAt,
    });

    res.status(201).json({
      ok: true,
      challengeId,
      walletProvider: provider.id,
      walletProviderName: provider.name,
      nonce,
      message,
      expiresAt: expiresAt.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

investorRouter.post('/kyc/wallet-verify', async (req, res, next) => {
  try {
    const rawProvider = String(req.body?.walletProvider || '');
    const rawAddress = String(req.body?.walletAddress || '').trim();
    const rawNetwork = String(req.body?.walletNetwork || '').trim().slice(0, 64);
    const rawSignature = String(req.body?.signature || '').trim();
    const challengeId = req.body?.challengeId ? Number(req.body.challengeId) : null;

    if (containsForbiddenSecretMaterial(rawAddress) || containsForbiddenSecretMaterial(rawSignature)) {
      res.status(400).json({
        error:
          'Security protection: never enter recovery phrases, private keys, or wallet passwords. Only public wallet addresses and cryptographic message signatures are accepted.',
      });
      return;
    }

    const provider = resolveWalletProvider(rawProvider);
    if (!provider) {
      res.status(400).json({ error: 'Please select a supported wallet provider.' });
      return;
    }

    const validatedAddress = validatePublicWalletAddress(rawAddress);
    if (!validatedAddress.valid) {
      res.status(400).json({ error: validatedAddress.error });
      return;
    }

    const db = getDb();
    const userId = req.authUser!.id;
    const now = new Date();
    const resolvedNetwork = rawNetwork || validatedAddress.detectedNetwork;

    if (rawSignature) {
      if (!challengeId || !Number.isInteger(challengeId) || challengeId <= 0) {
        res.status(400).json({ error: 'A valid verification challenge is required for signature verification.' });
        return;
      }
      const challenge = await db('kyc_wallet_challenges')
        .where({ id: challengeId, user_id: userId })
        .first();
      if (!challenge) {
        res.status(404).json({ error: 'Wallet verification challenge not found.' });
        return;
      }
      if (new Date(challenge.expires_at).getTime() < Date.now()) {
        res.status(400).json({ error: 'Wallet verification challenge has expired. Please start verification again.' });
        return;
      }
      if (!validatedAddress.isEvm) {
        res.status(400).json({ error: 'Cryptographic EIP-191 signature verification requires an EVM public address (0x...).' });
        return;
      }

      const recovered = recoverPersonalSignAddress(challenge.message, rawSignature);
      if (!recovered || recovered.toLowerCase() !== validatedAddress.normalizedAddress.toLowerCase()) {
        res.status(400).json({
          error: 'Cryptographic wallet signature did not match the connected wallet address. Please retry signing.',
        });
        return;
      }

      const signatureFingerprint = sha256(`${challenge.nonce}:${rawSignature.toLowerCase()}`);
      await db('kyc_wallet_challenges')
        .where({ id: challenge.id })
        .update({
          wallet_provider: provider.id,
          wallet_address: validatedAddress.normalizedAddress,
          wallet_network: resolvedNetwork,
          verification_status: 'signature_verified',
          signature_hash: signatureFingerprint,
          verified_at: now,
        });

      await writeAuditLog({
        actorUserId: userId,
        action: 'kyc.wallet_signature_verified',
        entityType: 'kyc_wallet_challenge',
        entityId: challenge.id,
        newData: {
          walletProvider: provider.id,
          walletAddress: validatedAddress.normalizedAddress,
          walletNetwork: resolvedNetwork,
        },
        req,
      });

      res.json({
        ok: true,
        challengeId: challenge.id,
        walletProvider: provider.id,
        walletProviderName: provider.name,
        walletAddress: validatedAddress.normalizedAddress,
        walletNetwork: resolvedNetwork,
        verificationStatus: 'signature_verified',
        verifiedAt: now.toISOString(),
      });
      return;
    }

    // Hardware / mobile wallet public-address-only verification (no browser extension signature)
    let savedChallengeId = challengeId;
    if (challengeId && Number.isInteger(challengeId) && challengeId > 0) {
      const existingChallenge = await db('kyc_wallet_challenges')
        .where({ id: challengeId, user_id: userId })
        .first();
      if (existingChallenge) {
        await db('kyc_wallet_challenges')
          .where({ id: existingChallenge.id })
          .update({
            wallet_provider: provider.id,
            wallet_address: validatedAddress.normalizedAddress,
            wallet_network: resolvedNetwork,
            verification_status: 'address_submitted',
            verified_at: now,
          });
        savedChallengeId = existingChallenge.id;
      } else {
        savedChallengeId = null;
      }
    }

    if (!savedChallengeId) {
      const nonce = generateOpaqueToken(16);
      const profile = await db('investor_profiles').where({ user_id: userId }).first();
      const message = buildKycWalletChallengeMessage({
        accountNumber: profile?.account_number || `INV-${userId}`,
        walletProviderName: provider.name,
        nonce,
        issuedAtIso: now.toISOString(),
      });
      const [newId] = await db('kyc_wallet_challenges').insert({
        user_id: userId,
        wallet_provider: provider.id,
        wallet_address: validatedAddress.normalizedAddress,
        wallet_network: resolvedNetwork,
        nonce,
        message,
        verification_status: 'address_submitted',
        expires_at: new Date(now.getTime() + 60 * 60 * 1000),
        verified_at: now,
      });
      savedChallengeId = newId;
    }

    await writeAuditLog({
      actorUserId: userId,
      action: 'kyc.wallet_address_linked',
      entityType: 'kyc_wallet_challenge',
      entityId: savedChallengeId,
      newData: {
        walletProvider: provider.id,
        walletAddress: validatedAddress.normalizedAddress,
        walletNetwork: resolvedNetwork,
      },
      req,
    });

    res.json({
      ok: true,
      challengeId: savedChallengeId,
      walletProvider: provider.id,
      walletProviderName: provider.name,
      walletAddress: validatedAddress.normalizedAddress,
      walletNetwork: resolvedNetwork,
      verificationStatus: 'address_submitted',
      verifiedAt: now.toISOString(),
    });
  } catch (err) {
    next(err);
  }
});

const kycUploadMiddleware = (req: any, res: any, next: any) => {
  if (req.is('multipart/form-data')) {
    return kycUploader.fields([
      { name: 'identityDocument', maxCount: 1 },
      { name: 'addressProofDocument', maxCount: 1 },
      { name: 'supportingDocument', maxCount: 1 },
    ])(req, res, next);
  }
  return next();
};

investorRouter.post('/kyc', kycUploadMiddleware, async (req, res, next) => {
  const savedFiles: SavedPrivateFile[] = [];
  const cleanupUploadedFiles = () => {
    for (const f of savedFiles) {
      if (f?.path) {
        try {
          fs.unlinkSync(f.path);
        } catch {
          // Ignore cleanup errors
        }
      }
    }
  };

  try {
    const files = req.files as Record<string, Express.Multer.File[]> | undefined;
    let idDoc: SavedPrivateFile | undefined = files?.identityDocument?.[0];
    let addrDoc: SavedPrivateFile | undefined = files?.addressProofDocument?.[0];
    let supDoc: SavedPrivateFile | undefined = files?.supportingDocument?.[0];

    if (idDoc) savedFiles.push(idDoc);
    if (addrDoc) savedFiles.push(addrDoc);
    if (supDoc) savedFiles.push(supDoc);

    // Inspect actual binary magic bytes on any multipart-uploaded KYC files
    try {
      for (const multipartFile of [files?.identityDocument?.[0], files?.addressProofDocument?.[0], files?.supportingDocument?.[0]]) {
        if (multipartFile) {
          const verified = verifyDiskFileMagicBytes(multipartFile);
          multipartFile.mimetype = verified.mime;
        }
      }
    } catch (fileErr: any) {
      cleanupUploadedFiles();
      res.status(400).json({ error: fileErr?.message || 'Unsupported KYC document file content.' });
      return;
    }

    const db = getDb();
    const userId = req.authUser!.id;
    const profile = await db('investor_profiles').where({ user_id: userId }).first();
    if (profile?.kyc_status === 'approved') {
      cleanupUploadedFiles();
      res.status(409).json({
        error: 'Your account KYC is permanently approved. No further identity verification is required.',
      });
      return;
    }

    const activePendingSubmission = await db('kyc_submissions')
      .where({ user_id: userId })
      .whereIn('status', ['submitted', 'under_review'])
      .first();
    if (activePendingSubmission) {
      cleanupUploadedFiles();
      res.status(409).json({
        error: `KYC package ${activePendingSubmission.submission_reference} is already pending compliance review. Duplicate submissions are disabled until review is completed.`,
      });
      return;
    }

    const schema = z.object({
      documentType: z.enum(['passport', 'national_id', 'drivers_licence']),
      documentNumber: z.string().trim().min(3, 'Document number must be at least 3 characters.').max(100),
      issuingCountry: z.string().trim().min(2, 'Issuing country is required.').max(100),
      expiryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Valid expiry date (YYYY-MM-DD) is required.'),
      addressProofType: z.string().trim().min(2, 'Address proof type is required.').max(80),
      investorNotes: z.string().trim().max(1000).optional().default(''),
      walletProvider: z.string().trim().max(80).optional().default(''),
      walletAddress: z.string().trim().max(191).optional().default(''),
      walletNetwork: z.string().trim().max(64).optional().default(''),
      walletChallengeId: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]).optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      cleanupUploadedFiles();
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid KYC metadata.' });
      return;
    }

    if (
      containsForbiddenSecretMaterial(parsed.data.walletAddress) ||
      containsForbiddenSecretMaterial(parsed.data.investorNotes) ||
      containsForbiddenSecretMaterial(parsed.data.documentNumber)
    ) {
      cleanupUploadedFiles();
      res.status(400).json({
        error:
          'Security protection: never enter recovery phrases, private keys, or wallet passwords in any KYC field.',
      });
      return;
    }

    // Resolve server-verified wallet linkage if supplied
    let walletProviderValue: string | null = null;
    let walletAddressValue: string | null = null;
    let walletNetworkValue: string | null = null;
    let walletVerificationStatus: string = 'not_linked';
    let walletSignatureHash: string | null = null;
    let walletVerifiedAt: Date | null = null;

    const challengeIdNum = parsed.data.walletChallengeId ? Number(parsed.data.walletChallengeId) : null;
    if (challengeIdNum) {
      const challenge = await db('kyc_wallet_challenges')
        .where({ id: challengeIdNum, user_id: userId })
        .whereIn('verification_status', ['signature_verified', 'address_submitted'])
        .first();
      if (!challenge) {
        cleanupUploadedFiles();
        res.status(400).json({ error: 'Selected wallet verification record could not be validated. Please re-verify your wallet.' });
        return;
      }
      walletProviderValue = challenge.wallet_provider;
      walletAddressValue = challenge.wallet_address;
      walletNetworkValue = challenge.wallet_network;
      walletVerificationStatus = challenge.verification_status;
      walletSignatureHash = challenge.signature_hash || null;
      walletVerifiedAt = challenge.verified_at ? new Date(challenge.verified_at) : new Date();
    } else if (parsed.data.walletProvider || parsed.data.walletAddress) {
      const provider = resolveWalletProvider(parsed.data.walletProvider);
      if (!provider) {
        cleanupUploadedFiles();
        res.status(400).json({ error: 'Please select a supported wallet provider.' });
        return;
      }
      const validatedAddress = validatePublicWalletAddress(parsed.data.walletAddress);
      if (!validatedAddress.valid) {
        cleanupUploadedFiles();
        res.status(400).json({ error: validatedAddress.error });
        return;
      }
      walletProviderValue = provider.id;
      walletAddressValue = validatedAddress.normalizedAddress;
      walletNetworkValue = parsed.data.walletNetwork || validatedAddress.detectedNetwork;
      walletVerificationStatus = 'address_submitted';
      walletVerifiedAt = new Date();
    }

    // Support JSON base64 uploads (avoids mobile Safari FormData / shared-hosting multipart drops)
    if (!idDoc && req.body?.identityDocument?.dataBase64) {
      try {
        idDoc = saveBase64PrivateFile('kyc', req.body.identityDocument);
        savedFiles.push(idDoc);
      } catch (fileErr: any) {
        cleanupUploadedFiles();
        res.status(400).json({ error: fileErr?.message || 'Invalid identity document file.' });
        return;
      }
    }
    if (!addrDoc && req.body?.addressProofDocument?.dataBase64) {
      try {
        addrDoc = saveBase64PrivateFile('kyc', req.body.addressProofDocument);
        savedFiles.push(addrDoc);
      } catch (fileErr: any) {
        cleanupUploadedFiles();
        res.status(400).json({ error: fileErr?.message || 'Invalid proof of address file.' });
        return;
      }
    }
    if (!supDoc && req.body?.supportingDocument?.dataBase64) {
      try {
        supDoc = saveBase64PrivateFile('kyc', req.body.supportingDocument);
        savedFiles.push(supDoc);
      } catch (fileErr: any) {
        cleanupUploadedFiles();
        res.status(400).json({ error: fileErr?.message || 'Invalid supporting document file.' });
        return;
      }
    }

    if (!idDoc || !addrDoc) {
      cleanupUploadedFiles();
      res.status(400).json({ error: 'Both an identity document and a proof of address document are required.' });
      return;
    }

    const submissionRef = generateReference('RINV-KYC');
    let submissionId = 0;

    await db.transaction(async (trx) => {
      const [subId] = await trx('kyc_submissions').insert({
        user_id: userId,
        submission_reference: submissionRef,
        document_type: parsed.data.documentType,
        document_number: parsed.data.documentNumber,
        issuing_country: parsed.data.issuingCountry,
        expiry_date: parsed.data.expiryDate,
        address_proof_type: parsed.data.addressProofType,
        status: 'submitted',
        investor_notes: parsed.data.investorNotes || null,
        wallet_provider: walletProviderValue,
        wallet_address: walletAddressValue,
        wallet_network: walletNetworkValue,
        wallet_verification_status: walletVerificationStatus,
        wallet_signature_hash: walletSignatureHash,
        wallet_verified_at: walletVerifiedAt,
      });
      submissionId = subId;

      const docRows = [
        { file: idDoc, category: 'identity' },
        { file: addrDoc, category: 'proof_of_address' },
        ...(supDoc ? [{ file: supDoc, category: 'supporting' }] : []),
      ];

      for (const item of docRows) {
        await trx('kyc_documents').insert({
          kyc_submission_id: subId,
          user_id: userId,
          category: item.category,
          original_filename: item.file.originalname,
          stored_filename: item.file.filename,
          mime_type: item.file.mimetype,
          file_size: item.file.size,
          storage_path: item.file.path,
        });
      }

      await trx('kyc_status_history').insert({
        kyc_submission_id: subId,
        from_status: profile?.kyc_status || 'not_submitted',
        to_status: 'submitted',
        changed_by: userId,
        notes: walletProviderValue
          ? `KYC package submitted by investor with linked ${walletProviderValue.replace(/_/g, ' ')} wallet (${walletVerificationStatus.replace(/_/g, ' ')}).`
          : 'KYC package submitted by investor.',
      });

      await trx('investor_profiles').where({ user_id: userId }).update({
        kyc_status: 'submitted',
        updated_at: new Date(),
      });
    });

    await createNotification({
      userId,
      category: 'kyc_submission',
      title: `KYC Verification Submitted (${submissionRef})`,
      message: 'Your identity, address documents, and wallet verification details have been securely received for compliance review.',
      relatedEntityType: 'kyc_submission',
      relatedEntityId: submissionId,
    });

    await notifyAllAdmins(
      'kyc_submission',
      `New KYC Package (${submissionRef})`,
      `Investor account ${profile?.account_number || userId} submitted KYC package ${submissionRef} for compliance review.`,
      'kyc_submission',
      submissionId
    );

    await writeAuditLog({
      actorUserId: userId,
      action: 'kyc.submitted',
      entityType: 'kyc_submission',
      entityId: submissionId,
      newData: {
        submissionRef,
        documentType: parsed.data.documentType,
        walletProvider: walletProviderValue,
        walletVerificationStatus,
      },
      req,
    });

    res.status(201).json({
      ok: true,
      submissionId,
      submissionReference: submissionRef,
      status: 'submitted',
      walletVerificationStatus,
    });
  } catch (err) {
    cleanupUploadedFiles();
    next(err);
  }
});

investorRouter.get('/kyc/documents/:docId', async (req, res, next) => {
  try {
    const docId = Number(req.params.docId);
    if (!Number.isInteger(docId) || docId <= 0) {
      res.status(400).json({ error: 'Invalid KYC document identifier.' });
      return;
    }
    const db = getDb();
    const doc = await db('kyc_documents')
      .where({ id: docId, user_id: req.authUser!.id })
      .first();
    if (!doc) {
      res.status(404).json({ error: 'KYC document not found.' });
      return;
    }
    const safePath = resolveSafeStoragePath(doc.storage_path);
    if (!safePath) {
      res.status(404).json({ error: 'Stored document file not found.' });
      return;
    }
    sendSafePrivateFile(res, safePath, {
      filename: doc.original_filename,
      mimeType: doc.mime_type,
      inline: String(req.query.inline || '') === '1',
    });
  } catch (err) {
    next(err);
  }
});

investorRouter.get('/portfolio', async (req, res, next) => {
  try {
    const db = getDb();
    const userId = req.authUser!.id;
    await processMaturedInvestments(db, userId);
    const profile = await db('investor_profiles').where({ user_id: userId }).first();

    const holdings = await db('investor_portfolios')
      .join('share_offerings', 'investor_portfolios.offering_id', 'share_offerings.id')
      .where('investor_portfolios.user_id', userId)
      .select(
        'investor_portfolios.*',
        'share_offerings.title as offering_title',
        'share_offerings.reference_code as offering_reference',
        'share_offerings.sector as offering_sector'
      );

    const allocations = await db('share_allocations')
      .join('share_offerings', 'share_allocations.offering_id', 'share_offerings.id')
      .where('share_allocations.user_id', userId)
      .orderBy('share_allocations.allocated_at', 'desc')
      .select('share_allocations.*', 'share_offerings.title as offering_title', 'share_offerings.reference_code as offering_reference');

    const transactions = await db('portfolio_transactions')
      .leftJoin('share_offerings', 'portfolio_transactions.offering_id', 'share_offerings.id')
      .where('portfolio_transactions.user_id', userId)
      .orderBy('portfolio_transactions.occurred_at', 'desc')
      .select('portfolio_transactions.*', 'share_offerings.title as offering_title');

    const dividends = await db('dividend_records')
      .join('share_offerings', 'dividend_records.offering_id', 'share_offerings.id')
      .where('dividend_records.user_id', userId)
      .orderBy('dividend_records.declared_at', 'desc')
      .select('dividend_records.*', 'share_offerings.title as offering_title');

    res.json({ profile, holdings, allocations, transactions, dividends });
  } catch (err) {
    next(err);
  }
});

investorRouter.get('/portfolio/export-csv', async (req, res, next) => {
  try {
    const db = getDb();
    const userId = req.authUser!.id;
    const rows = await db('portfolio_transactions')
      .leftJoin('share_offerings', 'portfolio_transactions.offering_id', 'share_offerings.id')
      .where('portfolio_transactions.user_id', userId)
      .orderBy('portfolio_transactions.occurred_at', 'desc')
      .select(
        'portfolio_transactions.transaction_reference',
        'portfolio_transactions.transaction_type',
        'share_offerings.title as offering_title',
        'portfolio_transactions.quantity',
        'portfolio_transactions.unit_price',
        'portfolio_transactions.amount',
        'portfolio_transactions.currency',
        'portfolio_transactions.accounting_reference',
        'portfolio_transactions.occurred_at'
      );

    const sanitizeCsvCell = (raw: unknown): string => {
      const str = raw === null || raw === undefined ? '' : String(raw);
      const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
      return `"${neutralized.replace(/"/g, '""')}"`;
    };

    const header = 'Reference,Type,Offering,Quantity,UnitPrice,Amount,Currency,AccountingRef,OccurredAt\n';
    const csvLines = rows.map((r: any) =>
      [
        r.transaction_reference,
        r.transaction_type,
        r.offering_title || '',
        r.quantity,
        r.unit_price,
        r.amount,
        r.currency,
        r.accounting_reference || '',
        new Date(r.occurred_at).toISOString(),
      ]
        .map(sanitizeCsvCell)
        .join(',')
    );

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="richmond-inv-portfolio-ledger.csv"');
    res.send(header + csvLines.join('\n'));
  } catch (err) {
    next(err);
  }
});

investorRouter.get('/portfolio/statement-pdf', async (req, res, next) => {
  try {
    const db = getDb();
    const userId = req.authUser!.id;

    const [userRow, profile, holdings, dividends, transactions, summary, settingsRows] = await Promise.all([
      db('users').where({ id: userId }).select('id', 'email', 'account_status').first(),
      db('investor_profiles').where({ user_id: userId }).first(),
      db('investor_portfolios')
        .join('share_offerings', 'investor_portfolios.offering_id', 'share_offerings.id')
        .where('investor_portfolios.user_id', userId)
        .select(
          'investor_portfolios.*',
          'share_offerings.title as offering_title',
          'share_offerings.reference_code as offering_reference'
        ),
      db('dividend_records')
        .join('share_offerings', 'dividend_records.offering_id', 'share_offerings.id')
        .where('dividend_records.user_id', userId)
        .orderBy('dividend_records.declared_at', 'desc')
        .select('dividend_records.*', 'share_offerings.title as offering_title'),
      db('portfolio_transactions')
        .leftJoin('share_offerings', 'portfolio_transactions.offering_id', 'share_offerings.id')
        .where('portfolio_transactions.user_id', userId)
        .orderBy('portfolio_transactions.occurred_at', 'desc')
        .limit(30)
        .select('portfolio_transactions.*', 'share_offerings.title as offering_title'),
      computeInvestorWithdrawableSummary(db, userId),
      db('system_settings').where({ is_public: true }).select('setting_key', 'setting_value'),
    ]);

    if (!userRow || !profile) {
      res.status(404).json({ error: 'Investor profile not found.' });
      return;
    }

    const settings = Object.fromEntries(settingsRows.map((r: any) => [r.setting_key, r.setting_value]));
    const statementReference = generateReference('RINV-STMT');
    const generatedAt = new Date();
    const fullName = [profile.first_name, profile.middle_name, profile.last_name].filter(Boolean).join(' ');

    const pdfBuffer = await generatePortfolioStatementPdf({
      companyName: settings.company_name || 'RICHMOND-INV',
      legalName: settings.company_legal_name || 'Richmond Investment Holdings Ltd.',
      contactEmail: settings.contact_email || 'investor.relations@richmond-inv.com',
      hqAddress: settings.headquarters_address || 'Saint Johns, Auckland, 1072, New Zealand',
      statementReference,
      generatedAt,
      investor: {
        fullName: fullName || userRow.email,
        email: userRow.email,
        accountNumber: profile.account_number,
        country: profile.country_of_residence || '—',
        kycStatus: profile.kyc_status || 'not_submitted',
        accountStatus: userRow.account_status || 'active',
      },
      summary,
      holdings,
      dividends,
      transactions,
    });

    await writeAuditLog({
      actorUserId: userId,
      action: 'portfolio.statement_pdf_downloaded',
      entityType: 'investor_portfolio',
      entityId: userId,
      newData: { statementReference },
      req,
    });

    const safeAccount = String(profile.account_number || 'INVESTOR').replace(/[^A-Za-z0-9_-]/g, '');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="RICHMOND-INV-Portfolio-Statement-${safeAccount}.pdf"`);
    res.setHeader('Content-Length', String(pdfBuffer.length));
    res.send(pdfBuffer);
  } catch (err) {
    next(err);
  }
});

investorRouter.get('/account', async (req, res, next) => {
  try {
    const db = getDb();
    const userId = req.authUser!.id;
    const user = await db('users')
      .where({ id: userId })
      .select('id', 'email', 'username', 'account_status', 'last_login_at', 'created_at')
      .first();
    let profile = await db('investor_profiles').where({ user_id: userId }).first();
    if (profile && !profile.referral_code) {
      await ensureInvestorReferralCode(db, userId);
      profile = await db('investor_profiles').where({ user_id: userId }).first();
    }
    const referralSettings = await getReferralSettings(db);
    const changeRequests = await db('profile_change_requests')
      .where({ user_id: userId })
      .orderBy('created_at', 'desc');
    const notifications = await db('notifications')
      .where({ user_id: userId })
      .orderBy('created_at', 'desc')
      .limit(50);

    res.json({ user, profile, referralSettings, changeRequests, notifications });
  } catch (err) {
    next(err);
  }
});

const changeRequestSchema = z.object({
  fieldName: z.enum([
    'first_name',
    'middle_name',
    'last_name',
    'telephone',
    'country_of_residence',
    'residential_address',
    'city',
    'state_region',
    'postal_code',
  ]),
  requestedValue: z.string().trim().min(1, 'Requested value is required.').max(255),
  reason: z.string().trim().min(3, 'Please state a reason for the profile update.').max(500),
});

investorRouter.post('/account/change-request', async (req, res, next) => {
  try {
    const parsed = changeRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile change request.' });
      return;
    }

    const db = getDb();
    const userId = req.authUser!.id;
    const profile = await db('investor_profiles').where({ user_id: userId }).first();
    if (!profile) {
      res.status(404).json({ error: 'Investor profile not found.' });
      return;
    }

    const previousValue = String(profile[parsed.data.fieldName] ?? '');
    const [id] = await db('profile_change_requests').insert({
      user_id: userId,
      field_name: parsed.data.fieldName,
      previous_value: previousValue,
      requested_value: parsed.data.requestedValue,
      reason: parsed.data.reason,
      status: 'pending',
    });

    await notifyAllAdmins(
      'profile_change_request',
      'Profile Change Request Submitted',
      `Investor ${profile.account_number} requested an update to ${parsed.data.fieldName}.`,
      'profile_change_request',
      id
    );

    await writeAuditLog({
      actorUserId: userId,
      action: 'profile_change.requested',
      entityType: 'profile_change_request',
      entityId: id,
      newData: parsed.data,
      req,
    });

    res.status(201).json({ ok: true, id });
  } catch (err) {
    next(err);
  }
});

investorRouter.put('/account/withdrawal-wallet', async (req, res, next) => {
  try {
    const schema = z.object({
      withdrawalWalletMethod: z.string().trim().max(80).optional().default(''),
      withdrawalWalletNetwork: z.string().trim().max(80).optional().default(''),
      withdrawalWalletAddress: z.string().trim().max(255).optional().default(''),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid withdrawal wallet settings.' });
      return;
    }

    if (containsForbiddenSecretMaterial(parsed.data.withdrawalWalletAddress)) {
      res.status(400).json({
        error: 'Security protection: never enter recovery phrases, private keys, or wallet passwords.',
      });
      return;
    }

    if (parsed.data.withdrawalWalletAddress && parsed.data.withdrawalWalletAddress.length < 8) {
      res.status(400).json({
        error: 'Withdrawal wallet address or payout reference must be at least 8 characters.',
      });
      return;
    }

    const db = getDb();
    const userId = req.authUser!.id;
    const existingProfile = await db('investor_profiles').where({ user_id: userId }).first();
    if (!existingProfile) {
      res.status(404).json({ error: 'Investor profile not found.' });
      return;
    }

    await db('investor_profiles').where({ user_id: userId }).update({
      withdrawal_wallet_method: parsed.data.withdrawalWalletMethod || null,
      withdrawal_wallet_network: parsed.data.withdrawalWalletNetwork || null,
      withdrawal_wallet_address: parsed.data.withdrawalWalletAddress || null,
      updated_at: new Date(),
    });

    const updatedProfile = await db('investor_profiles').where({ user_id: userId }).first();

    await writeAuditLog({
      actorUserId: userId,
      action: 'investor.withdrawal_wallet_updated',
      entityType: 'investor_profile',
      entityId: existingProfile.id,
      previousData: {
        withdrawal_wallet_method: existingProfile.withdrawal_wallet_method,
        withdrawal_wallet_network: existingProfile.withdrawal_wallet_network,
        withdrawal_wallet_address: existingProfile.withdrawal_wallet_address,
      },
      newData: parsed.data,
      req,
    });

    res.json({ ok: true, profile: updatedProfile });
  } catch (err) {
    next(err);
  }
});

const changePassSchema = z
  .object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(10, 'New password must be at least 10 characters.').max(128),
    confirmPassword: z.string().min(10),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'New password and confirmation do not match.',
    path: ['confirmPassword'],
  });

investorRouter.post('/account/change-password', async (req, res, next) => {
  try {
    const parsed = changePassSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password update.' });
      return;
    }

    const db = getDb();
    const userId = req.authUser!.id;
    const user = await db('users').where({ id: userId }).first();
    if (!user || !(await verifyPassword(parsed.data.currentPassword, user.password_hash))) {
      res.status(400).json({ error: 'Current password is incorrect.' });
      return;
    }

    const newHash = await hashPassword(parsed.data.newPassword);
    const now = new Date();
    await db.transaction(async (trx) => {
      await trx('users').where({ id: userId }).update({
        password_hash: newHash,
        updated_at: now,
      });
      // Revoke all other active sessions so stolen cookies/tokens on other devices are invalidated
      await trx('user_sessions')
        .where({ user_id: userId })
        .whereNot({ id: req.authUser!.sessionId })
        .whereNull('revoked_at')
        .update({ revoked_at: now });
    });

    await createNotification({
      userId,
      category: 'security',
      title: 'Account Password Changed',
      message: 'Your investor portal password was successfully updated.',
    });

    await writeAuditLog({
      actorUserId: userId,
      action: 'investor.password_changed',
      entityType: 'user',
      entityId: userId,
      req,
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

investorRouter.get('/notifications', async (req, res, next) => {
  try {
    const db = getDb();
    const notifications = await db('notifications')
      .where({ user_id: req.authUser!.id })
      .orderBy('created_at', 'desc')
      .limit(100);
    res.json({ notifications });
  } catch (err) {
    next(err);
  }
});

investorRouter.post('/notifications/:id/read', async (req, res, next) => {
  try {
    const db = getDb();
    await db('notifications')
      .where({ id: Number(req.params.id), user_id: req.authUser!.id })
      .update({ is_read: true, read_at: new Date() });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

investorRouter.put('/profile', async (req, res, next) => {
  try {
    const db = getDb();
    const userId = req.authUser!.id;
    const user = await db('users').where({ id: userId }).first();
    const existingProfile = await db('investor_profiles').where({ user_id: userId }).first();

    if (!user || !existingProfile) {
      res.status(404).json({ error: 'Investor profile not found.' });
      return;
    }

    if (
      typeof req.body?.email === 'string' &&
      req.body.email.trim().toLowerCase() !== String(user.email).toLowerCase()
    ) {
      res.status(400).json({ error: 'Registered email address is locked and cannot be modified.' });
      return;
    }

    const schema = z.object({
      firstName: z.string().trim().min(1, 'First name is required.').max(100),
      middleName: z.string().trim().max(100).optional().default(''),
      lastName: z.string().trim().min(1, 'Last name is required.').max(100),
      telephone: z.string().trim().max(40).optional().default(''),
      dateOfBirth: z
        .string()
        .trim()
        .optional()
        .default('')
        .refine((val) => !val || /^\d{4}-\d{2}-\d{2}$/.test(val), 'Date of birth must be YYYY-MM-DD.'),
      countryOfResidence: z.string().trim().max(100).optional().default(''),
      residentialAddress: z.string().trim().max(255).optional().default(''),
      city: z.string().trim().max(100).optional().default(''),
      stateRegion: z.string().trim().max(100).optional().default(''),
      postalCode: z.string().trim().max(40).optional().default(''),
      withdrawalWalletMethod: z.string().trim().max(80).optional().default(''),
      withdrawalWalletNetwork: z.string().trim().max(80).optional().default(''),
      withdrawalWalletAddress: z.string().trim().max(255).optional().default(''),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile update.' });
      return;
    }

    if (containsForbiddenSecretMaterial(parsed.data.withdrawalWalletAddress)) {
      res.status(400).json({
        error: 'Security protection: never enter recovery phrases, private keys, or wallet passwords.',
      });
      return;
    }

    if (parsed.data.withdrawalWalletAddress && parsed.data.withdrawalWalletAddress.length < 8) {
      res.status(400).json({
        error: 'Withdrawal wallet address or payout reference must be at least 8 characters when provided.',
      });
      return;
    }

    if (parsed.data.dateOfBirth) {
      const dob = new Date(parsed.data.dateOfBirth);
      if (Number.isNaN(dob.getTime())) {
        res.status(400).json({ error: 'Invalid date of birth.' });
        return;
      }
    }

    const emptyOptional = isMysqlClient() ? null : '';
    await db('investor_profiles').where({ user_id: userId }).update({
      first_name: parsed.data.firstName,
      middle_name: parsed.data.middleName || null,
      last_name: parsed.data.lastName,
      telephone: parsed.data.telephone || emptyOptional,
      date_of_birth: parsed.data.dateOfBirth || emptyOptional,
      country_of_residence: parsed.data.countryOfResidence || emptyOptional,
      residential_address: parsed.data.residentialAddress || emptyOptional,
      city: parsed.data.city || emptyOptional,
      state_region: parsed.data.stateRegion || emptyOptional,
      postal_code: parsed.data.postalCode || emptyOptional,
      withdrawal_wallet_method: parsed.data.withdrawalWalletMethod || null,
      withdrawal_wallet_network: parsed.data.withdrawalWalletNetwork || null,
      withdrawal_wallet_address: parsed.data.withdrawalWalletAddress || null,
      updated_at: new Date(),
    });

    const updatedProfile = await db('investor_profiles').where({ user_id: userId }).first();

    await writeAuditLog({
      actorUserId: userId,
      action: 'investor.profile_updated',
      entityType: 'investor_profile',
      entityId: existingProfile.id,
      previousData: {
        first_name: existingProfile.first_name,
        last_name: existingProfile.last_name,
        telephone: existingProfile.telephone,
        country_of_residence: existingProfile.country_of_residence,
      },
      newData: parsed.data,
      req,
    });

    res.json({ ok: true, profile: updatedProfile });
  } catch (err) {
    next(err);
  }
});

investorRouter.get('/withdrawals', async (req, res, next) => {
  try {
    const db = getDb();
    const userId = req.authUser!.id;
    await processMaturedInvestments(db, userId);
    const [withdrawals, summary, payoutMethods, profile] = await Promise.all([
      db('withdrawal_requests').where({ user_id: userId }).orderBy('created_at', 'desc'),
      computeInvestorWithdrawableSummary(db, userId),
      db('payment_methods').where({ is_enabled: true }).orderBy('sort_order', 'asc').orderBy('id', 'asc'),
      db('investor_profiles')
        .where({ user_id: userId })
        .select('withdrawal_wallet_method', 'withdrawal_wallet_network', 'withdrawal_wallet_address')
        .first(),
    ]);
    res.json({
      withdrawals,
      summary,
      payoutMethods,
      savedWallet: {
        method: profile?.withdrawal_wallet_method || '',
        network: profile?.withdrawal_wallet_network || '',
        address: profile?.withdrawal_wallet_address || '',
      },
    });
  } catch (err) {
    next(err);
  }
});

investorRouter.post('/withdrawals', async (req, res, next) => {
  try {
    const schema = z.object({
      amount: z.number().positive('Withdrawal amount must be greater than 0.'),
      payoutMethod: z.string().trim().min(2, 'Select a payout method or network.').max(80),
      network: z.string().trim().max(80).optional().default(''),
      destinationAddress: z.string().trim().min(8, 'Enter a valid destination wallet address or account reference.').max(255),
      sourceType: z.enum(['available_balance', 'dividends', 'portfolio_returns']).optional().default('available_balance'),
      investorNotes: z.string().trim().max(500).optional().default(''),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid withdrawal request.' });
      return;
    }

    if (containsForbiddenSecretMaterial(parsed.data.destinationAddress)) {
      res.status(400).json({
        error: 'Security protection: never enter recovery phrases, private keys, or wallet passwords.',
      });
      return;
    }

    const db = getDb();
    const userId = req.authUser!.id;
    await processMaturedInvestments(db, userId);
    const user = await db('users').where({ id: userId }).first();
    const profile = await db('investor_profiles').where({ user_id: userId }).first();
    if (!user || user.account_status !== 'active' || !profile) {
      res.status(403).json({ error: 'Investor account is not active for withdrawals.' });
      return;
    }

    const amount = Number(parsed.data.amount.toFixed(2));
    const withdrawalReference = generateReference('RINV-WDR');
    let createdId = 0;

    try {
      await db.transaction(async (trx) => {
        const summary = await computeInvestorWithdrawableSummary(trx, userId);
        if (amount > summary.availableBalance) {
          throw new Error(
            `Requested withdrawal ($${amount.toLocaleString()}) exceeds your available withdrawable balance ($${summary.availableBalance.toLocaleString()}).`
          );
        }

        const [id] = await trx('withdrawal_requests').insert({
          withdrawal_reference: withdrawalReference,
          user_id: userId,
          amount,
          currency: 'USD',
          payout_method: parsed.data.payoutMethod,
          network: parsed.data.network || null,
          destination_address: parsed.data.destinationAddress,
          source_type: parsed.data.sourceType,
          status: 'pending',
          investor_notes: parsed.data.investorNotes || null,
        });
        createdId = id;
      });
    } catch (txErr: any) {
      if (txErr?.message?.includes('exceeds your available withdrawable balance')) {
        res.status(400).json({ error: txErr.message });
        return;
      }
      throw txErr;
    }

    const [created, summary] = await Promise.all([
      db('withdrawal_requests').where({ id: createdId }).first(),
      computeInvestorWithdrawableSummary(db, userId),
    ]);

    await createNotification({
      userId,
      category: 'withdrawal_request',
      title: `Withdrawal Request Submitted (${withdrawalReference})`,
      message: `Your withdrawal request for USD ${amount.toLocaleString()} via ${parsed.data.payoutMethod} has been logged for Treasury settlement.`,
      relatedEntityType: 'withdrawal_request',
      relatedEntityId: createdId,
    });

    await notifyAllAdmins(
      'withdrawal_request',
      `New Withdrawal Request (${withdrawalReference})`,
      `Investor ${profile.account_number} requested a withdrawal of USD ${amount.toLocaleString()} via ${parsed.data.payoutMethod}.`,
      'withdrawal_request',
      createdId
    );

    await writeAuditLog({
      actorUserId: userId,
      action: 'withdrawal.requested',
      entityType: 'withdrawal_request',
      entityId: createdId,
      newData: {
        withdrawalReference,
        amount,
        payoutMethod: parsed.data.payoutMethod,
        destinationAddress: parsed.data.destinationAddress,
      },
      req,
    });

    res.status(201).json({ ok: true, withdrawal: created, summary });
  } catch (err) {
    next(err);
  }
});

investorRouter.post('/withdrawals/:id/cancel', async (req, res, next) => {
  try {
    const db = getDb();
    const userId = req.authUser!.id;
    const id = Number(req.params.id);
    const row = await db('withdrawal_requests').where({ id, user_id: userId }).first();
    if (!row) {
      res.status(404).json({ error: 'Withdrawal request not found.' });
      return;
    }
    if (row.status !== 'pending') {
      res.status(400).json({ error: 'Only pending withdrawal requests can be cancelled.' });
      return;
    }

    await db('withdrawal_requests').where({ id }).update({
      status: 'cancelled',
      updated_at: new Date(),
    });

    await writeAuditLog({
      actorUserId: userId,
      action: 'withdrawal.cancelled_by_investor',
      entityType: 'withdrawal_request',
      entityId: id,
      previousData: { status: row.status },
      newData: { status: 'cancelled' },
      req,
    });

    const summary = await computeInvestorWithdrawableSummary(db, userId);
    res.json({ ok: true, summary });
  } catch (err) {
    next(err);
  }
});

investorRouter.post('/notifications/read-all', async (req, res, next) => {
  try {
    const db = getDb();
    await db('notifications')
      .where({ user_id: req.authUser!.id, is_read: false })
      .update({ is_read: true, read_at: new Date() });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

investorRouter.get('/referrals', async (req, res, next) => {
  try {
    const db = getDb();
    const userId = req.authUser!.id;
    const referralCode = await ensureInvestorReferralCode(db, userId);
    const [profile, referralSettings, commissionsRaw] = await Promise.all([
      db('investor_profiles').where({ user_id: userId }).first(),
      getReferralSettings(db),
      db('referral_commissions')
        .join('users', 'referral_commissions.source_user_id', 'users.id')
        .join('investor_profiles', 'referral_commissions.source_user_id', 'investor_profiles.user_id')
        .leftJoin('share_offerings', 'referral_commissions.offering_id', 'share_offerings.id')
        .where('referral_commissions.beneficiary_user_id', userId)
        .orderBy('referral_commissions.created_at', 'desc')
        .select(
          'referral_commissions.*',
          'users.username as source_username',
          'investor_profiles.first_name as source_first_name',
          'investor_profiles.last_name as source_last_name',
          'investor_profiles.account_number as source_account_number',
          'share_offerings.title as offering_title'
        ),
    ]);

    let referrer: { name: string; accountNumber: string; referralCode: string } | null = null;
    if (profile?.referred_by_user_id) {
      const refProfile = await db('investor_profiles')
        .where({ user_id: profile.referred_by_user_id })
        .select('first_name', 'last_name', 'account_number', 'referral_code')
        .first();
      if (refProfile) {
        const lastInit = refProfile.last_name ? `${String(refProfile.last_name).charAt(0).toUpperCase()}.` : '';
        referrer = {
          name: `${refProfile.first_name || ''} ${lastInit}`.trim() || refProfile.account_number,
          accountNumber: refProfile.account_number,
          referralCode: refProfile.referral_code || '',
        };
      }
    }

    const fetchDownline = async (parentIds: number[]) => {
      if (parentIds.length === 0) return [];
      return db('investor_profiles')
        .join('users', 'investor_profiles.user_id', 'users.id')
        .whereIn('investor_profiles.referred_by_user_id', parentIds)
        .where('users.account_type', 'investor')
        .orderBy('users.created_at', 'desc')
        .select(
          'users.id as user_id',
          'users.username',
          'users.account_status',
          'users.created_at as joined_at',
          'investor_profiles.first_name',
          'investor_profiles.last_name',
          'investor_profiles.account_number',
          'investor_profiles.referred_by_user_id'
        );
    };

    const tier1Rows = await fetchDownline([userId]);
    const tier1Ids = tier1Rows.map((r: any) => Number(r.user_id));
    const tier2Rows = await fetchDownline(tier1Ids);
    const tier2Ids = tier2Rows.map((r: any) => Number(r.user_id));
    const tier3Rows = await fetchDownline(tier2Ids);

    const allDownlineIds = [...tier1Ids, ...tier2Ids, ...tier3Rows.map((r: any) => Number(r.user_id))];
    const investedByUser = new Map<number, number>();
    if (allDownlineIds.length > 0) {
      const portfolioSums = await db('investor_portfolios')
        .whereIn('user_id', allDownlineIds)
        .groupBy('user_id')
        .select('user_id')
        .sum('total_invested_amount as total');
      for (const row of portfolioSums as any[]) {
        investedByUser.set(Number(row.user_id), Number(row.total || 0));
      }
    }

    const commissionBySource = new Map<string, number>();
    let totalEarned = 0;
    let tier1Earned = 0;
    let tier2Earned = 0;
    let tier3Earned = 0;
    for (const c of commissionsRaw as any[]) {
      const amt = Number(c.commission_amount || 0);
      totalEarned += amt;
      if (Number(c.tier) === 1) tier1Earned += amt;
      else if (Number(c.tier) === 2) tier2Earned += amt;
      else if (Number(c.tier) === 3) tier3Earned += amt;
      const key = `${c.source_user_id}:${c.tier}`;
      commissionBySource.set(key, (commissionBySource.get(key) || 0) + amt);
    }

    const mapMember = (r: any, tier: 1 | 2 | 3) => {
      const lastInit = r.last_name ? `${String(r.last_name).charAt(0).toUpperCase()}.` : '';
      return {
        tier,
        userId: Number(r.user_id),
        name: `${r.first_name || ''} ${lastInit}`.trim() || r.account_number,
        username: r.username || null,
        accountNumber: r.account_number,
        accountStatus: r.account_status,
        joinedAt: r.joined_at,
        totalInvested: Number((investedByUser.get(Number(r.user_id)) || 0).toFixed(2)),
        commissionsGenerated: Number((commissionBySource.get(`${r.user_id}:${tier}`) || 0).toFixed(2)),
      };
    };

    const network = [
      ...tier1Rows.map((r: any) => mapMember(r, 1)),
      ...tier2Rows.map((r: any) => mapMember(r, 2)),
      ...tier3Rows.map((r: any) => mapMember(r, 3)),
    ];

    const commissions = commissionsRaw.map((c: any) => {
      const lastInit = c.source_last_name ? `${String(c.source_last_name).charAt(0).toUpperCase()}.` : '';
      return {
        id: c.id,
        commission_reference: c.commission_reference,
        tier: Number(c.tier),
        rate_percent: Number(c.rate_percent),
        investment_amount: Number(c.investment_amount),
        commission_amount: Number(c.commission_amount),
        currency: c.currency,
        status: c.status,
        created_at: c.created_at,
        offering_title: c.offering_title || 'Investment Plan',
        source_name: `${c.source_first_name || ''} ${lastInit}`.trim() || c.source_account_number,
        source_username: c.source_username || null,
        source_account_number: c.source_account_number,
      };
    });

    res.json({
      referralCode,
      referralSettings,
      referrer,
      summary: {
        totalEarned: Number(totalEarned.toFixed(2)),
        tier1Earned: Number(tier1Earned.toFixed(2)),
        tier2Earned: Number(tier2Earned.toFixed(2)),
        tier3Earned: Number(tier3Earned.toFixed(2)),
        tier1Count: tier1Rows.length,
        tier2Count: tier2Rows.length,
        tier3Count: tier3Rows.length,
      },
      network,
      commissions,
    });
  } catch (err) {
    next(err);
  }
});
