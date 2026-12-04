import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  Copy,
  FileText,
  Lock,
  Pencil,
  RefreshCw,
  Share2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { PortalShell } from '../../components/PortalShell';
import { formatKycStatusLabel, StatusBadge } from '../../components/StatusBadge';
import { useAuth } from '../../context/AuthContext';
import { apiDownload, apiRequest } from '../../lib/api';
import { formatCurrency, formatDate, formatDateTime, formatNumber, formatPlanDuration, formatRoi } from '../../lib/format';
import { findWalletProviderName } from '../../lib/walletProviders';

export const INVESTOR_NAV = [
  { to: '/portal', label: 'Dashboard', exact: true },
  { to: '/portal/offerings', label: 'Investment Plans' },
  { to: '/portal/orders', label: 'Orders & Payments' },
  { to: '/portal/portfolio', label: 'Portfolio & Dividends' },
  { to: '/portal/withdraw', label: 'Withdraw Funds' },
  { to: '/portal/referrals', label: 'Referrals & Commissions' },
  { to: '/portal/kyc', label: 'KYC Verification' },
  { to: '/portal/account', label: 'Account & Profile' },
];

interface ProfileDraft {
  firstName: string;
  middleName: string;
  lastName: string;
  telephone: string;
  dateOfBirth: string;
  countryOfResidence: string;
  residentialAddress: string;
  city: string;
  stateRegion: string;
  postalCode: string;
  withdrawalWalletMethod: string;
  withdrawalWalletNetwork: string;
  withdrawalWalletAddress: string;
}

