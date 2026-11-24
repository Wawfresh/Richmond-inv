import type { Knex } from 'knex';
import type { AppMigration } from './001_initial_schema.ts';

/**
 * Makes KYC verification optional (non-compulsory) by default for investment plans
 * and compliance settings while preserving all existing plan names, ROI, durations,
 * min/max limits, and optional KYC submission & admin review workflows.
 */
export const migration011OptionalKycDefault: AppMigration = {
  name: '011_optional_kyc_default',
  async up(knex: Knex) {
    const hasOfferings = await knex.schema.hasTable('share_offerings');
    if (hasOfferings) {
      await knex('share_offerings').update({
        requires_kyc: false,
        updated_at: knex.fn.now(),
      });
    }

    const hasSettings = await knex.schema.hasTable('system_settings');
    if (hasSettings) {
      await knex('system_settings')
        .where({ setting_key: 'require_kyc_for_investment' })
        .update({
          setting_value: 'false',
          updated_at: knex.fn.now(),
        });
    }
  },
  async down(knex: Knex) {
    const hasOfferings = await knex.schema.hasTable('share_offerings');
    if (hasOfferings) {
      await knex('share_offerings').update({
        requires_kyc: true,
        updated_at: knex.fn.now(),
      });
    }
    const hasSettings = await knex.schema.hasTable('system_settings');
    if (hasSettings) {
      await knex('system_settings')
        .where({ setting_key: 'require_kyc_for_investment' })
        .update({
          setting_value: 'true',
          updated_at: knex.fn.now(),
        });
    }
  },
};
