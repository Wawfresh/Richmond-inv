import crypto from 'node:crypto';
import type { Knex } from 'knex';
import type { AppMigration } from './001_initial_schema.ts';

async function generateCodeCandidate(knex: Knex): Promise<string> {
  for (let i = 0; i < 12; i++) {
    const code = `RINV${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const exists = await knex('investor_profiles').where({ referral_code: code }).first();
    if (!exists) return code;
  }
  return `RINV${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

export const migration013ReferralProgram: AppMigration = {
  name: '013_referral_program',
  async up(knex: Knex) {
    const hasProfiles = await knex.schema.hasTable('investor_profiles');
    if (hasProfiles) {
      const [hasReferralCode, hasReferredBy] = await Promise.all([
        knex.schema.hasColumn('investor_profiles', 'referral_code'),
        knex.schema.hasColumn('investor_profiles', 'referred_by_user_id'),
      ]);

      if (!hasReferralCode || !hasReferredBy) {
        await knex.schema.alterTable('investor_profiles', (t) => {
          if (!hasReferralCode) t.string('referral_code', 32).nullable();
          if (!hasReferredBy) {
            t.integer('referred_by_user_id')
              .unsigned()
              .nullable()
              .references('id')
              .inTable('users')
              .onDelete('SET NULL');
          }
        });
      }

      const missingCodeProfiles = await knex('investor_profiles')
        .whereNull('referral_code')
        .orWhere('referral_code', '')
        .select('id');

      for (const row of missingCodeProfiles) {
        const code = await generateCodeCandidate(knex);
        await knex('investor_profiles').where({ id: row.id }).update({ referral_code: code });
      }

      if (!hasReferralCode) {
        await knex.schema.alterTable('investor_profiles', (t) => {
          t.unique(['referral_code']);
        });
      }
      if (!hasReferredBy) {
        await knex.schema.alterTable('investor_profiles', (t) => {
          t.index(['referred_by_user_id']);
        });
      }
    }

    const hasCommissions = await knex.schema.hasTable('referral_commissions');
    if (!hasCommissions) {
      await knex.schema.createTable('referral_commissions', (t) => {
        t.increments('id').primary();
        t.string('commission_reference', 48).notNullable().unique();
        t.integer('beneficiary_user_id')
          .unsigned()
          .notNullable()
          .references('id')
          .inTable('users')
          .onDelete('CASCADE');
        t.integer('source_user_id')
          .unsigned()
          .notNullable()
          .references('id')
          .inTable('users')
          .onDelete('CASCADE');
        t.integer('investment_request_id')
          .unsigned()
          .notNullable()
          .references('id')
          .inTable('investment_requests')
          .onDelete('CASCADE');
        t.integer('offering_id')
          .unsigned()
          .nullable()
          .references('id')
          .inTable('share_offerings')
          .onDelete('SET NULL');
        t.integer('tier').notNullable();
        t.decimal('rate_percent', 8, 4).notNullable();
        t.decimal('investment_amount', 18, 2).notNullable();
        t.decimal('commission_amount', 18, 2).notNullable();
        t.string('currency', 12).notNullable().defaultTo('USD');
        t.string('status', 32).notNullable().defaultTo('credited');
        t.timestamp('created_at').defaultTo(knex.fn.now()).notNullable();
        t.unique(['investment_request_id', 'tier']);
        t.index(['beneficiary_user_id', 'created_at']);
        t.index(['source_user_id']);
      });
    }

    const hasSettings = await knex.schema.hasTable('system_settings');
    if (hasSettings) {
      const referralSeeds = [
        {
          setting_key: 'referral_program_enabled',
          setting_value: 'true',
          value_type: 'boolean',
          group_name: 'referral',
          description: 'Enable 3-tier referral links and automatic commission payouts',
          is_public: true,
        },
        {
          setting_key: 'referral_tier_1_percent',
          setting_value: '5',
          value_type: 'number',
          group_name: 'referral',
          description: 'Tier 1 direct referral commission percentage (%)',
          is_public: true,
        },
        {
          setting_key: 'referral_tier_2_percent',
          setting_value: '3',
          value_type: 'number',
          group_name: 'referral',
          description: 'Tier 2 second-level referral commission percentage (%)',
          is_public: true,
        },
        {
          setting_key: 'referral_tier_3_percent',
          setting_value: '1',
          value_type: 'number',
          group_name: 'referral',
          description: 'Tier 3 third-level referral commission percentage (%)',
          is_public: true,
        },
      ];

      for (const s of referralSeeds) {
        const existing = await knex('system_settings').where({ setting_key: s.setting_key }).first();
        if (!existing) {
          await knex('system_settings').insert(s);
        }
      }
    }
  },
  async down(knex: Knex) {
    if (await knex.schema.hasTable('referral_commissions')) {
      await knex.schema.dropTable('referral_commissions');
    }
  },
};