export function InvestorDashboardPage() {
  const { refreshSession } = useAuth();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Editable Profile state (Email stays strictly locked)
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileDraft, setProfileDraft] = useState<ProfileDraft | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState('');
  const [profileError, setProfileError] = useState('');
  const [downloadingStatement, setDownloadingStatement] = useState(false);
  const [statementError, setStatementError] = useState('');
  const [copiedRefLink, setCopiedRefLink] = useState(false);
  const [refreshingDashboard, setRefreshingDashboard] = useState(false);
  const [activityTab, setActivityTab] = useState<'all' | 'profits' | 'deposits' | 'withdrawals' | 'ledger'>('all');
  const [nowTs, setNowTs] = useState<number>(() => Date.now());
  const autoSettledRef = React.useRef<Set<string>>(new Set());

  const syncProfileDraft = (p: any) => {
    if (!p) return;
    setProfileDraft({
      firstName: p.first_name || '',
      middleName: p.middle_name || '',
      lastName: p.last_name || '',
      telephone: p.telephone || '',
      dateOfBirth: p.date_of_birth ? String(p.date_of_birth).slice(0, 10) : '',
      countryOfResidence: p.country_of_residence || '',
      residentialAddress: p.residential_address || '',
      city: p.city || '',
      stateRegion: p.state_region || '',
      postalCode: p.postal_code || '',
      withdrawalWalletMethod: p.withdrawal_wallet_method || '',
      withdrawalWalletNetwork: p.withdrawal_wallet_network || '',
      withdrawalWalletAddress: p.withdrawal_wallet_address || '',
    });
  };

  const loadDashboard = useCallback(async () => {
    try {
      const res = await apiRequest<any>('/api/investor/dashboard');
      setData(res);
      syncProfileDraft(res.profile);
    } catch (err: any) {
      setError(err?.message || 'Unable to load investor dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileDraft) return;
    setProfileError('');
    setProfileFeedback('');
    setSavingProfile(true);
    try {
      await apiRequest('/api/investor/profile', {
        method: 'PUT',
        body: JSON.stringify(profileDraft),
      });
      setProfileFeedback('Investor profile updated successfully.');
      setEditingProfile(false);
      await Promise.all([loadDashboard(), refreshSession()]);
    } catch (err: any) {
      setProfileError(err?.message || 'Unable to update profile details.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDownloadStatement = async () => {
    setStatementError('');
    setDownloadingStatement(true);
    try {
      await apiDownload('/api/investor/portfolio/statement-pdf', 'RICHMOND-INV-Portfolio-Statement.pdf');
    } catch (err: any) {
      setStatementError(err?.message || 'Unable to generate PDF statement.');
    } finally {
      setDownloadingStatement(false);
    }
  };

  const handleRefreshDashboard = async () => {
    setRefreshingDashboard(true);
    await loadDashboard();
    setRefreshingDashboard(false);
  };

  const balance = Number(data?.metrics?.balance ?? data?.metrics?.availableBalance ?? 0);
  const activeInvestmentsTotal = Number(data?.metrics?.activeInvestments ?? 0);
  const totalEarnings = Number(data?.metrics?.totalEarnings ?? data?.metrics?.totalProfitEarned ?? 0);
  const totalWithdraw = Number(data?.metrics?.totalWithdraw ?? data?.metrics?.totalWithdrawn ?? 0);
  const pendingWithdraw = Number(data?.metrics?.pendingWithdraw ?? data?.metrics?.pendingWithdrawals ?? 0);
  const lastDeposit = data?.metrics?.lastDeposit || null;
  const lastWithdraw = data?.metrics?.lastWithdraw || null;

  const runningInvestments: any[] = data?.runningInvestments || [];
  const activeRunningCount = runningInvestments.filter((inv) => inv.plan_status === 'active').length;
  const activityFeed: any[] = data?.activityFeed || [];
  const dividends: any[] = data?.dividends || [];
  const recentReferralCommissions: any[] = data?.recentReferralCommissions || [];
  const recentDeposits: any[] = data?.recentDeposits || [];
  const recentRequests: any[] = data?.recentRequests || [];
  const withdrawals: any[] = data?.withdrawals || [];
  const recentTransactions: any[] = data?.recentTransactions || [];
  const roiProfitTransactions = recentTransactions.filter((tx: any) => tx.transaction_type === 'investment_profit');

  const investmentProfitsEarned = Number(data?.metrics?.investmentProfitsEarned || 0);
  const valuationProfit = Number(data?.metrics?.valuationProfit || 0);
  const dividendsDistributed = Number(data?.metrics?.totalDividendsDistributed || 0);
  const referralProfitEarned = Number(data?.metrics?.referralProfitEarned || 0);
  const expectedActiveReturn = Number(data?.metrics?.expectedActiveReturn || 0);

  const profitRecordsCount = roiProfitTransactions.length + dividends.length + recentReferralCommissions.length;
  const depositsOrdersCount = recentDeposits.length + recentRequests.length;

  // Tick live countdown every 15s while there are running plans, and auto-refresh once a plan reaches maturity
  useEffect(() => {
    if (activeRunningCount === 0) return;
    const timer = window.setInterval(() => {
      setNowTs(Date.now());
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [activeRunningCount]);

  useEffect(() => {
    if (!runningInvestments.length) return;
    const newlyDue = runningInvestments.find((inv) => {
      if (inv.plan_status !== 'active') return false;
      const dueIso = inv.next_payout_at || inv.matures_at;
      if (!dueIso) return false;
      const dueMs = new Date(dueIso).getTime();
      if (!Number.isFinite(dueMs) || nowTs < dueMs) return false;
      const key = `${inv.id}:${inv.payout_cycles_completed}:${dueIso}`;
      if (autoSettledRef.current.has(key)) return false;
      autoSettledRef.current.add(key);
      return true;
    });
    if (newlyDue) {
      loadDashboard();
    }
  }, [nowTs, runningInvestments, loadDashboard]);

  const formatTimeRemaining = (maturesIso: string | null) => {
    if (!maturesIso) return '—';
    const diffMs = new Date(maturesIso).getTime() - nowTs;
    if (diffMs <= 0) return 'Settling...';
    const totalMinutes = Math.ceil(diffMs / 60_000);
    const days = Math.floor(totalMinutes / (60 * 24));
    const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
    const minutes = totalMinutes % 60;
    if (days > 0) return `${days}d ${hours}h left`;
    if (hours > 0) return `${hours}h ${minutes}m left`;
    return `${Math.max(1, minutes)}m left`;
  };

  return (
    <PortalShell portalTitle="Investor Portal" breadcrumbLabel="Dashboard" navItems={INVESTOR_NAV} variant="investor">
      {loading ? (
        <div className="space-y-4">
          <div className="h-24 bg-[#EFECE3]" />
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="h-28 bg-[#EFECE3]" />
            <div className="h-28 bg-[#EFECE3]" />
            <div className="h-28 bg-[#EFECE3]" />
            <div className="h-28 bg-[#EFECE3]" />
          </div>
        </div>
      ) : error ? (
        <div className="bg-white border border-[#991B1B]/30 p-6 text-sm text-[#991B1B]">{error}</div>
      ) : (
        <div className="space-y-8 pb-14">
          {/* Welcome & Account Overview */}
          <section className="bg-white border border-[#E5E8EE] p-4 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-5 sm:gap-6">
            <div className="space-y-1.5 min-w-0">
              <div className="text-xs uppercase tracking-widest text-[#997837] font-semibold">
                Shareholder Account Overview
              </div>
              <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-[#0B172A] break-words">
                Welcome, {data.profile?.first_name} {data.profile?.last_name}
              </h1>
              <div className="text-xs text-[#4A5260] flex flex-wrap items-center gap-2">
                <span>
                  Account Number:{' '}
                  <strong className="font-mono text-[#0B172A] tabular-nums">{data.profile?.account_number}</strong>
                </span>
                <span>·</span>
                <span>Residence: {data.profile?.country_of_residence || '—'}</span>
                <span>·</span>
                <span>Unread Notifications: {data.metrics?.unreadNotificationsCount ?? 0}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="space-y-1 mr-1">
                <div className="text-[11px] uppercase tracking-wider text-[#4A5260]">KYC Verification</div>
                <StatusBadge
                  status={data.profile?.kyc_status}
                  label={formatKycStatusLabel(data.profile?.kyc_status)}
                />
              </div>
              <Link
                to="/portal/offerings"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-[#B5924C] text-[#060E1C] hover:bg-[#C9A968] whitespace-nowrap"
              >
                <span>Invest &amp; Deposit</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </Link>
              <Link
                to="/portal/withdraw"
                className="px-4 py-2.5 text-xs font-semibold border border-[#0B172A] text-[#0B172A] hover:bg-[#0B172A] hover:text-[#FCFBF8] transition-colors whitespace-nowrap"
              >
                Withdraw Funds
              </Link>
              <button
                type="button"
                onClick={handleRefreshDashboard}
                disabled={refreshingDashboard}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border border-[#D6DAE2] text-[#4A5260] hover:text-[#0B172A] hover:border-[#0B172A] transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingDashboard ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
          </section>

          {/* Account Financial Summary (Exact 7 Core Metrics in Existing Theme) */}
          <section className="space-y-4">
            {/* Row 1: Balance */}
            <div className="bg-white border border-[#E5E8EE] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="text-xs uppercase tracking-wider text-[#4A5260] font-semibold">Balance</div>
                <div className="font-mono text-3xl sm:text-4xl font-semibold text-[#0B172A] tabular-nums mt-1.5">
                  {formatCurrency(balance)}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Link
                  to="/portal/offerings"
                  className="px-4 py-2 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542] whitespace-nowrap"
                >
                  Invest Now
                </Link>
                <Link
                  to="/portal/withdraw"
                  className="px-4 py-2 text-xs font-semibold border border-[#D6DAE2] text-[#0B172A] hover:border-[#0B172A] whitespace-nowrap"
                >
                  Withdraw
                </Link>
              </div>
            </div>

            {/* Row 2: Active Investments | Total Earnings */}
            <div className="bg-white border border-[#E5E8EE] grid grid-cols-2 divide-x divide-[#E5E8EE]">
              <div className="p-5 sm:p-6">
                <div className="font-mono text-xl sm:text-2xl font-semibold text-[#146348] tabular-nums">
                  {formatCurrency(activeInvestmentsTotal)}
                </div>
                <div className="text-xs sm:text-sm text-[#4A5260] font-medium mt-1.5">Active Investments</div>
              </div>
              <div className="p-5 sm:p-6">
                <div className="font-mono text-xl sm:text-2xl font-semibold text-[#146348] tabular-nums">
                  {formatCurrency(totalEarnings)}
                </div>
                <div className="text-xs sm:text-sm text-[#4A5260] font-medium mt-1.5">Total Earnings</div>
              </div>
            </div>

            {/* Row 3: Total Withdraw | Pending Withdraw */}
            <div className="bg-white border border-[#E5E8EE] grid grid-cols-2 divide-x divide-[#E5E8EE]">
              <div className="p-5 sm:p-6">
                <div className="font-mono text-xl sm:text-2xl font-semibold text-[#146348] tabular-nums">
                  {formatCurrency(totalWithdraw)}
                </div>
                <div className="text-xs sm:text-sm text-[#4A5260] font-medium mt-1.5">Total Withdraw</div>
              </div>
              <div className="p-5 sm:p-6">
                <div className="font-mono text-xl sm:text-2xl font-semibold text-[#146348] tabular-nums">
                  {formatCurrency(pendingWithdraw)}
                </div>
                <div className="text-xs sm:text-sm text-[#4A5260] font-medium mt-1.5">Pending Withdraw</div>
              </div>
            </div>

            {/* Row 4: Last Deposit | Last Withdraw */}
            <div className="bg-white border border-[#E5E8EE] grid grid-cols-2 divide-x divide-[#E5E8EE]">
              <div className="p-5 sm:p-6">
                <div className="font-mono text-xl sm:text-2xl font-semibold text-[#146348] tabular-nums">
                  {lastDeposit ? formatCurrency(lastDeposit.amount, lastDeposit.currency || 'USD') : '$n/a'}
                </div>
                <div className="text-xs sm:text-sm text-[#4A5260] font-medium mt-1.5">Last Deposit</div>
              </div>
              <div className="p-5 sm:p-6">
                <div className="font-mono text-xl sm:text-2xl font-semibold text-[#146348] tabular-nums">
                  {lastWithdraw ? formatCurrency(lastWithdraw.amount, lastWithdraw.currency || 'USD') : '$n/a'}
                </div>
                <div className="text-xs sm:text-sm text-[#4A5260] font-medium mt-1.5">Last Withdraw</div>
              </div>
            </div>
          </section>

          {/* Active & Completed Investment Plans (Automated Plan Execution & Return Tracking) */}
          <section className="bg-white border border-[#E5E8EE] p-4 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E8EE] pb-3.5">
              <div>
                <h2 className="font-serif text-xl font-semibold text-[#0B172A]">Active &amp; Completed Investments</h2>
                <p className="text-xs text-[#4A5260] mt-0.5">
                  Activated plans run automatically according to their configured ROI and duration and credit returns to your Balance upon maturity.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <Link
                  to="/portal/offerings"
                  className="px-3.5 py-2 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542] whitespace-nowrap"
                >
                  New Investment
                </Link>
                <Link
                  to="/portal/portfolio"
                  className="text-xs font-semibold text-[#0B172A] hover:underline whitespace-nowrap"
                >
                  Full Portfolio
                </Link>
              </div>
            </div>

            {runningInvestments.length === 0 ? (
              <div className="py-8 text-sm text-[#4A5260] flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="font-medium text-[#0B172A]">No activated investment plans yet.</p>
                  <p className="text-xs text-[#4A5260]">
                    Once your deposit or balance investment is activated, your running plan progress, maturity countdown, and automatic profit returns appear here.
                  </p>
                </div>
                <Link
                  to="/portal/offerings"
                  className="px-4 py-2.5 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542] whitespace-nowrap"
                >
                  Explore Investment Plans
                </Link>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs min-w-[820px]">
                  <thead className="border-b border-[#E5E8EE] text-[#4A5260]">
                    <tr>
                      <th className="py-2.5 pr-4 font-semibold">Investment Plan</th>
                      <th className="py-2.5 pr-4 text-right font-semibold">Principal</th>
                      <th className="py-2.5 pr-4 font-semibold">Plan ROI &amp; Duration</th>
                      <th className="py-2.5 pr-4 text-right font-semibold">Profit Credited</th>
                      <th className="py-2.5 pr-4 text-right font-semibold">Expected Return</th>
                      <th className="py-2.5 pr-4 font-semibold">Progress &amp; Maturity</th>
                      <th className="py-2.5 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E8EE]">
                    {runningInvestments.map((inv: any) => {
                      const isCompleted = inv.plan_status === 'completed';
                      const startMs = inv.allocated_at ? new Date(inv.allocated_at).getTime() : 0;
                      const endMs = inv.matures_at ? new Date(inv.matures_at).getTime() : 0;
                      const liveProgress = isCompleted
                        ? 100
                        : startMs > 0 && endMs > startMs
                        ? Math.min(100, Math.max(0, Math.round(((nowTs - startMs) / (endMs - startMs)) * 100)))
                        : Number(inv.progress_percent || 0);

                      return (
                        <tr key={inv.id} className="hover:bg-[#FCFBF8]">
                          <td className="py-3 pr-4">
                            <div className="font-semibold text-[#0B172A]">{inv.offering_title}</div>
                            <div className="text-[11px] text-[#4A5260] font-mono">
                              {inv.allocation_reference} · Started {formatDateTime(inv.allocated_at)}
                            </div>
                          </td>
                          <td className="py-3 pr-4 text-right font-mono tabular-nums font-semibold text-[#0B172A] whitespace-nowrap">
                            {formatCurrency(inv.principal, inv.currency)}
                          </td>
                          <td className="py-3 pr-4 font-mono tabular-nums text-[#4A5260] whitespace-nowrap">
                            <span className="font-semibold text-[#0B172A]">{formatRoi(inv.roi_percent)}</span> ·{' '}
                            {formatPlanDuration(0, 0, 0, inv.duration_unit, inv.duration_value)}
                            {Number(inv.payout_cycles_total || 1) > 1 && (
                              <div className="text-[11px] text-[#4A5260]">
                                Day {inv.payout_cycles_completed} / {inv.payout_cycles_total} credited
                              </div>
                            )}
                          </td>
                          <td className="py-3 pr-4 text-right font-mono tabular-nums font-semibold text-[#146348] whitespace-nowrap">
                            +{formatCurrency(inv.profit_credited, inv.currency)}
                          </td>
                          <td className="py-3 pr-4 text-right font-mono tabular-nums whitespace-nowrap">
                            <div className="font-semibold text-[#997837]">
                              +{formatCurrency(inv.expected_profit, inv.currency)}
                            </div>
                            <div className="text-[11px] text-[#4A5260]">
                              Total {formatCurrency(inv.total_expected_return, inv.currency)}
                            </div>
                          </td>
                          <td className="py-3 pr-4 min-w-[170px]">
                            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#4A5260] mb-1">
                              <span>{liveProgress}%</span>
                              <span>
                                {isCompleted
                                  ? `Matured ${formatDate(inv.matured_at || inv.matures_at)}`
                                  : formatTimeRemaining(inv.matures_at)}
                              </span>
                            </div>
                            <div className="w-full h-1.5 bg-[#EFECE3] overflow-hidden">
                              <div
                                className={`h-full transition-all duration-300 ${
                                  isCompleted ? 'bg-[#146348]' : 'bg-[#0B172A]'
                                }`}
                                style={{ width: `${liveProgress}%` }}
                              />
                            </div>
                            {inv.matures_at && !isCompleted && (
                              <div className="text-[10px] font-mono text-[#4A5260] mt-1">
                                Matures {formatDateTime(inv.matures_at)}
                              </div>
                            )}
                          </td>
                          <td className="py-3 whitespace-nowrap">
                            <StatusBadge
                              status={isCompleted ? 'completed' : 'active'}
                              label={isCompleted ? 'Completed' : 'Running'}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="border-t border-[#D6DAE2] bg-[#FCFBF8] font-mono tabular-nums text-xs">
                    <tr>
                      <td className="py-3 pr-4 font-sans font-semibold text-[#0B172A]">
                        Active Plans ({activeRunningCount}) · Completed ({runningInvestments.length - activeRunningCount})
                      </td>
                      <td className="py-3 pr-4 text-right font-semibold text-[#0B172A]">
                        {formatCurrency(activeInvestmentsTotal)}
                      </td>
                      <td className="py-3 pr-4 text-[11px] text-[#4A5260]">Active Principal</td>
                      <td className="py-3 pr-4 text-right font-semibold text-[#146348]">
                        +{formatCurrency(investmentProfitsEarned)}
                      </td>
                      <td className="py-3 pr-4 text-right font-semibold text-[#997837]">
                        +{formatCurrency(expectedActiveReturn)}
                      </td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>

          {/* Unified Investment Activity & Profit Center */}
          <section className="bg-white border border-[#E5E8EE] p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E8EE] pb-3.5">
              <div>
                <h2 className="font-serif text-xl font-semibold text-[#0B172A]">
                  Investment Activity &amp; Profit History
                </h2>
                <p className="text-xs text-[#4A5260] mt-0.5">
                  Complete real-time record of active allocations, profit payouts, deposits, orders, withdrawals, and
                  ledger statements.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleDownloadStatement}
                  disabled={downloadingStatement}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542] cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  <FileText className="w-3.5 h-3.5 text-[#C9A968]" />
                  <span>{downloadingStatement ? 'Generating PDF...' : 'Download Statement PDF'}</span>
                </button>
                <Link
                  to="/portal/orders"
                  className="text-xs font-semibold text-[#0B172A] hover:underline whitespace-nowrap shrink-0"
                >
                  Manage Orders
                </Link>
              </div>
            </div>

            {statementError && (
              <div className="p-2.5 border border-[#991B1B]/30 bg-[#991B1B]/5 text-xs text-[#991B1B]">
                {statementError}
              </div>
            )}

            {/* Interactive Segmented Filter Tabs */}
            <div className="flex flex-wrap items-center gap-1.5 border-b border-[#E5E8EE] pb-3">
              {[
                { id: 'all' as const, label: `All Activity (${activityFeed.length})` },
                { id: 'profits' as const, label: `Profits & Dividends (${profitRecordsCount})` },
                { id: 'deposits' as const, label: `Deposits & Orders (${depositsOrdersCount})` },
                { id: 'withdrawals' as const, label: `Withdrawals (${withdrawals.length})` },
                { id: 'ledger' as const, label: `Ledger Transactions (${recentTransactions.length})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActivityTab(tab.id)}
                  className={`px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    activityTab === tab.id
                      ? 'bg-[#0B172A] text-[#FCFBF8]'
                      : 'bg-[#FCFBF8] text-[#4A5260] border border-[#E5E8EE] hover:text-[#0B172A] hover:border-[#0B172A]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Tab 1: Unified All Activity Stream */}
            {activityTab === 'all' && (
              <>
                {activityFeed.length === 0 ? (
                  <div className="py-8 text-sm text-[#4A5260] flex flex-wrap items-center justify-between gap-4">
                    <p>No investment activity recorded yet. Start by subscribing to an investment plan.</p>
                    <Link
                      to="/portal/offerings"
                      className="px-4 py-2 text-xs font-semibold border border-[#0B172A] text-[#0B172A] hover:bg-[#FCFBF8]"
                    >
                      View Investment Plans
                    </Link>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs min-w-[760px]">
                      <thead className="border-b border-[#E5E8EE] text-[#4A5260]">
                        <tr>
                          <th className="py-2.5 pr-4 font-semibold">Date &amp; Time</th>
                          <th className="py-2.5 pr-4 font-semibold">Activity Type</th>
                          <th className="py-2.5 pr-4 font-semibold">Details &amp; Reference</th>
                          <th className="py-2.5 pr-4 text-right font-semibold">Amount</th>
                          <th className="py-2.5 font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E8EE]">
                        {activityFeed.map((item: any) => (
                          <tr key={item.id} className="hover:bg-[#FCFBF8]">
                            <td className="py-3 pr-4 font-mono text-[11px] text-[#4A5260] tabular-nums whitespace-nowrap">
                              {formatDateTime(item.occurredAt)}
                            </td>
                            <td className="py-3 pr-4 font-semibold text-[#0B172A] whitespace-nowrap">
                              {item.typeLabel}
                            </td>
                            <td className="py-3 pr-4">
                              <div className="font-medium text-[#0B172A]">{item.title}</div>
                              <div className="text-[11px] text-[#4A5260] font-mono">
                                {item.reference} · {item.subtitle}
                              </div>
                            </td>
                            <td
                              className={`py-3 pr-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                                item.direction === 'in'
                                  ? 'text-[#146348]'
                                  : item.direction === 'out'
                                  ? 'text-[#991B1B]'
                                  : 'text-[#0B172A]'
                              }`}
                            >
                              {item.direction === 'in' ? '+' : item.direction === 'out' ? '-' : ''}
                              {formatCurrency(item.amount, item.currency)}
                            </td>
                            <td className="py-3">
                              <div className="flex items-center gap-2">
                                <StatusBadge status={item.status} />
                                {item.actionPath && item.actionLabel && (
                                  <Link
                                    to={item.actionPath}
                                    className="text-[11px] font-semibold text-[#997837] hover:underline whitespace-nowrap"
                                  >
                                    {item.actionLabel}
                                  </Link>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}

            {/* Tab 2: Profits, Dividends & Referral Earnings */}
            {activityTab === 'profits' && (
              <div className="space-y-6">
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 border-b border-[#E5E8EE] pb-4 text-xs">
                  <div>
                    <div className="text-[#4A5260]">Plan ROI Profits</div>
                    <div className="font-mono text-lg font-semibold text-[#146348] tabular-nums mt-0.5">
                      +{formatCurrency(investmentProfitsEarned)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#4A5260]">Distributed Dividends</div>
                    <div className="font-mono text-lg font-semibold text-[#146348] tabular-nums mt-0.5">
                      +{formatCurrency(dividendsDistributed)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#4A5260]">Portfolio Valuation Gain</div>
                    <div
                      className={`font-mono text-lg font-semibold tabular-nums mt-0.5 ${
                        valuationProfit < 0 ? 'text-[#991B1B]' : 'text-[#146348]'
                      }`}
                    >
                      {valuationProfit >= 0 ? '+' : ''}
                      {formatCurrency(valuationProfit)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#4A5260]">Referral Commissions</div>
                    <div className="font-mono text-lg font-semibold text-[#146348] tabular-nums mt-0.5">
                      +{formatCurrency(referralProfitEarned)}
                    </div>
                  </div>
                </div>

                {roiProfitTransactions.length === 0 && dividends.length === 0 && recentReferralCommissions.length === 0 ? (
                  <p className="py-6 text-sm text-[#4A5260]">
                    No investment ROI returns, dividend payouts, or referral commission earnings have been recorded yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs min-w-[720px]">
                      <thead className="border-b border-[#E5E8EE] text-[#4A5260]">
                        <tr>
                          <th className="py-2.5 pr-4 font-semibold">Date</th>
                          <th className="py-2.5 pr-4 font-semibold">Source</th>
                          <th className="py-2.5 pr-4 font-semibold">Reference &amp; Details</th>
                          <th className="py-2.5 pr-4 text-right font-semibold">Profit Credited</th>
                          <th className="py-2.5 font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E8EE]">
                        {roiProfitTransactions.map((tx: any) => (
                          <tr key={`roi-row-${tx.id}`} className="hover:bg-[#FCFBF8]">
                            <td className="py-3 pr-4 font-mono text-[11px] text-[#4A5260] whitespace-nowrap">
                              {formatDateTime(tx.occurred_at)}
                            </td>
                            <td className="py-3 pr-4 font-semibold text-[#0B172A]">Plan ROI Profit</td>
                            <td className="py-3 pr-4">
                              <div className="font-medium text-[#0B172A]">{tx.description}</div>
                              <div className="text-[11px] font-mono text-[#4A5260]">
                                {tx.transaction_reference}
                                {tx.accounting_reference ? ` · ${tx.accounting_reference}` : ''}
                              </div>
                            </td>
                            <td className="py-3 pr-4 text-right font-mono font-semibold text-[#146348] tabular-nums">
                              +{formatCurrency(tx.amount, tx.currency)}
                            </td>
                            <td className="py-3">
                              <StatusBadge status="completed" label="Credited" />
                            </td>
                          </tr>
                        ))}
                        {dividends.map((d: any) => (
                          <tr key={`div-row-${d.id}`} className="hover:bg-[#FCFBF8]">
                            <td className="py-3 pr-4 font-mono text-[11px] text-[#4A5260] whitespace-nowrap">
                              {formatDate(d.distributed_at || d.declared_at)}
                            </td>
                            <td className="py-3 pr-4 font-semibold text-[#0B172A]">Dividend Distribution</td>
                            <td className="py-3 pr-4">
                              <div className="font-medium text-[#0B172A]">
                                {d.offering_title} — {d.period_label}
                              </div>
                              <div className="text-[11px] font-mono text-[#4A5260]">
                                {d.dividend_reference} · {formatNumber(d.shares_eligible)} shares @{' '}
                                {formatCurrency(d.rate_per_share, d.currency)}/share
                              </div>
                            </td>
                            <td className="py-3 pr-4 text-right font-mono font-semibold text-[#146348] tabular-nums">
                              +{formatCurrency(d.gross_amount, d.currency)}
                            </td>
                            <td className="py-3">
                              <StatusBadge status={d.status} />
                            </td>
                          </tr>
                        ))}
                        {recentReferralCommissions.map((c: any) => (
                          <tr key={`ref-row-${c.id}`} className="hover:bg-[#FCFBF8]">
                            <td className="py-3 pr-4 font-mono text-[11px] text-[#4A5260] whitespace-nowrap">
                              {formatDate(c.created_at)}
                            </td>
                            <td className="py-3 pr-4 font-semibold text-[#0B172A]">
                              Tier {c.tier} Referral ({c.rate_percent}%)
                            </td>
                            <td className="py-3 pr-4">
                              <div className="font-medium text-[#0B172A]">{c.offering_title}</div>
                              <div className="text-[11px] font-mono text-[#4A5260]">
                                {c.commission_reference} · From {c.source_name} (
                                {formatCurrency(c.investment_amount, c.currency)} invested)
                              </div>
                            </td>
                            <td className="py-3 pr-4 text-right font-mono font-semibold text-[#146348] tabular-nums">
                              +{formatCurrency(c.commission_amount, c.currency)}
                            </td>
                            <td className="py-3">
                              <StatusBadge status={c.status} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Tab 3: Deposits & Investment Orders */}
            {activityTab === 'deposits' && (
              <div className="space-y-6">
                {recentRequests.length > 0 && (
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#4A5260]">
                      Investment Subscription Orders
                    </h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs min-w-[680px]">
                        <thead className="border-b border-[#E5E8EE] text-[#4A5260]">
                          <tr>
                            <th className="py-2 pr-4 font-semibold">Reference</th>
                            <th className="py-2 pr-4 font-semibold">Investment Plan</th>
                            <th className="py-2 pr-4 text-right font-semibold">Shares</th>
                            <th className="py-2 pr-4 text-right font-semibold">Amount</th>
                            <th className="py-2 pr-4 font-semibold">Date</th>
                            <th className="py-2 font-semibold">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E5E8EE]">
                          {recentRequests.map((r: any) => (
                            <tr key={r.id} className="hover:bg-[#FCFBF8]">
                              <td className="py-2.5 pr-4 font-mono tabular-nums font-semibold text-[#0B172A]">
                                {r.request_reference}
                              </td>
                              <td className="py-2.5 pr-4 font-medium text-[#0B172A]">{r.offering_title}</td>
                              <td className="py-2.5 pr-4 text-right font-mono tabular-nums">
                                {formatNumber(r.requested_quantity)}
                              </td>
                              <td className="py-2.5 pr-4 text-right font-mono tabular-nums font-semibold">
                                {formatCurrency(r.total_amount, r.currency)}
                              </td>
                              <td className="py-2.5 pr-4 font-mono text-[11px] text-[#4A5260] whitespace-nowrap">
                                {formatDate(r.created_at)}
                              </td>
                              <td className="py-2.5">
                                <div className="flex items-center gap-2">
                                  <StatusBadge status={r.status} />
                                  {['awaiting_payment', 'submitted', 'under_review'].includes(r.status) && (
                                    <Link
                                      to={`/portal/pay/${r.id}`}
                                      className="text-[11px] font-semibold text-[#997837] hover:underline whitespace-nowrap"
                                    >
                                      Complete Payment
                                    </Link>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {recentDeposits.length > 0 && (
                  <div className="space-y-2.5">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#4A5260]">
                      Submitted Crypto Deposits
                    </h3>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs min-w-[720px]">
                        <thead className="border-b border-[#E5E8EE] text-[#4A5260]">
                          <tr>
                            <th className="py-2 pr-4 font-semibold">Reference</th>
                            <th className="py-2 pr-4 font-semibold">Investment Plan</th>
                            <th className="py-2 pr-4 text-right font-semibold">Deposit Amount</th>
                            <th className="py-2 pr-4 font-semibold">Payment Method</th>
                            <th className="py-2 pr-4 font-semibold">TX / Ref</th>
                            <th className="py-2 pr-4 font-semibold">Submitted</th>
                            <th className="py-2 font-semibold">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E5E8EE]">
                          {recentDeposits.map((dep: any) => (
                            <tr key={dep.id} className="hover:bg-[#FCFBF8]">
                              <td className="py-2.5 pr-4 font-mono tabular-nums font-semibold text-[#0B172A]">
                                {dep.payment_reference}
                              </td>
                              <td className="py-2.5 pr-4">
                                <div className="font-medium text-[#0B172A]">{dep.offering_title}</div>
                                {dep.rejection_reason && dep.status === 'rejected' && (
                                  <div className="text-[11px] text-[#991B1B] mt-0.5">
                                    Reason: {dep.rejection_reason}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 pr-4 text-right font-mono tabular-nums font-semibold text-[#0B172A]">
                                {formatCurrency(dep.submitted_amount, dep.currency)}
                              </td>
                              <td className="py-2.5 pr-4 whitespace-nowrap">
                                {dep.payment_method_name} ({dep.payment_network})
                              </td>
                              <td
                                className="py-2.5 pr-4 font-mono text-[11px] text-[#4A5260] max-w-[160px] truncate"
                                title={dep.transaction_hash}
                              >
                                {dep.transaction_hash}
                              </td>
                              <td className="py-2.5 pr-4 font-mono text-[11px] text-[#4A5260] whitespace-nowrap">
                                {formatDate(dep.created_at)}
                              </td>
                              <td className="py-2.5">
                                <StatusBadge status={dep.status} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {recentRequests.length === 0 && recentDeposits.length === 0 && (
                  <div className="py-6 text-sm text-[#4A5260] flex flex-wrap items-center justify-between gap-4">
                    <p>No investment orders or deposits submitted yet.</p>
                    <Link
                      to="/portal/offerings"
                      className="px-4 py-2 text-xs font-semibold border border-[#0B172A] text-[#0B172A] hover:bg-[#FCFBF8]"
                    >
                      Go to Invest &amp; Deposit
                    </Link>
                  </div>
                )}
              </div>
            )}

            {/* Tab 4: Withdrawals History */}
            {activityTab === 'withdrawals' && (
              <>
                {withdrawals.length === 0 ? (
                  <div className="py-6 text-sm text-[#4A5260] flex flex-wrap items-center justify-between gap-4">
                    <p>No withdrawal requests submitted yet.</p>
                    <Link
                      to="/portal/withdraw"
                      className="px-4 py-2 text-xs font-semibold border border-[#0B172A] text-[#0B172A] hover:bg-[#FCFBF8]"
                    >
                      Request Withdrawal
                    </Link>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs min-w-[720px]">
                      <thead className="border-b border-[#E5E8EE] text-[#4A5260]">
                        <tr>
                          <th className="py-2.5 pr-4 font-semibold">Reference</th>
                          <th className="py-2.5 pr-4 font-semibold">Method &amp; Network</th>
                          <th className="py-2.5 pr-4 font-semibold">Destination Wallet</th>
                          <th className="py-2.5 pr-4 text-right font-semibold">Amount</th>
                          <th className="py-2.5 pr-4 font-semibold">Requested</th>
                          <th className="py-2.5 font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E8EE]">
                        {withdrawals.map((w: any) => (
                          <tr key={w.id} className="hover:bg-[#FCFBF8]">
                            <td className="py-3 pr-4 font-mono font-semibold text-[#0B172A] whitespace-nowrap">
                              {w.withdrawal_reference}
                            </td>
                            <td className="py-3 pr-4 whitespace-nowrap">
                              {w.payout_method}
                              {w.network ? ` (${w.network})` : ''}
                            </td>
                            <td
                              className="py-3 pr-4 font-mono text-[11px] text-[#4A5260] max-w-[200px] truncate"
                              title={w.destination_address}
                            >
                              {w.destination_address}
                              {w.rejection_reason && w.status === 'rejected' && (
                                <div className="text-[#991B1B] font-sans mt-0.5 truncate">
                                  Note: {w.rejection_reason}
                                </div>
                              )}
                            </td>
                            <td className="py-3 pr-4 text-right font-mono font-semibold text-[#991B1B] tabular-nums whitespace-nowrap">
                              -{formatCurrency(w.amount, w.currency)}
                            </td>
                            <td className="py-3 pr-4 font-mono text-[11px] text-[#4A5260] whitespace-nowrap">
                              {formatDateTime(w.created_at)}
                            </td>
                            <td className="py-3">
                              <StatusBadge status={w.status} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}

            {/* Tab 5: Settled Ledger Transactions */}
            {activityTab === 'ledger' && (
              <>
                {recentTransactions.length === 0 ? (
                  <p className="py-6 text-sm text-[#4A5260]">
                    No settled ledger transactions exist yet. Share allocations, dividends, and balance credits appear
                    here once processed.
                  </p>
                ) : (
                  <div className="divide-y divide-[#E5E8EE]">
                    {recentTransactions.map((tx: any) => (
                      <div key={tx.id} className="py-3 flex items-center justify-between gap-4 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-[#0B172A]">{tx.description}</div>
                          <div className="text-[#4A5260] font-mono mt-0.5">
                            {tx.transaction_reference} · {formatDateTime(tx.occurred_at)}
                          </div>
                        </div>
                        <div
                          className={`font-mono font-semibold tabular-nums whitespace-nowrap ${
                            Number(tx.amount) < 0 ? 'text-[#991B1B]' : 'text-[#146348]'
                          }`}
                        >
                          {Number(tx.amount) > 0 ? '+' : ''}
                          {formatCurrency(tx.amount, tx.currency)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </section>

          {/* KYC Verification Status Summary Banner */}
          {(() => {
            const kStatus = data.profile?.kyc_status || 'not_submitted';
            const latestKyc = data.latestKycSubmission;
            const isActionNeeded = kStatus === 'rejected' || kStatus === 'additional_info_required';
            const isApproved = kStatus === 'approved';
            return (
              <section
                className={`border p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs ${
                  isApproved
                    ? 'bg-white border-[#146348]/30'
                    : isActionNeeded
                    ? 'bg-[#991B1B]/5 border-[#991B1B]/30'
                    : 'bg-white border-[#E5E8EE]'
                }`}
              >
                <div className="flex items-start gap-3">
                  {isApproved ? (
                    <ShieldCheck className="w-5 h-5 text-[#146348] shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle
                      className={`w-5 h-5 shrink-0 mt-0.5 ${isActionNeeded ? 'text-[#991B1B]' : 'text-[#997837]'}`}
                    />
                  )}
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#0B172A] text-sm">KYC Compliance Status</span>
                      <StatusBadge status={kStatus} label={formatKycStatusLabel(kStatus)} />
                      {latestKyc?.wallet_address && (
                        <span className="font-mono text-[11px] text-[#4A5260]">
                          · Wallet: {findWalletProviderName(latestKyc.wallet_provider)} (
                          {latestKyc.wallet_verification_status === 'signature_verified'
                            ? 'Signature Verified'
                            : 'Public Address Linked'}
                          )
                        </span>
                      )}
                    </div>
                    <p className="text-[#4A5260] leading-relaxed">
                      {isApproved
                        ? 'Your identity verification is permanently approved. Full investment and withdrawal access is enabled.'
                        : kStatus === 'submitted' || kStatus === 'under_review'
                        ? `Verification package ${latestKyc?.submission_reference || ''} is Pending Review by our Compliance Desk.`
                        : isActionNeeded
                        ? latestKyc?.admin_comments ||
                          'Compliance requested updates to your KYC verification package. Please review and resubmit.'
                        : 'Optional: Submit your identity and residential address documents at any time for verified compliance status.'}
                    </p>
                  </div>
                </div>
                <Link
                  to="/portal/kyc"
                  className="px-4 py-2 text-xs font-semibold border border-[#0B172A] text-[#0B172A] hover:bg-[#0B172A] hover:text-white transition-colors whitespace-nowrap self-start sm:self-center shrink-0"
                >
                  Open KYC Page
                </Link>
              </section>
            );
          })()}

          {/* Referral Link & 3-Tier Commissions Card */}
          {(() => {
            const refCode = data?.referralSummary?.referralCode || data?.profile?.referral_code || '';
            const refLink =
              refCode && typeof window !== 'undefined'
                ? `${window.location.origin}/register?ref=${encodeURIComponent(refCode)}`
                : '';
            const rSettings = data?.referralSettings || {
              enabled: true,
              tier1Percent: 5,
              tier2Percent: 3,
              tier3Percent: 1,
            };
            const handleCopyRefLink = async () => {
              if (!refLink) return;
              try {
                await navigator.clipboard.writeText(refLink);
                setCopiedRefLink(true);
                setTimeout(() => setCopiedRefLink(false), 2200);
              } catch {
                // Ignore clipboard denial
              }
            };
            return (
              <section className="bg-white border border-[#E5E8EE] p-4 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E8EE] pb-3.5">
                  <div className="flex items-start gap-2.5">
                    <Share2 className="w-5 h-5 text-[#997837] shrink-0 mt-0.5" />
                    <div>
                      <h2 className="font-serif text-xl font-semibold text-[#0B172A]">
                        Referral Link &amp; 3-Tier Commissions
                      </h2>
                      <p className="text-xs text-[#4A5260] mt-0.5">
                        Earn Tier 1 ({Number(rSettings.tier1Percent)}%), Tier 2 ({Number(rSettings.tier2Percent)}%),
                        and Tier 3 ({Number(rSettings.tier3Percent)}%) commissions on referred investors&apos;
                        investments.
                      </p>
                    </div>
                  </div>
                  <Link
                    to="/portal/referrals"
                    className="px-3.5 py-2 text-xs font-semibold border border-[#0B172A] text-[#0B172A] hover:bg-[#0B172A] hover:text-white transition-colors whitespace-nowrap"
                  >
                    View Network &amp; Commissions
                  </Link>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                  <div className="lg:col-span-8 flex flex-col sm:flex-row gap-2">
                    <div className="flex-1 px-3 py-2.5 border border-[#D6DAE2] bg-[#FCFBF8] font-mono text-xs text-[#0B172A] break-all">
                      {refLink || 'Generating referral link...'}
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyRefLink}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542] cursor-pointer whitespace-nowrap"
                    >
                      {copiedRefLink ? (
                        <Check className="w-3.5 h-3.5 text-[#C9A968]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedRefLink ? 'Copied' : 'Copy Link'}</span>
                    </button>
                  </div>
                  <div className="lg:col-span-4 grid grid-cols-2 gap-3 text-xs bg-[#FCFBF8] border border-[#E5E8EE] p-3">
                    <div>
                      <div className="text-[#4A5260]">Direct Referrals</div>
                      <div className="font-mono font-semibold text-[#0B172A] text-sm mt-0.5">
                        {data?.referralSummary?.directReferralsCount ?? 0}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#4A5260]">Referral Earned</div>
                      <div className="font-mono font-semibold text-[#146348] text-sm mt-0.5 tabular-nums">
                        {formatCurrency(data?.referralSummary?.totalEarned || 0)}
                      </div>
                    </div>
                  </div>
                </div>
              </section>
            );
          })()}

          {/* Investor Profile (Editable except Email) */}
          <section className="bg-white border border-[#E5E8EE] p-4 sm:p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E8EE] pb-3.5">
              <div>
                <h2 className="font-serif text-xl font-semibold text-[#0B172A]">Investor Profile</h2>
                <p className="text-xs text-[#4A5260] mt-0.5">
                  Personal details and saved withdrawal wallet. Registered email is permanently locked.
                </p>
              </div>
              {!editingProfile ? (
                <button
                  type="button"
                  onClick={() => {
                    syncProfileDraft(data.profile);
                    setProfileError('');
                    setProfileFeedback('');
                    setEditingProfile(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold border border-[#B5924C] text-[#0B172A] hover:bg-[#FCFBF8] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Pencil className="w-3.5 h-3.5 text-[#997837]" />
                  <span>Edit Profile</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    syncProfileDraft(data.profile);
                    setProfileError('');
                    setEditingProfile(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-[#D6DAE2] text-[#4A5260] hover:text-[#0B172A] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
              )}
            </div>

            {profileError && (
              <div className="p-3 border border-[#991B1B]/30 bg-[#991B1B]/5 text-xs text-[#991B1B]">
                {profileError}
              </div>
            )}
            {profileFeedback && (
              <div className="p-3 border border-[#146348]/30 bg-[#146348]/5 text-xs text-[#146348]">
                {profileFeedback}
              </div>
            )}

            {!editingProfile ? (
              <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-4 text-xs">
                <div>
                  <dt className="text-[#4A5260]">Full Legal Name</dt>
                  <dd className="font-semibold text-[#0B172A] mt-0.5">
                    {data.profile?.first_name} {data.profile?.middle_name ? `${data.profile.middle_name} ` : ''}
                    {data.profile?.last_name}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#4A5260] flex items-center gap-1.5">
                    <span>Registered Email</span>
                    <Lock className="w-3 h-3 text-[#997837]" />
                    <span className="text-[11px] text-[#997837]">Locked</span>
                  </dt>
                  <dd className="font-mono text-[#0B172A] mt-0.5 break-all">{data.email}</dd>
                </div>
                <div>
                  <dt className="text-[#4A5260]">Account Number</dt>
                  <dd className="font-mono font-semibold text-[#0B172A] tabular-nums mt-0.5">
                    {data.profile?.account_number}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#4A5260]">Telephone</dt>
                  <dd className="font-mono text-[#0B172A] tabular-nums mt-0.5">{data.profile?.telephone || '—'}</dd>
                </div>
                <div>
                  <dt className="text-[#4A5260]">Date of Birth</dt>
                  <dd className="font-mono text-[#0B172A] tabular-nums mt-0.5">
                    {data.profile?.date_of_birth ? String(data.profile.date_of_birth).slice(0, 10) : '—'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#4A5260]">Country of Residence</dt>
                  <dd className="text-[#0B172A] mt-0.5">{data.profile?.country_of_residence || '—'}</dd>
                </div>
                <div className="sm:col-span-2 lg:col-span-3 pt-3 border-t border-[#E5E8EE]">
                  <dt className="text-[#4A5260]">Residential Address</dt>
                  <dd className="text-[#0B172A] mt-0.5">
                    {[
                      data.profile?.residential_address,
                      data.profile?.city,
                      data.profile?.state_region,
                      data.profile?.postal_code,
                    ]
                      .filter(Boolean)
                      .join(', ') || '—'}
                  </dd>
                </div>
                <div className="sm:col-span-2 lg:col-span-3 pt-3 border-t border-[#E5E8EE]">
                  <dt className="text-[#4A5260]">Saved Withdrawal Wallet</dt>
                  {data.profile?.withdrawal_wallet_address ? (
                    <dd className="mt-1 space-y-0.5">
                      <div className="font-semibold text-[#0B172A]">
                        {data.profile.withdrawal_wallet_method || 'Crypto / Settlement Wallet'}
                        {data.profile.withdrawal_wallet_network ? ` (${data.profile.withdrawal_wallet_network})` : ''}
                      </div>
                      <div className="font-mono text-[#0B172A] break-all">{data.profile.withdrawal_wallet_address}</div>
                    </dd>
                  ) : (
                    <dd className="text-[#4A5260] mt-0.5">
                      Not configured — click <strong>Edit Profile</strong> to save your receiving withdrawal wallet.
                    </dd>
                  )}
                </div>
              </dl>
            ) : (
              profileDraft && (
                <form onSubmit={handleSaveProfile} className="space-y-4 text-xs">
                  <div>
                    <label className="flex items-center gap-1.5 font-semibold text-[#4A5260] mb-1">
                      <Lock className="w-3.5 h-3.5 text-[#997837]" />
                      <span>Registered Email (Locked — Cannot Be Edited)</span>
                    </label>
                    <input
                      type="email"
                      value={data.email || ''}
                      readOnly
                      disabled
                      className="w-full px-3 py-2 font-mono border border-[#E5E8EE] bg-[#F3F4F6] text-[#4A5260] cursor-not-allowed"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-[#1C2026] mb-1">First Name *</label>
                      <input
                        type="text"
                        required
                        value={profileDraft.firstName}
                        onChange={(e) => setProfileDraft({ ...profileDraft, firstName: e.target.value })}
                        className="w-full px-3 py-2 border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A]"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#1C2026] mb-1">Middle Name</label>
                      <input
                        type="text"
                        value={profileDraft.middleName}
                        onChange={(e) => setProfileDraft({ ...profileDraft, middleName: e.target.value })}
                        className="w-full px-3 py-2 border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A]"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#1C2026] mb-1">Last Name *</label>
                      <input
                        type="text"
                        required
                        value={profileDraft.lastName}
                        onChange={(e) => setProfileDraft({ ...profileDraft, lastName: e.target.value })}
                        className="w-full px-3 py-2 border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-[#1C2026] mb-1">Telephone</label>
                      <input
                        type="text"
                        value={profileDraft.telephone}
                        onChange={(e) => setProfileDraft({ ...profileDraft, telephone: e.target.value })}
                        className="w-full px-3 py-2 font-mono border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A]"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#1C2026] mb-1">Date of Birth</label>
                      <input
                        type="date"
                        value={profileDraft.dateOfBirth}
                        onChange={(e) => setProfileDraft({ ...profileDraft, dateOfBirth: e.target.value })}
                        className="w-full px-3 py-2 font-mono border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A]"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#1C2026] mb-1">Country of Residence</label>
                      <input
                        type="text"
                        value={profileDraft.countryOfResidence}
                        onChange={(e) => setProfileDraft({ ...profileDraft, countryOfResidence: e.target.value })}
                        className="w-full px-3 py-2 border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-[#1C2026] mb-1">Residential Address</label>
                    <input
                      type="text"
                      value={profileDraft.residentialAddress}
                      onChange={(e) => setProfileDraft({ ...profileDraft, residentialAddress: e.target.value })}
                      className="w-full px-3 py-2 border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A]"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-[#1C2026] mb-1">City</label>
                      <input
                        type="text"
                        value={profileDraft.city}
                        onChange={(e) => setProfileDraft({ ...profileDraft, city: e.target.value })}
                        className="w-full px-3 py-2 border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A]"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#1C2026] mb-1">State / Region</label>
                      <input
                        type="text"
                        value={profileDraft.stateRegion}
                        onChange={(e) => setProfileDraft({ ...profileDraft, stateRegion: e.target.value })}
                        className="w-full px-3 py-2 border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A]"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-[#1C2026] mb-1">Postal Code</label>
                      <input
                        type="text"
                        value={profileDraft.postalCode}
                        onChange={(e) => setProfileDraft({ ...profileDraft, postalCode: e.target.value })}
                        className="w-full px-3 py-2 font-mono border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A]"
                      />
                    </div>
                  </div>

                  <div className="pt-3 border-t border-[#E5E8EE] space-y-3">
                    <div>
                      <div className="text-xs font-semibold text-[#0B172A]">Withdrawal Wallet Settings</div>
                      <p className="text-[11px] text-[#4A5260] mt-0.5">
                        Enter your public receiving wallet address so it appears automatically on the Withdraw Funds page. Never enter private keys or recovery seed phrases.
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block font-semibold text-[#1C2026] mb-1">Payout Method / Asset</label>
                        <input
                          type="text"
                          list="withdrawal-wallet-method-options"
                          value={profileDraft.withdrawalWalletMethod}
                          onChange={(e) => setProfileDraft({ ...profileDraft, withdrawalWalletMethod: e.target.value })}
                          placeholder="e.g. Tether (USDT) or Bitcoin (BTC)"
                          className="w-full px-3 py-2 border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A]"
                        />
                        <datalist id="withdrawal-wallet-method-options">
                          <option value="Bitcoin (BTC)" />
                          <option value="Ethereum (ETH)" />
                          <option value="Tether (USDT)" />
                          <option value="USD Coin (USDC)" />
                          <option value="Solana (SOL)" />
                          <option value="Bank Wire Settlement" />
                        </datalist>
                      </div>
                      <div>
                        <label className="block font-semibold text-[#1C2026] mb-1">Network</label>
                        <input
                          type="text"
                          value={profileDraft.withdrawalWalletNetwork}
                          onChange={(e) => setProfileDraft({ ...profileDraft, withdrawalWalletNetwork: e.target.value })}
                          placeholder="e.g. TRC20, ERC20, Bitcoin Mainnet"
                          className="w-full px-3 py-2 font-mono border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A]"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block font-semibold text-[#1C2026] mb-1">Public Receiving Wallet Address / Account Ref</label>
                      <input
                        type="text"
                        value={profileDraft.withdrawalWalletAddress}
                        onChange={(e) => setProfileDraft({ ...profileDraft, withdrawalWalletAddress: e.target.value })}
                        placeholder="Enter public receiving wallet address"
                        autoComplete="off"
                        spellCheck={false}
                        className="w-full px-3 py-2 font-mono border border-[#D6DAE2] bg-[#FCFBF8] text-[#0B172A]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        syncProfileDraft(data.profile);
                        setProfileError('');
                        setEditingProfile(false);
                      }}
                      className="px-4 py-2 border border-[#D6DAE2] text-[#4A5260] hover:text-[#0B172A] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingProfile}
                      className="px-5 py-2 bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542] font-semibold cursor-pointer disabled:opacity-60"
                    >
                      {savingProfile ? 'Saving Profile...' : 'Save Profile Changes'}
                    </button>
                  </div>
                </form>
              )
            )}
          </section>

          {/* Open Share Offerings & Account Notifications */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <section className="lg:col-span-6 bg-white border border-[#E5E8EE] p-4 sm:p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-[#E5E8EE] pb-3">
                <h2 className="font-serif text-xl font-semibold text-[#0B172A]">Available Investment Plans</h2>
                <Link to="/portal/offerings" className="text-xs font-semibold text-[#0B172A] hover:underline">
                  View All Plans
                </Link>
              </div>
              <div className="divide-y divide-[#E5E8EE]">
                {(data.availableOfferings || []).slice(0, 4).map((off: any) => (
                  <div key={off.id} className="py-3 flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#0B172A]">{off.title}</div>
                      <div className="text-xs text-[#4A5260] font-mono tabular-nums">
                        {off.reference_code} · ROI: {formatRoi(off.roi_percent)} ·{' '}
                        {formatPlanDuration(
                          off.duration_months,
                          off.duration_days,
                          off.duration_hours,
                          off.duration_unit,
                          off.duration_value
                        )}
                      </div>
                    </div>
                    <Link
                      to={`/portal/offerings?select=${off.id}`}
                      className="px-3 py-1.5 text-xs font-semibold border border-[#D6DAE2] text-[#0B172A] hover:bg-[#F9F7F2] whitespace-nowrap shrink-0"
                    >
                      Invest
                    </Link>
                  </div>
                ))}
              </div>
            </section>

            <section className="lg:col-span-6 bg-white border border-[#E5E8EE] p-4 sm:p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-[#E5E8EE] pb-3">
                <h2 className="font-serif text-xl font-semibold text-[#0B172A]">Account Notifications</h2>
                <Link to="/portal/account" className="text-xs font-semibold text-[#0B172A] hover:underline">
                  View All
                </Link>
              </div>
              {(data.notifications || []).length === 0 ? (
                <p className="py-6 text-sm text-[#4A5260]">No notifications recorded.</p>
              ) : (
                <div className="divide-y divide-[#E5E8EE]">
                  {data.notifications.slice(0, 5).map((n: any) => (
                    <div key={n.id} className="py-3 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-xs font-semibold ${n.is_read ? 'text-[#4A5260]' : 'text-[#0B172A]'}`}>
                          {n.title}
                        </span>
                        <span className="text-[11px] font-mono text-[#4A5260] tabular-nums whitespace-nowrap">
                          {formatDate(n.created_at)}
                        </span>
                      </div>
                      <p className="text-xs text-[#4A5260] leading-relaxed">{n.message}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </PortalShell>
  );
}
