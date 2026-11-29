import React, { useCallback, useEffect, useState } from 'react';
import { Percent, Share2, Users } from 'lucide-react';
import { PortalShell } from '../../components/PortalShell';
import { StatusBadge } from '../../components/StatusBadge';
import { ADMIN_NAV } from './AdminDashboardPage';
import { apiRequest } from '../../lib/api';
import { formatCurrency, formatDateTime } from '../../lib/format';

export function AdminReferralsPage() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  const [form, setForm] = useState({
    enabled: true,
    tier1Percent: '5',
    tier2Percent: '3',
    tier3Percent: '1',
  });

  const loadReferrals = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<any>('/api/admin/referrals');
      setData(res);
      const s = res?.settings || {};
      setForm({
        enabled: s.enabled !== false,
        tier1Percent: String(s.tier1Percent ?? 5),
        tier2Percent: String(s.tier2Percent ?? 3),
        tier3Percent: String(s.tier3Percent ?? 1),
      });
    } catch (err: any) {
      setError(err?.message || 'Unable to load referral program data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReferrals();
    const onRefresh = () => loadReferrals();
    window.addEventListener('richmond:admin-refresh', onRefresh);
    return () => window.removeEventListener('richmond:admin-refresh', onRefresh);
  }, [loadReferrals]);

  const totalCombined =
    (Number(form.tier1Percent) || 0) + (Number(form.tier2Percent) || 0) + (Number(form.tier3Percent) || 0);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFeedback('');

    const t1 = Number(form.tier1Percent);
    const t2 = Number(form.tier2Percent);
    const t3 = Number(form.tier3Percent);
    if ([t1, t2, t3].some((v) => !Number.isFinite(v) || v < 0 || v > 100)) {
      setError('Each tier percentage must be between 0% and 100%.');
      return;
    }
    if (t1 + t2 + t3 > 100) {
      setError('Combined Tier 1 + Tier 2 + Tier 3 commission rates cannot exceed 100%.');
      return;
    }

    setSaving(true);
    try {
      await apiRequest('/api/admin/referral-settings', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: form.enabled,
          tier1Percent: t1,
          tier2Percent: t2,
          tier3Percent: t3,
        }),
      });
      setFeedback('3-tier referral commission rates updated successfully.');
      await loadReferrals();
    } catch (err: any) {
      setError(err?.message || 'Unable to save referral settings.');
    } finally {
      setSaving(false);
    }
  };

  const summary = data?.summary || {};
  const topReferrers: any[] = data?.topReferrers || [];
  const commissions: any[] = data?.commissions || [];

  return (
    <PortalShell
      portalTitle="Administrator Portal"
      breadcrumbLabel="Referral Program"
      navItems={ADMIN_NAV}
      variant="admin"
    >
      <div className="space-y-8 pb-12">
        <div>
          <div className="text-xs uppercase tracking-[0.18em] text-[#997837] font-semibold">
            Multi-Tier Growth &amp; Incentives
          </div>
          <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-[#0B172A] mt-1">
            3-Tier Referral Program &amp; Commissions
          </h1>
          <p className="text-sm text-[#4A5260] mt-1">
            Configure Tier 1, Tier 2, and Tier 3 commission percentages and monitor automated referral payouts across the
            platform.
          </p>
        </div>

        {error && <div className="p-3 border border-[#991B1B]/30 bg-[#991B1B]/5 text-xs text-[#991B1B]">{error}</div>}
        {feedback && <div className="p-3 border border-[#146348]/30 bg-[#146348]/5 text-xs text-[#146348]">{feedback}</div>}

        {/* 3-Tier Commission Configuration Form */}
        <form onSubmit={handleSaveSettings} className="bg-white border border-[#E5E8EE] p-4 sm:p-6 space-y-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E8EE] pb-3.5">
            <div className="flex items-center gap-2">
              <Percent className="w-4 h-4 text-[#997837]" />
              <div>
                <h2 className="font-serif text-xl font-semibold text-[#0B172A]">
                  3-Tier Commission Rate Configuration
                </h2>
                <p className="text-[#4A5260] mt-0.5">
                  Percentages are calculated on each completed investment allocation and credited to referrers&apos;
                  dashboard cash balances.
                </p>
              </div>
            </div>
            <label className="inline-flex items-center gap-2 px-3 py-1.5 border border-[#D6DAE2] bg-[#FCFBF8] font-semibold text-[#0B172A] cursor-pointer">
              <input
                type="checkbox"
                checked={form.enabled}
                onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
              />
              <span>{form.enabled ? 'Referral Program Enabled' : 'Referral Program Paused'}</span>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="border border-[#E5E8EE] bg-[#FCFBF8] p-4 space-y-2">
              <label className="block font-semibold text-[#0B172A]">Tier 1 Commission (%) — Direct Referrer</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="100"
                required
                value={form.tier1Percent}
                onChange={(e) => setForm({ ...form, tier1Percent: e.target.value })}
                className="w-full px-3 py-2 font-mono text-sm border border-[#D6DAE2] bg-white"
              />
              <p className="text-[11px] text-[#4A5260]">Paid to the investor who directly referred the buyer.</p>
            </div>

            <div className="border border-[#E5E8EE] bg-[#FCFBF8] p-4 space-y-2">
              <label className="block font-semibold text-[#0B172A]">Tier 2 Commission (%) — Level 2 Upline</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="100"
                required
                value={form.tier2Percent}
                onChange={(e) => setForm({ ...form, tier2Percent: e.target.value })}
                className="w-full px-3 py-2 font-mono text-sm border border-[#D6DAE2] bg-white"
              />
              <p className="text-[11px] text-[#4A5260]">Paid to the sponsor of the Tier 1 referrer.</p>
            </div>

            <div className="border border-[#E5E8EE] bg-[#FCFBF8] p-4 space-y-2">
              <label className="block font-semibold text-[#0B172A]">Tier 3 Commission (%) — Level 3 Upline</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="100"
                required
                value={form.tier3Percent}
                onChange={(e) => setForm({ ...form, tier3Percent: e.target.value })}
                className="w-full px-3 py-2 font-mono text-sm border border-[#D6DAE2] bg-white"
              />
              <p className="text-[11px] text-[#4A5260]">Paid to the sponsor of the Tier 2 referrer.</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
            <div className="text-xs text-[#4A5260]">
              Combined 3-tier payout rate:{' '}
              <strong className={`font-mono ${totalCombined > 100 ? 'text-[#991B1B]' : 'text-[#0B172A]'}`}>
                {totalCombined.toFixed(2)}%
              </strong>{' '}
              (max 100%)
            </div>
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2.5 bg-[#0B172A] text-white font-semibold hover:bg-[#132542] disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'Saving Rates...' : 'Save Referral Commission Rates'}
            </button>
          </div>
        </form>

        {loading ? (
          <div className="h-44 bg-[#EFECE3]" />
        ) : (
          <>
            {/* Summary Metrics */}
            <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
              <div className="bg-white border border-[#E5E8EE] p-5">
                <div className="text-xs uppercase tracking-wider text-[#4A5260]">Total Paid Out</div>
                <div className="font-mono text-2xl font-semibold text-[#146348] tabular-nums mt-2">
                  {formatCurrency(summary.totalCommissionsPaid || 0)}
                </div>
                <div className="text-xs text-[#4A5260] mt-1">{summary.commissionsCount || 0} payouts</div>
              </div>
              <div className="bg-white border border-[#E5E8EE] p-5">
                <div className="text-xs uppercase tracking-wider text-[#4A5260]">Tier 1 Paid</div>
                <div className="font-mono text-2xl font-semibold text-[#0B172A] tabular-nums mt-2">
                  {formatCurrency(summary.tier1Total || 0)}
                </div>
              </div>
              <div className="bg-white border border-[#E5E8EE] p-5">
                <div className="text-xs uppercase tracking-wider text-[#4A5260]">Tier 2 Paid</div>
                <div className="font-mono text-2xl font-semibold text-[#0B172A] tabular-nums mt-2">
                  {formatCurrency(summary.tier2Total || 0)}
                </div>
              </div>
              <div className="bg-white border border-[#E5E8EE] p-5">
                <div className="text-xs uppercase tracking-wider text-[#4A5260]">Tier 3 Paid</div>
                <div className="font-mono text-2xl font-semibold text-[#0B172A] tabular-nums mt-2">
                  {formatCurrency(summary.tier3Total || 0)}
                </div>
              </div>
              <div className="bg-white border border-[#E5E8EE] p-5">
                <div className="text-xs uppercase tracking-wider text-[#4A5260]">Referred Investors</div>
                <div className="font-mono text-2xl font-semibold text-[#0B172A] tabular-nums mt-2">
                  {summary.totalReferredInvestors || 0}
                </div>
              </div>
            </section>

            {/* Top Referrers */}
            <section className="bg-white border border-[#E5E8EE] p-4 sm:p-6 space-y-4">
              <div className="flex items-center gap-2 border-b border-[#E5E8EE] pb-3">
                <Users className="w-4 h-4 text-[#997837]" />
                <h2 className="font-serif text-xl font-semibold text-[#0B172A]">Active Referrers</h2>
              </div>
              {topReferrers.length === 0 ? (
                <p className="text-xs text-[#4A5260]">No investors have active referrals or earned commissions yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E5E8EE] text-[#4A5260]">
                      <tr>
                        <th className="py-2 pr-4">Investor</th>
                        <th className="py-2 pr-4">Account Ref</th>
                        <th className="py-2 pr-4">Referral Code</th>
                        <th className="py-2 pr-4">Direct Referrals</th>
                        <th className="py-2">Total Commissions Earned</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E8EE]">
                      {topReferrers.map((r) => (
                        <tr key={r.userId}>
                          <td className="py-2.5 pr-4">
                            <div className="font-semibold text-[#0B172A]">{r.name}</div>
                            <div className="text-[11px] text-[#4A5260]">{r.email}</div>
                          </td>
                          <td className="py-2.5 pr-4 font-mono">{r.accountNumber}</td>
                          <td className="py-2.5 pr-4 font-mono font-semibold text-[#997837]">{r.referralCode}</td>
                          <td className="py-2.5 pr-4 font-mono tabular-nums">{r.directReferrals}</td>
                          <td className="py-2.5 font-mono font-semibold text-[#146348] tabular-nums">
                            {formatCurrency(r.totalEarned)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Commission Payout Ledger */}
            <section className="bg-white border border-[#E5E8EE] p-4 sm:p-6 space-y-4">
              <div className="flex items-center gap-2 border-b border-[#E5E8EE] pb-3">
                <Share2 className="w-4 h-4 text-[#997837]" />
                <h2 className="font-serif text-xl font-semibold text-[#0B172A]">Commission Payout Ledger</h2>
              </div>
              {commissions.length === 0 ? (
                <p className="text-xs text-[#4A5260]">No referral commission payouts have been recorded yet.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#E5E8EE] text-[#4A5260]">
                      <tr>
                        <th className="py-2 pr-4">Reference</th>
                        <th className="py-2 pr-4">Date</th>
                        <th className="py-2 pr-4">Beneficiary</th>
                        <th className="py-2 pr-4">Source Investor</th>
                        <th className="py-2 pr-4">Tier &amp; Rate</th>
                        <th className="py-2 pr-4">Plan</th>
                        <th className="py-2 pr-4">Invested</th>
                        <th className="py-2 pr-4">Commission</th>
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
                          <td className="py-2.5 pr-4">
                            <div className="font-semibold text-[#0B172A]">
                              {c.beneficiary_first_name} {c.beneficiary_last_name}
                            </div>
                            <div className="font-mono text-[11px] text-[#4A5260]">{c.beneficiary_account_number}</div>
                          </td>
                          <td className="py-2.5 pr-4">
                            <div>
                              {c.source_first_name} {c.source_last_name}
                            </div>
                            <div className="font-mono text-[11px] text-[#4A5260]">{c.source_account_number}</div>
                          </td>
                          <td className="py-2.5 pr-4 font-mono whitespace-nowrap">
                            Tier {c.tier} ({Number(c.rate_percent)}%)
                          </td>
                          <td className="py-2.5 pr-4">{c.offering_title || 'Investment Plan'}</td>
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
