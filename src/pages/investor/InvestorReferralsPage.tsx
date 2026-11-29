import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, Link2, Share2, Users } from 'lucide-react';
import { PortalShell } from '../../components/PortalShell';
import { StatusBadge } from '../../components/StatusBadge';
import { INVESTOR_NAV } from './InvestorDashboardPage';
import { apiRequest } from '../../lib/api';
import { formatCurrency, formatDateTime } from '../../lib/format';

interface NetworkMember {
  tier: 1 | 2 | 3;
  userId: number;
  name: string;
  username: string | null;
  accountNumber: string;
  accountStatus: string;
  joinedAt: string;
  totalInvested: number;
  commissionsGenerated: number;
}

interface CommissionRow {
  id: number;
  commission_reference: string;
  tier: number;
  rate_percent: number;
  investment_amount: number;
  commission_amount: number;
  currency: string;
  status: string;
  created_at: string;
  offering_title: string;
  source_name: string;
  source_username: string | null;
  source_account_number: string;
}

export function InvestorReferralsPage() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [tierFilter, setTierFilter] = useState<'all' | 1 | 2 | 3>('all');

  const loadReferrals = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<any>('/api/investor/referrals');
      setData(res);
    } catch (err: any) {
      setError(err?.message || 'Unable to load referral program details.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReferrals();
  }, [loadReferrals]);

  const referralCode = data?.referralCode || '';
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const referralLink = referralCode ? `${origin}/register?ref=${encodeURIComponent(referralCode)}` : '';
  const settings = data?.referralSettings || { enabled: true, tier1Percent: 5, tier2Percent: 3, tier3Percent: 1 };
  const summary = data?.summary || {};
  const network: NetworkMember[] = data?.network || [];
  const commissions: CommissionRow[] = data?.commissions || [];

  const filteredNetwork =
    tierFilter === 'all' ? network : network.filter((member) => Number(member.tier) === tierFilter);

  const handleCopy = async (value: string, kind: 'link' | 'code') => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      if (kind === 'link') {
        setCopiedLink(true);
        setTimeout(() => setCopiedLink(false), 2200);
      } else {
        setCopiedCode(true);
        setTimeout(() => setCopiedCode(false), 2200);
      }
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  return (
    <PortalShell
      portalTitle="Investor Portal"
      breadcrumbLabel="Referrals & Commissions"
      navItems={INVESTOR_NAV}
      variant="investor"
    >
      <div className="space-y-8 pb-12">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-xs uppercase tracking-[0.18em] text-[#997837] font-semibold">
              Shareholder Referral Program
            </div>
            <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-[#0B172A] mt-1">
              Referral Link &amp; 3-Tier Commissions
            </h1>
            <p className="text-sm text-[#4A5260] mt-1 max-w-2xl">
              Share your personal referral link with prospective investors. When investors across three referral tiers
              complete an investment allocation, commissions are automatically credited to your dashboard balance.
            </p>
          </div>
          <Link
            to="/portal/withdraw"
            className="px-4 py-2.5 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542] whitespace-nowrap"
          >
            Withdraw Commissions
          </Link>
        </div>

        {error && <div className="p-3 border border-[#991B1B]/30 bg-[#991B1B]/5 text-xs text-[#991B1B]">{error}</div>}

        {loading ? (
          <div className="space-y-4">
            <div className="h-36 bg-[#EFECE3]" />
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="h-24 bg-[#EFECE3]" />
              <div className="h-24 bg-[#EFECE3]" />
              <div className="h-24 bg-[#EFECE3]" />
              <div className="h-24 bg-[#EFECE3]" />
            </div>
          </div>
        ) : (
          <>
            {/* Personal Referral Link Card */}
            <section className="bg-white border border-[#E5E8EE] p-4 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E8EE] pb-3.5">
                <div className="flex items-center gap-2.5">
                  <Share2 className="w-5 h-5 text-[#997837] shrink-0" />
                  <div>
                    <h2 className="font-serif text-xl font-semibold text-[#0B172A]">Your Personal Referral Link</h2>
                    <p className="text-xs text-[#4A5260]">
                      New investors who sign up via this link or enter your referral code are linked to your Tier 1
                      network.
                    </p>
                  </div>
                </div>
                <StatusBadge
                  status={settings.enabled ? 'active' : 'suspended'}
                  label={settings.enabled ? 'Program Active' : 'Program Paused'}
                />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
                <div className="lg:col-span-8">
                  <label className="block text-[11px] uppercase tracking-wider text-[#4A5260] font-semibold mb-1.5">
                    Shareable Invitation URL
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="flex-1 flex items-center gap-2 px-3.5 py-2.5 border border-[#D6DAE2] bg-[#FCFBF8] font-mono text-xs text-[#0B172A] break-all">
                      <Link2 className="w-4 h-4 text-[#997837] shrink-0" />
                      <span>{referralLink || 'Generating link...'}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(referralLink, 'link')}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-[#0B172A] text-[#FCFBF8] hover:bg-[#132542] cursor-pointer whitespace-nowrap"
                    >
                      {copiedLink ? <Check className="w-3.5 h-3.5 text-[#C9A968]" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedLink ? 'Link Copied' : 'Copy Referral Link'}</span>
                    </button>
                  </div>
                </div>

                <div className="lg:col-span-4">
                  <label className="block text-[11px] uppercase tracking-wider text-[#4A5260] font-semibold mb-1.5">
                    Referral Code
                  </label>
                  <div className="flex gap-2">
                    <div className="flex-1 px-3.5 py-2.5 border border-[#D6DAE2] bg-[#FCFBF8] font-mono text-xs font-semibold text-[#0B172A]">
                      {referralCode || '—'}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy(referralCode, 'code')}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold border border-[#B5924C] text-[#0B172A] hover:bg-[#FCFBF8] cursor-pointer whitespace-nowrap"
                    >
                      {copiedCode ? <Check className="w-3.5 h-3.5 text-[#146348]" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedCode ? 'Copied' : 'Copy Code'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Active 3-Tier Commission Structure */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                <div className="border border-[#E5E8EE] bg-[#FCFBF8] p-4">
                  <div className="text-[11px] uppercase tracking-wider text-[#4A5260]">Tier 1 — Direct Referrals</div>
                  <div className="font-mono text-2xl font-semibold text-[#0B172A] tabular-nums mt-1">
                    {Number(settings.tier1Percent || 0)}%
                  </div>
                  <div className="text-xs text-[#4A5260] mt-0.5">Investors who register directly with your link</div>
                </div>
                <div className="border border-[#E5E8EE] bg-[#FCFBF8] p-4">
                  <div className="text-[11px] uppercase tracking-wider text-[#4A5260]">Tier 2 — Level 2 Network</div>
                  <div className="font-mono text-2xl font-semibold text-[#0B172A] tabular-nums mt-1">
                    {Number(settings.tier2Percent || 0)}%
                  </div>
                  <div className="text-xs text-[#4A5260] mt-0.5">Investors invited by your Tier 1 referrals</div>
                </div>
                <div className="border border-[#E5E8EE] bg-[#FCFBF8] p-4">
                  <div className="text-[11px] uppercase tracking-wider text-[#4A5260]">Tier 3 — Level 3 Network</div>
                  <div className="font-mono text-2xl font-semibold text-[#0B172A] tabular-nums mt-1">
                    {Number(settings.tier3Percent || 0)}%
                  </div>
                  <div className="text-xs text-[#4A5260] mt-0.5">Investors invited by your Tier 2 referrals</div>
                </div>
              </div>

              {data?.referrer && (
                <div className="text-xs text-[#4A5260] pt-2 border-t border-[#E5E8EE]">
                  Your account was referred by{' '}
                  <strong className="text-[#0B172A]">{data.referrer.name}</strong>{' '}
                  <span className="font-mono">({data.referrer.referralCode || data.referrer.accountNumber})</span>.
                </div>
              )}
            </section>

            {/* Summary KPIs */}
            <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="bg-white border border-[#E5E8EE] p-5">
                <div className="text-xs uppercase tracking-wider text-[#4A5260]">Total Commissions Earned</div>
                <div className="font-mono text-2xl font-semibold text-[#146348] tabular-nums mt-2">
                  {formatCurrency(summary.totalEarned || 0)}
                </div>
                <div className="text-xs text-[#4A5260] mt-1">Credited to dashboard cash balance</div>
              </div>
              <div className="bg-white border border-[#E5E8EE] p-5">
                <div className="text-xs uppercase tracking-wider text-[#4A5260]">Tier 1 (Direct)</div>
                <div className="font-mono text-2xl font-semibold text-[#0B172A] tabular-nums mt-2">
                  {formatCurrency(summary.tier1Earned || 0)}
                </div>
                <div className="text-xs text-[#4A5260] mt-1">{summary.tier1Count || 0} direct referred investors</div>
              </div>
              <div className="bg-white border border-[#E5E8EE] p-5">
                <div className="text-xs uppercase tracking-wider text-[#4A5260]">Tier 2 (Level 2)</div>
                <div className="font-mono text-2xl font-semibold text-[#0B172A] tabular-nums mt-2">
                  {formatCurrency(summary.tier2Earned || 0)}
                </div>
                <div className="text-xs text-[#4A5260] mt-1">{summary.tier2Count || 0} Tier 2 investors</div>
              </div>
              <div className="bg-white border border-[#E5E8EE] p-5">
                <div className="text-xs uppercase tracking-wider text-[#4A5260]">Tier 3 (Level 3)</div>
                <div className="font-mono text-2xl font-semibold text-[#0B172A] tabular-nums mt-2">
                  {formatCurrency(summary.tier3Earned || 0)}
                </div>
                <div className="text-xs text-[#4A5260] mt-1">{summary.tier3Count || 0} Tier 3 investors</div>
              </div>
            </section>

            {/* 3-Tier Referral Network */}
            <section className="bg-white border border-[#E5E8EE] p-4 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E8EE] pb-3">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#997837]" />
                  <h2 className="font-serif text-xl font-semibold text-[#0B172A]">3-Tier Referral Network</h2>
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  {(['all', 1, 2, 3] as const).map((tier) => (
                    <button
                      key={String(tier)}
                      type="button"
                      onClick={() => setTierFilter(tier)}
                      className={`px-3 py-1.5 border font-semibold cursor-pointer ${
                        tierFilter === tier
                          ? 'bg-[#0B172A] text-white border-[#0B172A]'
                          : 'bg-[#FCFBF8] text-[#4A5260] border-[#D6DAE2] hover:border-[#0B172A]'
                      }`}
                    >
                      {tier === 'all' ? `All Tiers (${network.length})` : `Tier ${tier}`}
                    </button>
                  ))}
                </div>
              </div>

              {filteredNetwork.length === 0 ? (
                <p className="text-xs text-[#4A5260]">
                  No referred investors found in this view yet. Share your referral link above to grow your network.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E5E8EE] text-[#4A5260]">
                      <tr>
                        <th className="py-2 pr-4">Tier</th>
                        <th className="py-2 pr-4">Investor</th>
                        <th className="py-2 pr-4">Account Ref</th>
                        <th className="py-2 pr-4">Joined</th>
                        <th className="py-2 pr-4">Total Invested</th>
                        <th className="py-2 pr-4">Commissions Earned</th>
                        <th className="py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E8EE]">
                      {filteredNetwork.map((m) => (
                        <tr key={`${m.tier}-${m.userId}`}>
                          <td className="py-2.5 pr-4 font-mono font-semibold text-[#997837]">Tier {m.tier}</td>
                          <td className="py-2.5 pr-4">
                            <div className="font-semibold text-[#0B172A]">{m.name}</div>
                            {m.username && <div className="font-mono text-[11px] text-[#4A5260]">@{m.username}</div>}
                          </td>
                          <td className="py-2.5 pr-4 font-mono">{m.accountNumber}</td>
                          <td className="py-2.5 pr-4 text-[#4A5260] whitespace-nowrap">{formatDateTime(m.joinedAt)}</td>
                          <td className="py-2.5 pr-4 font-mono tabular-nums">{formatCurrency(m.totalInvested)}</td>
                          <td className="py-2.5 pr-4 font-mono font-semibold text-[#146348] tabular-nums">
                            {formatCurrency(m.commissionsGenerated)}
                          </td>
                          <td className="py-2.5">
                            <StatusBadge status={m.accountStatus} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Commission History Ledger */}
            <section className="bg-white border border-[#E5E8EE] p-4 sm:p-6 space-y-4">
              <div className="border-b border-[#E5E8EE] pb-3">
                <h2 className="font-serif text-xl font-semibold text-[#0B172A]">Referral Commission Ledger</h2>
                <p className="text-xs text-[#4A5260] mt-0.5">
                  Every commission payout credited to your balance from Tier 1, Tier 2, and Tier 3 allocations.
                </p>
              </div>
              {commissions.length === 0 ? (
                <p className="text-xs text-[#4A5260]">No referral commissions have been credited yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E5E8EE] text-[#4A5260]">
                      <tr>
                        <th className="py-2 pr-4">Reference</th>
                        <th className="py-2 pr-4">Date</th>
                        <th className="py-2 pr-4">Tier &amp; Rate</th>
                        <th className="py-2 pr-4">Source Investor</th>
                        <th className="py-2 pr-4">Investment Plan</th>
                        <th className="py-2 pr-4">Investment Amount</th>
                        <th className="py-2 pr-4">Commission Credited</th>
                        <th className="py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E8EE]">
                      {commissions.map((c) => (
                        <tr key={c.id}>
                          <td className="py-2.5 pr-4 font-mono font-semibold text-[#0B172A] whitespace-nowrap">
                            {c.commission_reference}
                          </td>
                          <td className="py-2.5 pr-4 text-[#4A5260] whitespace-nowrap">
                            {formatDateTime(c.created_at)}
                          </td>
                          <td className="py-2.5 pr-4 font-mono whitespace-nowrap">
                            Tier {c.tier} ({Number(c.rate_percent)}%)
                          </td>
                          <td className="py-2.5 pr-4">
                            <div className="font-semibold text-[#0B172A]">{c.source_name}</div>
                            <div className="font-mono text-[11px] text-[#4A5260]">{c.source_account_number}</div>
                          </td>
                          <td className="py-2.5 pr-4">{c.offering_title}</td>
                          <td className="py-2.5 pr-4 font-mono tabular-nums">
                            {formatCurrency(c.investment_amount, c.currency)}
                          </td>
                          <td className="py-2.5 pr-4 font-mono font-semibold text-[#146348] tabular-nums">
                            +{formatCurrency(c.commission_amount, c.currency)}
                          </td>
                          <td className="py-2.5">
                            <StatusBadge status={c.status} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </PortalShell>
  );
}
