import type { Knex } from 'knex';
import type { AppMigration } from './001_initial_schema.ts';

/**
 * Adds admin-funded dashboard cash balance and investor saved withdrawal wallet fields
 * to investor_profiles cleanly across both SQLite and MySQL2.
 */
export const migration012WalletAndAccountFunding: AppMigration = {
  name: '012_wallet_and_account_funding',
  async up(knex: Knex) {
    const hasProfiles = await knex.schema.hasTable('investor_profiles');
    if (!hasProfiles) return;

    const [hasCash, hasMethod, hasNetwork, hasAddress] = await Promise.all([
      knex.schema.hasColumn('investor_profiles', 'cash_balance'),
      knex.schema.hasColumn('investor_profiles', 'withdrawal_wallet_method'),
      knex.schema.hasColumn('investor_profiles', 'withdrawal_wallet_network'),
      knex.schema.hasColumn('investor_profiles', 'withdrawal_wallet_address'),
    ]);

    if (!hasCash || !hasMethod || !hasNetwork || !hasAddress) {
      await knex.schema.alterTable('investor_profiles', (t) => {
        if (!hasCash) t.decimal('cash_balance', 18, 2).notNullable().defaultTo(0);
        if (!hasMethod) t.string('withdrawal_wallet_method', 80).nullable();
        if (!hasNetwork) t.string('withdrawal_wallet_network', 80).nullable();
        if (!hasAddress) t.string('withdrawal_wallet_address', 255).nullable();
      });
    }
  },
  async down(knex: Knex) {
    const hasProfiles = await knex.schema.hasTable('investor_profiles');
    if (!hasProfiles) return;

    const [hasCash, hasMethod, hasNetwork, hasAddress] = await Promise.all([
      knex.schema.hasColumn('investor_profiles', 'cash_balance'),
      knex.schema.hasColumn('investor_profiles', 'withdrawal_wallet_method'),
      knex.schema.hasColumn('investor_profiles', 'withdrawal_wallet_network'),
      knex.schema.hasColumn('investor_profiles', 'withdrawal_wallet_address'),
    ]);

    if (hasCash || hasMethod || hasNetwork || hasAddress) {
      await knex.schema.alterTable('investor_profiles', (t) => {
        if (hasCash) t.dropColumn('cash_balance');
        if (hasMethod) t.dropColumn('withdrawal_wallet_method');
        if (hasNetwork) t.dropColumn('withdrawal_wallet_network');
        if (hasAddress) t.dropColumn('withdrawal_wallet_address');
      });
    }
  },
};
