import type { Knex } from 'knex';
import type { AppMigration } from './001_initial_schema.ts';

export const migration010KycWalletVerification: AppMigration = {
  name: '010_kyc_wallet_verification',
  async up(knex: Knex) {
    const kycColumns: Array<{ name: string; add: (t: Knex.AlterTableBuilder) => void }> = [
      {
        name: 'wallet_provider',
        add: (t) => t.string('wallet_provider', 80).nullable(),
      },
      {
        name: 'wallet_address',
        add: (t) => t.string('wallet_address', 191).nullable(),
      },
      {
        name: 'wallet_network',
        add: (t) => t.string('wallet_network', 64).nullable(),
      },
      {
        name: 'wallet_verification_status',
        add: (t) => t.string('wallet_verification_status', 40).nullable(),
      },
      {
        name: 'wallet_signature_hash',
        add: (t) => t.string('wallet_signature_hash', 128).nullable(),
      },
      {
        name: 'wallet_verified_at',
        add: (t) => t.timestamp('wallet_verified_at').nullable(),
      },
    ];

    for (const col of kycColumns) {
      const exists = await knex.schema.hasColumn('kyc_submissions', col.name);
      if (!exists) {
        await knex.schema.alterTable('kyc_submissions', (t) => {
          col.add(t);
        });
      }
    }

    const hasChallengesTable = await knex.schema.hasTable('kyc_wallet_challenges');
    if (!hasChallengesTable) {
      await knex.schema.createTable('kyc_wallet_challenges', (t) => {
        t.increments('id').primary();
        t.integer('user_id').unsigned().notNullable().references('id').inTable('users').onDelete('CASCADE');
        t.string('wallet_provider', 80).notNullable();
        t.string('wallet_address', 191).nullable();
        t.string('wallet_network', 64).nullable();
        t.string('nonce', 128).notNullable().unique();
        t.text('message').notNullable();
        t.string('verification_status', 40).notNullable().defaultTo('pending');
        t.string('signature_hash', 128).nullable();
        t.timestamp('expires_at').notNullable();
        t.timestamp('verified_at').nullable();
        t.timestamp('created_at').defaultTo(knex.fn.now()).notNullable();
        t.index(['user_id', 'created_at']);
      });
    }
  },
  async down(knex: Knex) {
    await knex.schema.dropTableIfExists('kyc_wallet_challenges');
    const cols = [
      'wallet_provider',
      'wallet_address',
      'wallet_network',
      'wallet_verification_status',
      'wallet_signature_hash',
      'wallet_verified_at',
    ];
    for (const col of cols) {
      const exists = await knex.schema.hasColumn('kyc_submissions', col);
      if (exists) {
        await knex.schema.alterTable('kyc_submissions', (t) => {
          t.dropColumn(col);
        });
      }
    }
  },
};
