import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, ArrowUpRight, Check, Copy, FileText, Lock, Pencil, Share2, ShieldCheck, X } from 'lucide-react';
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

  const availableBalance = Number(data?.metrics?.availableBalance || 0);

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

            <div className="flex flex-wrap items-center gap-4">
              <div className="space-y-1">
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
                to="/portal/kyc"
                className="px-4 py-2.5 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542] whitespace-nowrap"
              >
                {data.profile?.kyc_status === 'approved'
                  ? 'KYC Verified'
                  : data.profile?.kyc_status === 'rejected' || data.profile?.kyc_status === 'additional_info_required'
                  ? 'Resubmit KYC'
                  : data.profile?.kyc_status === 'submitted' || data.profile?.kyc_status === 'under_review'
                  ? 'View KYC Status'
                  : 'Complete KYC Verification'}
              </Link>
            </div>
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

          {/* Key Financial & Operational Figures (100% DB-derived) */}
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
            <div className="bg-white border border-[#E5E8EE] p-6">
              <div className="text-xs uppercase tracking-wider text-[#4A5260]">Total Invested Capital</div>
              <div className="font-mono text-2xl font-semibold text-[#0B172A] tabular-nums mt-2">
                {formatCurrency(data.metrics?.totalInvestedCapital || 0)}
              </div>
              <div className="text-xs text-[#4A5260] mt-1">Verified allocated principal</div>
            </div>

            <div className="bg-white border border-[#E5E8EE] p-6">
              <div className="text-xs uppercase tracking-wider text-[#4A5260]">Total Shareholdings</div>
              <div className="font-mono text-2xl font-semibold text-[#0B172A] tabular-nums mt-2">
                {formatNumber(data.metrics?.totalShareholdings || 0)}
              </div>
              <div className="text-xs text-[#4A5260] mt-1">Allocated shares across offerings</div>
            </div>

            <div className="bg-white border border-[#E5E8EE] p-6">
              <div className="text-xs uppercase tracking-wider text-[#4A5260]">Portfolio Valuation</div>
              <div className="font-mono text-2xl font-semibold text-[#146348] tabular-nums mt-2">
                {data.metrics?.portfolioValuation !== null
                  ? formatCurrency(data.metrics.portfolioValuation)
                  : formatCurrency(data.metrics?.totalInvestedCapital || 0)}
              </div>
              <div className="text-xs text-[#4A5260] mt-1">
                {data.metrics?.portfolioValuation !== null
                  ? 'Based on authorized unit valuations'
                  : 'At acquisition cost basis'}
              </div>
            </div>

            <div className="bg-white border border-[#E5E8EE] p-5 sm:p-6">
              <div className="text-xs uppercase tracking-wider text-[#4A5260]">Withdrawable Balance</div>
              <div className="font-mono text-2xl font-semibold text-[#0B172A] tabular-nums mt-2">
                {formatCurrency(availableBalance)}
              </div>
              <div className="text-xs text-[#146348] font-mono tabular-nums mt-1">
                Dividends: {formatCurrency(data.metrics?.totalDividendsDistributed || 0)}
              </div>
              {Number(data.metrics?.cashBalance || 0) > 0 && (
                <div className="text-xs text-[#997837] font-mono tabular-nums mt-0.5">
                  Cash Balance: {formatCurrency(data.metrics?.cashBalance || 0)}
                </div>
              )}
            </div>
          </section>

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

          {/* Investment Deposits & Verification Status */}
          <section className="bg-white border border-[#E5E8EE] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E8EE] pb-3">
              <div>
                <h2 className="font-serif text-xl font-semibold text-[#0B172A]">Investment Deposits</h2>
                <p className="text-xs text-[#4A5260] mt-0.5">
                  Track submitted cryptocurrency deposits, selected plans, payment networks, and Treasury approval status.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <Link
                  to="/portal/offerings"
                  className="px-3.5 py-1.5 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542] whitespace-nowrap"
                >
                  New Investment
                </Link>
                <Link to="/portal/orders" className="text-xs font-semibold text-[#0B172A] hover:underline whitespace-nowrap">
                  View All
                </Link>
              </div>
            </div>

            {(data.recentDeposits || []).length === 0 ? (
              <div className="py-6 text-sm text-[#4A5260] flex flex-wrap items-center justify-between gap-4">
                <p>No investment deposits submitted yet. Select a plan and make a deposit to begin.</p>
                <Link
                  to="/portal/offerings"
                  className="px-4 py-2 text-xs font-semibold border border-[#0B172A] text-[#0B172A] hover:bg-[#FCFBF8]"
                >
                  Go to Invest &amp; Deposit
                </Link>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs min-w-[720px]">
                  <thead className="border-b border-[#E5E8EE] text-[#4A5260] uppercase tracking-wider">
                    <tr>
                      <th className="py-2.5 pr-4">Reference</th>
                      <th className="py-2.5 pr-4">Investment Plan</th>
                      <th className="py-2.5 pr-4 text-right">Deposit Amount</th>
                      <th className="py-2.5 pr-4">Payment Method</th>
                      <th className="py-2.5 pr-4">TX / Ref</th>
                      <th className="py-2.5 pr-4">Submitted</th>
                      <th className="py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E8EE]">
                    {data.recentDeposits.map((dep: any) => (
                      <tr key={dep.id} className="hover:bg-[#FCFBF8]">
                        <td className="py-3 pr-4 font-mono tabular-nums font-semibold text-[#0B172A]">
                          {dep.payment_reference}
                        </td>
                        <td className="py-3 pr-4">
                          <div className="font-medium text-[#0B172A]">{dep.offering_title}</div>
                          {dep.rejection_reason && dep.status === 'rejected' && (
                            <div className="text-[11px] text-[#991B1B] mt-0.5">Reason: {dep.rejection_reason}</div>
                          )}
                        </td>
                        <td className="py-3 pr-4 text-right font-mono tabular-nums font-semibold text-[#0B172A]">
                          {formatCurrency(dep.submitted_amount, dep.currency)}
                        </td>
                        <td className="py-3 pr-4 whitespace-nowrap">
                          {dep.payment_method_name} ({dep.payment_network})
                        </td>
                        <td className="py-3 pr-4 font-mono text-[11px] text-[#4A5260] max-w-[160px] truncate" title={dep.transaction_hash}>
                          {dep.transaction_hash}
                        </td>
                        <td className="py-3 pr-4 font-mono text-[11px] text-[#4A5260] whitespace-nowrap">
                          {formatDate(dep.created_at)}
                        </td>
                        <td className="py-3">
                          <StatusBadge status={dep.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            {/* Recent Investment Requests */}
            <section className="lg:col-span-7 bg-white border border-[#E5E8EE] p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-[#E5E8EE] pb-3">
                <h2 className="font-serif text-xl font-semibold text-[#0B172A]">Recent Investment Requests</h2>
                <Link to="/portal/orders" className="text-xs font-semibold text-[#0B172A] hover:underline">
                  Manage Orders
                </Link>
              </div>
              {(data.recentRequests || []).length === 0 ? (
                <div className="py-8 text-sm text-[#4A5260] space-y-3">
                  <p>You have not submitted any share subscription requests yet.</p>
                  <Link
                    to="/portal/offerings"
                    className="inline-block px-4 py-2 text-xs font-semibold bg-[#0B172A] text-white"
                  >
                    Explore Available Offerings
                  </Link>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E5E8EE] text-[#4A5260]">
                      <tr>
                        <th className="py-2.5 pr-4">Reference</th>
                        <th className="py-2.5 pr-4">Offering</th>
                        <th className="py-2.5 pr-4 text-right">Shares</th>
                        <th className="py-2.5 pr-4 text-right">Amount</th>
                        <th className="py-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E8EE]">
                      {data.recentRequests.map((r: any) => (
                        <tr key={r.id}>
                          <td className="py-3 pr-4 font-mono tabular-nums text-[#0B172A]">{r.request_reference}</td>
                          <td className="py-3 pr-4">{r.offering_title}</td>
                          <td className="py-3 pr-4 text-right font-mono tabular-nums">{formatNumber(r.requested_quantity)}</td>
                          <td className="py-3 pr-4 text-right font-mono tabular-nums">
                            {formatCurrency(r.total_amount, r.currency)}
                          </td>
                          <td className="py-3">
                            <StatusBadge status={r.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Notifications & Recent Activity */}
            <section className="lg:col-span-5 bg-white border border-[#E5E8EE] p-6 space-y-4">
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

          {/* Recent Portfolio Transactions & Available Offerings */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <section className="lg:col-span-6 bg-white border border-[#E5E8EE] p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E8EE] pb-3">
                <h2 className="font-serif text-xl font-semibold text-[#0B172A]">Recent Ledger Transactions</h2>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleDownloadStatement}
                    disabled={downloadingStatement}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542] cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                  >
                    <FileText className="w-3.5 h-3.5 text-[#C9A968]" />
                    <span>{downloadingStatement ? 'Generating...' : 'Download PDF'}</span>
                  </button>
                  <Link
                    to="/portal/portfolio"
                    className="text-xs font-semibold text-[#0B172A] hover:underline whitespace-nowrap shrink-0"
                  >
                    Portfolio Statements
                  </Link>
                </div>
              </div>
              {statementError && (
                <div className="p-2.5 border border-[#991B1B]/30 bg-[#991B1B]/5 text-xs text-[#991B1B]">
                  {statementError}
                </div>
              )}
              {(data.recentTransactions || []).length === 0 ? (
                <p className="py-6 text-sm text-[#4A5260]">
                  No settled ledger transactions exist yet. Share allocations appear here once payment verification is approved.
                </p>
              ) : (
                <div className="divide-y divide-[#E5E8EE]">
                  {data.recentTransactions.map((tx: any) => (
                    <div key={tx.id} className="py-3 flex items-center justify-between gap-4 text-xs">
                      <div>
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
                        {formatCurrency(tx.amount, tx.currency)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="lg:col-span-6 bg-white border border-[#E5E8EE] p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-[#E5E8EE] pb-3">
                <h2 className="font-serif text-xl font-semibold text-[#0B172A]">Open Share Offerings</h2>
                <Link to="/portal/offerings" className="text-xs font-semibold text-[#0B172A] hover:underline">
                  Subscribe
                </Link>
              </div>
              <div className="divide-y divide-[#E5E8EE]">
                {(data.availableOfferings || []).slice(0, 4).map((off: any) => (
                  <div key={off.id} className="py-3 flex items-center justify-between gap-4">
                    <div>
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
                      className="px-3 py-1.5 text-xs font-semibold border border-[#D6DAE2] text-[#0B172A] hover:bg-[#F9F7F2] whitespace-nowrap"
                    >
                      Select
                    </Link>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      )}
    </PortalShell>
  );
}
