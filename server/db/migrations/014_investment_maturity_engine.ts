import type { Knex } from 'knex';
import { computePlanSchedule, parseDbTimestamp } from '../../lib/investmentReturns.ts';

export const migration014InvestmentMaturityEngine = {
  name: '014_investment_maturity_engine',

  async up(knex: Knex): Promise<void> {
    const hasAllocations = await knex.schema.hasTable('share_allocations');
    if (!hasAllocations) return;

    const addColumnIfMissing = async (
      colName: string,
      alterFn: (t: Knex.AlterTableBuilder) => void
    ) => {
      const exists = await knex.schema.hasColumn('share_allocations', colName);
      if (!exists) {
        await knex.schema.alterTable('share_allocations', alterFn);
      }
    };

    await addColumnIfMissing('plan_status', (t) => {
      t.string('plan_status', 32).notNullable().defaultTo('active');
    });
    await addColumnIfMissing('roi_percent', (t) => {
      t.decimal('roi_percent', 8, 2).notNullable().defaultTo(0);
    });
    await addColumnIfMissing('duration_unit', (t) => {
      t.string('duration_unit', 16).notNullable().defaultTo('month');
    });
    await addColumnIfMissing('duration_value', (t) => {
      t.integer('duration_value').notNullable().defaultTo(1);
    });
    await addColumnIfMissing('expected_profit', (t) => {
      t.decimal('expected_profit', 18, 2).notNullable().defaultTo(0);
    });
    await addColumnIfMissing('profit_credited', (t) => {
      t.decimal('profit_credited', 18, 2).notNullable().defaultTo(0);
    });
    await addColumnIfMissing('payout_cycles_total', (t) => {
      t.integer('payout_cycles_total').notNullable().defaultTo(1);
    });
    await addColumnIfMissing('payout_cycles_completed', (t) => {
      t.integer('payout_cycles_completed').notNullable().defaultTo(0);
    });
    await addColumnIfMissing('next_payout_at', (t) => {
      t.timestamp('next_payout_at').nullable();
    });
    await addColumnIfMissing('matures_at', (t) => {
      t.timestamp('matures_at').nullable();
    });
    await addColumnIfMissing('matured_at', (t) => {
      t.timestamp('matured_at').nullable();
    });
    await addColumnIfMissing('principal_returned', (t) => {
      t.boolean('principal_returned').notNullable().defaultTo(false);
    });

    // Add helpful indexes safely (ignore if already present)
    try {
      await knex.schema.alterTable('share_allocations', (t) => {
        t.index(['user_id', 'plan_status'], 'idx_alloc_user_plan_status');
      });
    } catch {
      // Index may already exist on re-run
    }

    try {
      await knex.schema.alterTable('share_allocations', (t) => {
        t.index(['plan_status', 'matures_at'], 'idx_alloc_status_matures');
      });
    } catch {
      // Index may already exist on re-run
    }

    // Backfill schedule details for existing share_allocations rows that do not yet have matures_at
    const existingRows = await knex('share_allocations')
      .leftJoin('share_offerings', 'share_allocations.offering_id', 'share_offerings.id')
      .whereNull('share_allocations.matures_at')
      .select(
        'share_allocations.id',
        'share_allocations.user_id',
        'share_allocations.offering_id',
        'share_allocations.total_cost',
        'share_allocations.allocated_at',
        'share_allocations.created_at',
        'share_offerings.roi_percent as offering_roi_percent',
        'share_offerings.duration_unit as offering_duration_unit',
        'share_offerings.duration_value as offering_duration_value',
        'share_offerings.duration_months as offering_duration_months',
        'share_offerings.duration_days as offering_duration_days',
        'share_offerings.duration_hours as offering_duration_hours'
      );

    for (const row of existingRows as any[]) {
      // If investor's portfolio for this offering was previously cleared to 0, mark old allocation as cancelled
      const portfolio = await knex('investor_portfolios')
        .where({ user_id: row.user_id, offering_id: row.offering_id })
        .first();
      const hasActiveHolding =
        portfolio && (Number(portfolio.total_shares || 0) > 0 || Number(portfolio.total_invested_amount || 0) > 0);

      const startedAt = parseDbTimestamp(row.allocated_at) || parseDbTimestamp(row.created_at) || new Date();
      const schedule = computePlanSchedule(
        {
          roi_percent: row.offering_roi_percent,
          duration_unit: row.offering_duration_unit,
          duration_value: row.offering_duration_value,
          duration_months: row.offering_duration_months,
          duration_days: row.offering_duration_days,
          duration_hours: row.offering_duration_hours,
        },
        Number(row.total_cost || 0),
        startedAt
      );

      await knex('share_allocations')
        .where({ id: row.id })
        .update({
          plan_status: hasActiveHolding ? 'active' : 'cancelled',
          roi_percent: schedule.roiPercent,
          duration_unit: schedule.durationUnit,
          duration_value: schedule.durationValue,
          expected_profit: schedule.expectedProfit,
          profit_credited: 0,
          payout_cycles_total: schedule.payoutCyclesTotal,
          payout_cycles_completed: 0,
          next_payout_at: hasActiveHolding ? schedule.nextPayoutAt : null,
          matures_at: schedule.maturesAt,
          principal_returned: false,
        });
    }
  },

  async down(_knex: Knex): Promise<void> {
    // Non-destructive rollback placeholder
  },
};
