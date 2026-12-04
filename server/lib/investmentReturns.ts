import type { Knex } from 'knex';
import { generateReference } from './crypto.ts';
import { createNotification } from './notifications.ts';

export type PlanDurationUnit = 'hours' | 'days' | 'daily' | 'month';

export interface OfferingPlanConfig {
  roi_percent?: number | string | null;
  duration_unit?: string | null;
  duration_value?: number | string | null;
  duration_months?: number | string | null;
  duration_days?: number | string | null;
  duration_hours?: number | string | null;
}

export interface ComputedPlanSchedule {
  roiPercent: number;
  durationUnit: PlanDurationUnit;
  durationValue: number;
  expectedProfit: number;
  payoutCyclesTotal: number;
  nextPayoutAt: Date;
  maturesAt: Date;
}

const VALID_DURATION_UNITS = new Set<PlanDurationUnit>(['hours', 'days', 'daily', 'month']);

/**
 * Safely parse timestamps returned by either SQLite (epoch ms, ISO string, or 'YYYY-MM-DD HH:MM:SS' UTC)
 * or MySQL2 (Date object or ISO/SQL string).
 */
export function parseDbTimestamp(value: unknown): Date | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const str = String(value).trim();
  if (!str) return null;
  if (/^\d+$/.test(str)) {
    const d = new Date(Number(str));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  // Handle SQLite / MySQL 'YYYY-MM-DD HH:MM:SS' as UTC
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(str)) {
    const d = new Date(`${str.replace(' ', 'T')}Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? null : d;
}

function addCalendarMonths(baseDate: Date, months: number): Date {
  const result = new Date(baseDate.getTime());
  const originalDay = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const daysInTargetMonth = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(originalDay, daysInTargetMonth));
  return result;
}

/**
 * Compute exact maturity date, ROI profit, and payout schedule from the admin-configured plan settings.
 */
export function computePlanSchedule(
  offering: OfferingPlanConfig,
  principalAmount: number,
  startedAt: Date = new Date()
): ComputedPlanSchedule {
  const safePrincipal = Number.isFinite(principalAmount) && principalAmount > 0 ? principalAmount : 0;
  const rawRoi = Number(offering?.roi_percent ?? 0);
  const roiPercent = Number.isFinite(rawRoi) && rawRoi >= 0 ? Number(rawRoi.toFixed(2)) : 0;

  const rawUnit = String(offering?.duration_unit || '').trim().toLowerCase() as PlanDurationUnit;
  const rawVal = Math.floor(Number(offering?.duration_value || 0));

  let durationUnit: PlanDurationUnit = 'month';
  let durationValue = 1;

  if (VALID_DURATION_UNITS.has(rawUnit) && rawVal > 0) {
    durationUnit = rawUnit;
    durationValue = rawVal;
  } else {
    const hours = Math.floor(Number(offering?.duration_hours || 0));
    const days = Math.floor(Number(offering?.duration_days || 0));
    const months = Math.floor(Number(offering?.duration_months || 0));

    if (hours > 0 && days <= 0 && months <= 0) {
      durationUnit = 'hours';
      durationValue = hours;
    } else if (days > 0 && months <= 0) {
      durationUnit = 'days';
      durationValue = days;
    } else if (months > 0) {
      durationUnit = 'month';
      durationValue = months;
    } else if (hours > 0) {
      durationUnit = 'hours';
      durationValue = hours;
    } else if (days > 0) {
      durationUnit = 'days';
      durationValue = days;
    } else {
      durationUnit = 'month';
      durationValue = 1;
    }
  }

  let maturesAt: Date;
  if (durationUnit === 'hours') {
    maturesAt = new Date(startedAt.getTime() + durationValue * 3600_000);
  } else if (durationUnit === 'days' || durationUnit === 'daily') {
    maturesAt = new Date(startedAt.getTime() + durationValue * 86400_000);
  } else {
    maturesAt = addCalendarMonths(startedAt, durationValue);
  }

  const expectedProfit = Number(((safePrincipal * roiPercent) / 100).toFixed(2));
  const isDailyMultiCycle = durationUnit === 'daily' && durationValue > 1;
  const payoutCyclesTotal = isDailyMultiCycle ? durationValue : 1;
  const nextPayoutAt = isDailyMultiCycle ? new Date(startedAt.getTime() + 86400_000) : maturesAt;

  return {
    roiPercent,
    durationUnit,
    durationValue,
    expectedProfit,
    payoutCyclesTotal,
    nextPayoutAt,
    maturesAt,
  };
}

interface PendingNotification {
  userId: number;
  category: string;
  title: string;
  message: string;
  relatedEntityType: string;
  relatedEntityId: number;
}

const inFlightLocks = new Map<string, Promise<{ processedCount: number; totalCredited: number }>>();

/**
 * Atomically settles all due daily profit cycles and matured investment plans.
 * Safe to call concurrently and repeatedly (optimistic concurrency lock inside DB transaction).
 */
export async function processMaturedInvestments(
  db: Knex,
  userId?: number
): Promise<{ processedCount: number; totalCredited: number }> {
  const lockKey = userId ? `user:${userId}` : 'global';
  const existing = inFlightLocks.get(lockKey);
  if (existing) return existing;

  const task = runProcessMaturedInvestments(db, userId).finally(() => {
    inFlightLocks.delete(lockKey);
  });
  inFlightLocks.set(lockKey, task);
  return task;
}

async function runProcessMaturedInvestments(
  db: Knex,
  userId?: number
): Promise<{ processedCount: number; totalCredited: number }> {
  const now = new Date();
  const nowMs = now.getTime();

  let query = db('share_allocations')
    .leftJoin('share_offerings', 'share_allocations.offering_id', 'share_offerings.id')
    .where('share_allocations.plan_status', 'active')
    .select(
      'share_allocations.*',
      'share_offerings.title as offering_title',
      'share_offerings.roi_percent as offering_roi_percent',
      'share_offerings.duration_unit as offering_duration_unit',
      'share_offerings.duration_value as offering_duration_value',
      'share_offerings.duration_months as offering_duration_months',
      'share_offerings.duration_days as offering_duration_days',
      'share_offerings.duration_hours as offering_duration_hours'
    );

  if (typeof userId === 'number' && Number.isInteger(userId) && userId > 0) {
    query = query.where('share_allocations.user_id', userId);
  }

  const activeRows = (await query) as any[];
  if (activeRows.length === 0) {
    return { processedCount: 0, totalCredited: 0 };
  }

  let processedCount = 0;
  let totalCredited = 0;
  const notificationsToSend: PendingNotification[] = [];

  for (const row of activeRows) {
    const startedAt = parseDbTimestamp(row.allocated_at) || parseDbTimestamp(row.created_at) || now;
    let maturesAt = parseDbTimestamp(row.matures_at);
    let nextPayoutAt = parseDbTimestamp(row.next_payout_at);

    // Self-heal if an older/custom allocation row somehow lacks matures_at
    if (!maturesAt) {
      const schedule = computePlanSchedule(
        {
          roi_percent: row.roi_percent || row.offering_roi_percent,
          duration_unit: row.duration_unit || row.offering_duration_unit,
          duration_value: row.duration_value || row.offering_duration_value,
          duration_months: row.offering_duration_months,
          duration_days: row.offering_duration_days,
          duration_hours: row.offering_duration_hours,
        },
        Number(row.total_cost || 0),
        startedAt
      );
      maturesAt = schedule.maturesAt;
      nextPayoutAt = schedule.nextPayoutAt;
      await db('share_allocations')
        .where({ id: row.id, plan_status: 'active' })
        .update({
          roi_percent: schedule.roiPercent,
          duration_unit: schedule.durationUnit,
          duration_value: schedule.durationValue,
          expected_profit: schedule.expectedProfit,
          payout_cycles_total: schedule.payoutCyclesTotal,
          next_payout_at: schedule.nextPayoutAt,
          matures_at: schedule.maturesAt,
        });
    }

    const dueTime = nextPayoutAt ? Math.min(nextPayoutAt.getTime(), maturesAt.getTime()) : maturesAt.getTime();
    if (nowMs < dueTime) {
      continue;
    }

    const offeringTitle = row.offering_title || 'Investment Plan';

    try {
      let settledDelta = 0;
      let pendingNotif: PendingNotification | null = null;

      await db.transaction(async (trx) => {
        const fresh = await trx('share_allocations').where({ id: row.id }).first();
        if (!fresh || fresh.plan_status !== 'active') return;

        const freshStartedAt = parseDbTimestamp(fresh.allocated_at) || parseDbTimestamp(fresh.created_at) || now;
        const freshMaturesAt = parseDbTimestamp(fresh.matures_at);
        if (!freshMaturesAt) return;

        const cyclesTotal = Math.max(1, Math.floor(Number(fresh.payout_cycles_total || 1)));
        const cyclesDone = Math.max(0, Math.floor(Number(fresh.payout_cycles_completed || 0)));
        const expectedProfit = Number(Number(fresh.expected_profit || 0).toFixed(2));
        const alreadyCredited = Number(Number(fresh.profit_credited || 0).toFixed(2));
        const principal = Number(Number(fresh.total_cost || 0).toFixed(2));

        const isFinalMaturity = nowMs >= freshMaturesAt.getTime();
        let targetCycles = cyclesDone;

        if (isFinalMaturity) {
          targetCycles = cyclesTotal;
        } else if (cyclesTotal > 1) {
          const elapsedDays = Math.floor((nowMs - freshStartedAt.getTime()) / 86400_000);
          targetCycles = Math.min(cyclesTotal - 1, Math.max(cyclesDone, elapsedDays));
        }

        if (!isFinalMaturity && targetCycles <= cyclesDone) {
          return;
        }

        const targetProfitCredited = isFinalMaturity
          ? expectedProfit
          : Number(((expectedProfit * targetCycles) / cyclesTotal).toFixed(2));

        const profitDelta = Math.max(0, Number((targetProfitCredited - alreadyCredited).toFixed(2)));
        const principalToReturn = isFinalMaturity && !fresh.principal_returned ? principal : 0;

        let nextScheduleDate: Date | null = null;
        if (!isFinalMaturity) {
          nextScheduleDate =
            targetCycles + 1 >= cyclesTotal
              ? freshMaturesAt
              : new Date(freshStartedAt.getTime() + (targetCycles + 1) * 86400_000);
        }

        // Optimistic lock ensures zero double-payouts even under concurrent requests
        const updatedCount = await trx('share_allocations')
          .where({
            id: fresh.id,
            plan_status: 'active',
            payout_cycles_completed: cyclesDone,
          })
          .update({
            plan_status: isFinalMaturity ? 'completed' : 'active',
            payout_cycles_completed: targetCycles,
            profit_credited: targetProfitCredited,
            next_payout_at: nextScheduleDate,
            matured_at: isFinalMaturity ? now : null,
            principal_returned: isFinalMaturity ? true : Boolean(fresh.principal_returned),
          });

        if (!updatedCount) {
          return;
        }

        const totalCashCredit = Number((profitDelta + principalToReturn).toFixed(2));
        if (totalCashCredit > 0) {
          const profile = await trx('investor_profiles')
            .where({ user_id: fresh.user_id })
            .select('cash_balance')
            .first();
          if (profile) {
            const nextCash = Number((Number(profile.cash_balance || 0) + totalCashCredit).toFixed(2));
            await trx('investor_profiles')
              .where({ user_id: fresh.user_id })
              .update({ cash_balance: nextCash, updated_at: now });
          }
        }

        // When matured, remove this allocation's principal from active portfolio holdings so Balance & Active Investments stay clean
        if (isFinalMaturity) {
          const portfolio = await trx('investor_portfolios')
            .where({ user_id: fresh.user_id, offering_id: fresh.offering_id })
            .first();
          if (portfolio) {
            const nextShares = Math.max(
              0,
              Math.floor(Number(portfolio.total_shares || 0)) - Math.floor(Number(fresh.allocated_quantity || 0))
            );
            const nextInvested = Math.max(
              0,
              Number((Number(portfolio.total_invested_amount || 0) - principal).toFixed(2))
            );
            const nextAvgPrice = nextShares > 0 ? Number((nextInvested / nextShares).toFixed(2)) : 0;

            await trx('investor_portfolios')
              .where({ id: portfolio.id })
              .update({
                total_shares: nextShares,
                total_invested_amount: nextInvested,
                average_acquisition_price: nextAvgPrice,
                current_unit_valuation: nextShares > 0 ? portfolio.current_unit_valuation : null,
                updated_at: now,
              });
          }
        }

        const currency = fresh.currency || 'USD';

        if (profitDelta > 0) {
          const cycleNote =
            cyclesTotal > 1 ? ` (Day ${targetCycles} of ${cyclesTotal})` : '';
          await trx('portfolio_transactions').insert({
            transaction_reference: generateReference('RINV-ROI'),
            user_id: fresh.user_id,
            offering_id: fresh.offering_id,
            investment_request_id: fresh.investment_request_id,
            transaction_type: 'investment_profit',
            quantity: 0,
            unit_price: 0,
            amount: profitDelta,
            currency,
            accounting_reference: fresh.allocation_reference,
            description: `Investment ROI profit (${Number(fresh.roi_percent || 0)}%) credited for ${offeringTitle}${cycleNote}`,
            occurred_at: now,
          });
        }

        if (principalToReturn > 0) {
          await trx('portfolio_transactions').insert({
            transaction_reference: generateReference('RINV-MAT'),
            user_id: fresh.user_id,
            offering_id: fresh.offering_id,
            investment_request_id: fresh.investment_request_id,
            transaction_type: 'principal_return',
            quantity: 0,
            unit_price: 0,
            amount: principalToReturn,
            currency,
            accounting_reference: fresh.allocation_reference,
            description: `Matured investment principal returned to Balance for ${offeringTitle}`,
            occurred_at: now,
          });
        }

        settledDelta = totalCashCredit;
        if (isFinalMaturity) {
          pendingNotif = {
            userId: fresh.user_id,
            category: 'investment_matured',
            title: `Investment Plan Matured (${fresh.allocation_reference})`,
            message: `Your ${offeringTitle} plan has completed. Principal (${currency} ${principalToReturn.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}) and ROI profit (${currency} ${expectedProfit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}) have been credited to your Balance.`,
            relatedEntityType: 'share_allocation',
            relatedEntityId: fresh.id,
          };
        } else if (profitDelta > 0) {
          pendingNotif = {
            userId: fresh.user_id,
            category: 'investment_profit',
            title: `Daily ROI Profit Credited (${fresh.allocation_reference})`,
            message: `${currency} ${profitDelta.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} daily ROI profit from ${offeringTitle} (Day ${targetCycles} of ${cyclesTotal}) has been credited to your Balance.`,
            relatedEntityType: 'share_allocation',
            relatedEntityId: fresh.id,
          };
        }
      });

      if (settledDelta > 0 || pendingNotif) {
        processedCount += 1;
        totalCredited = Number((totalCredited + settledDelta).toFixed(2));
        if (pendingNotif) notificationsToSend.push(pendingNotif);
      }
    } catch (err) {
      console.error(`[RICHMOND-INV] Failed to settle allocation #${row.id}:`, err);
    }
  }

  for (const notif of notificationsToSend) {
    try {
      await createNotification(notif);
    } catch {
      // Non-fatal notification failure should never roll back settled payouts
    }
  }

  return { processedCount, totalCredited };
}
