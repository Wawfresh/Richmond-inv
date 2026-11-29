import crypto from 'node:crypto';
import type { Knex } from 'knex';
import { generateReference } from './crypto.ts';

export interface ReferralSettings {
  enabled: boolean;
  tier1Percent: number;
  tier2Percent: number;
  tier3Percent: number;
}

export interface DistributedCommission {
  tier: number;
  beneficiaryUserId: number;
  ratePercent: number;
  commissionAmount: number;
  commissionReference: string;
}

export async function generateUniqueReferralCode(dbOrTrx: Knex | Knex.Transaction): Promise<string> {
  for (let i = 0; i < 16; i++) {
    const code = `RINV${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const existing = await dbOrTrx('investor_profiles').where({ referral_code: code }).first();
    if (!existing) return code;
  }
  return `RINV${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export async function ensureInvestorReferralCode(
  dbOrTrx: Knex | Knex.Transaction,
  userId: number
): Promise<string> {
  const profile = await dbOrTrx('investor_profiles').where({ user_id: userId }).first();
  if (!profile) return '';
  if (profile.referral_code && String(profile.referral_code).trim()) {
    return String(profile.referral_code).trim();
  }
  const code = await generateUniqueReferralCode(dbOrTrx);
  await dbOrTrx('investor_profiles').where({ user_id: userId }).update({
    referral_code: code,
    updated_at: new Date(),
  });
  return code;
}

export async function resolveReferrerByCode(
  dbOrTrx: Knex | Knex.Transaction,
  rawCode: string
): Promise<{
  userId: number;
  firstName: string;
  lastName: string;
  accountNumber: string;
  referralCode: string;
} | null> {
  const cleaned = String(rawCode || '').trim();
  if (!cleaned || cleaned.length > 48) return null;

  const upperCode = cleaned.toUpperCase();
  const lowerUsername = cleaned.toLowerCase();

  let row = await dbOrTrx('investor_profiles')
    .join('users', 'investor_profiles.user_id', 'users.id')
    .where('users.account_type', 'investor')
    .where('users.account_status', 'active')
    .whereRaw('UPPER(investor_profiles.referral_code) = ?', [upperCode])
    .select(
      'users.id as user_id',
      'investor_profiles.first_name',
      'investor_profiles.last_name',
      'investor_profiles.account_number',
      'investor_profiles.referral_code'
    )
    .first();

  if (!row) {
    row = await dbOrTrx('investor_profiles')
      .join('users', 'investor_profiles.user_id', 'users.id')
      .where('users.account_type', 'investor')
      .where('users.account_status', 'active')
      .andWhere((qb) => {
        qb.whereRaw('UPPER(investor_profiles.account_number) = ?', [upperCode]).orWhereRaw(
          'LOWER(users.username) = ?',
          [lowerUsername]
        );
      })
      .select(
        'users.id as user_id',
        'investor_profiles.first_name',
        'investor_profiles.last_name',
        'investor_profiles.account_number',
        'investor_profiles.referral_code'
      )
      .first();
  }

  if (!row) return null;

  let referralCode = String(row.referral_code || '').trim();
  if (!referralCode) {
    referralCode = await ensureInvestorReferralCode(dbOrTrx, Number(row.user_id));
  }

  return {
    userId: Number(row.user_id),
    firstName: String(row.first_name || ''),
    lastName: String(row.last_name || ''),
    accountNumber: String(row.account_number || ''),
    referralCode,
  };
}

function parseNonNegativeRate(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 100) return fallback;
  return Number(n.toFixed(4));
}

export async function getReferralSettings(dbOrTrx: Knex | Knex.Transaction): Promise<ReferralSettings> {
  const keys = [
    'referral_program_enabled',
    'referral_tier_1_percent',
    'referral_tier_2_percent',
    'referral_tier_3_percent',
  ];
  const rows = await dbOrTrx('system_settings').whereIn('setting_key', keys).select('setting_key', 'setting_value');
  const map = new Map<string, string>(rows.map((r: any) => [r.setting_key, String(r.setting_value ?? '')]));

  const enabledRaw = map.get('referral_program_enabled');
  const enabled = enabledRaw === undefined ? true : enabledRaw.toLowerCase() !== 'false' && enabledRaw !== '0';

  return {
    enabled,
    tier1Percent: parseNonNegativeRate(map.get('referral_tier_1_percent'), 5),
    tier2Percent: parseNonNegativeRate(map.get('referral_tier_2_percent'), 3),
    tier3Percent: parseNonNegativeRate(map.get('referral_tier_3_percent'), 1),
  };
}

export async function distributeReferralCommissionsTx(
  trx: Knex.Transaction | Knex,
  params: {
    investorUserId: number;
    investmentRequestId: number;
    offeringId: number | null;
    offeringTitle: string;
    requestReference: string;
    investmentAmount: number;
    currency: string;
    actorUserId: number | null;
  }
): Promise<DistributedCommission[]> {
  const investmentAmount = Number(params.investmentAmount || 0);
  if (!Number.isFinite(investmentAmount) || investmentAmount <= 0) return [];

  const settings = await getReferralSettings(trx);
  if (!settings.enabled) return [];

  const tierRates = [settings.tier1Percent, settings.tier2Percent, settings.tier3Percent];
  const sourceProfile = await trx('investor_profiles').where({ user_id: params.investorUserId }).first();
  if (!sourceProfile || !sourceProfile.referred_by_user_id) return [];

  const sourceUser = await trx('users').where({ id: params.investorUserId }).select('username').first();
  const sourceDisplay =
    sourceUser?.username
      ? `@${sourceUser.username}`
      : `${sourceProfile.first_name || ''} ${sourceProfile.last_name || ''}`.trim() || sourceProfile.account_number;

  const visited = new Set<number>([params.investorUserId]);
  let nextReferrerId: number | null = Number(sourceProfile.referred_by_user_id) || null;
  const distributed: DistributedCommission[] = [];
  const now = new Date();

  for (let idx = 0; idx < 3; idx++) {
    const tier = idx + 1;
    if (!nextReferrerId || visited.has(nextReferrerId)) break;
    visited.add(nextReferrerId);

    const beneficiaryUser = await trx('users').where({ id: nextReferrerId }).first();
    const beneficiaryProfile = await trx('investor_profiles').where({ user_id: nextReferrerId }).first();

    const upstreamReferrerId = beneficiaryProfile?.referred_by_user_id
      ? Number(beneficiaryProfile.referred_by_user_id)
      : null;

    const ratePercent = tierRates[idx] ?? 0;
    const isEligibleBeneficiary =
      beneficiaryUser &&
      beneficiaryUser.account_type === 'investor' &&
      beneficiaryUser.account_status === 'active' &&
      beneficiaryProfile;

    if (isEligibleBeneficiary && ratePercent > 0) {
      const commissionAmount = Number(((investmentAmount * ratePercent) / 100).toFixed(2));
      if (commissionAmount >= 0.01) {
        const alreadyCredited = await trx('referral_commissions')
          .where({ investment_request_id: params.investmentRequestId, tier })
          .first();

        if (!alreadyCredited) {
          const commissionRef = generateReference('RINV-REF');
          await trx('referral_commissions').insert({
            commission_reference: commissionRef,
            beneficiary_user_id: nextReferrerId,
            source_user_id: params.investorUserId,
            investment_request_id: params.investmentRequestId,
            offering_id: params.offeringId,
            tier,
            rate_percent: ratePercent,
            investment_amount: investmentAmount,
            commission_amount: commissionAmount,
            currency: params.currency || 'USD',
            status: 'credited',
            created_at: now,
          });

          const nextCash = Number((Number(beneficiaryProfile.cash_balance || 0) + commissionAmount).toFixed(2));
          await trx('investor_profiles').where({ user_id: nextReferrerId }).update({
            cash_balance: nextCash,
            updated_at: now,
          });

          await trx('portfolio_transactions').insert({
            transaction_reference: generateReference('RINV-TX'),
            user_id: nextReferrerId,
            offering_id: params.offeringId,
            investment_request_id: params.investmentRequestId,
            transaction_type: 'referral_commission',
            quantity: 0,
            unit_price: 0,
            amount: commissionAmount,
            currency: params.currency || 'USD',
            accounting_reference: commissionRef,
            description: `Tier ${tier} referral commission (${ratePercent}%) from ${sourceDisplay} on ${params.offeringTitle}`,
            recorded_by: params.actorUserId,
            occurred_at: now,
          });

          await trx('notifications').insert({
            user_id: nextReferrerId,
            category: 'referral_commission',
            title: `Tier ${tier} Referral Commission Credited (${commissionRef})`,
            message: `You earned ${params.currency || 'USD'} ${commissionAmount.toLocaleString()} (${ratePercent}% Tier ${tier} commission) from ${sourceDisplay}'s investment in ${params.offeringTitle}. It has been added to your dashboard balance.`,
            related_entity_type: 'investment_request',
            related_entity_id: params.investmentRequestId,
            is_read: false,
            created_at: now,
          });

          distributed.push({
            tier,
            beneficiaryUserId: nextReferrerId,
            ratePercent,
            commissionAmount,
            commissionReference: commissionRef,
          });
        }
      }
    }

    nextReferrerId = upstreamReferrerId;
  }

  return distributed;
}
