import { getDb } from './connection.ts';
import { migration001InitialSchema, type AppMigration } from './migrations/001_initial_schema.ts';
import { migration002InvestmentPlansRoiDuration } from './migrations/002_investment_plans_roi_duration.ts';
import { migration003InvestmentPlansMinMaxAmount } from './migrations/003_investment_plans_min_max_amount.ts';
import { migration004InvestmentPlansDurationUnit } from './migrations/004_investment_plans_duration_unit.ts';
import { migration005CryptoPaymentProcessing } from './migrations/005_crypto_payment_processing.ts';
import { migration006WithdrawalRequests } from './migrations/006_withdrawal_requests.ts';
import { migration007UpdateHeadquartersAddress } from './migrations/007_update_headquarters_address.ts';
import { migration008NewsletterCampaigns } from './migrations/008_newsletter_campaigns.ts';
import { migration009UsernameAndOptionalProfileFields } from './migrations/009_username_and_optional_profile_fields.ts';
import { migration010KycWalletVerification } from './migrations/010_kyc_wallet_verification.ts';
import { migration011OptionalKycDefault } from './migrations/011_optional_kyc_default.ts';
import { migration012WalletAndAccountFunding } from './migrations/012_wallet_and_account_funding.ts';
import { migration013ReferralProgram } from './migrations/013_referral_program.ts';
import { migration014InvestmentMaturityEngine } from './migrations/014_investment_maturity_engine.ts';

const MIGRATIONS: AppMigration[] = [
  migration001InitialSchema,
  migration002InvestmentPlansRoiDuration,
  migration003InvestmentPlansMinMaxAmount,
  migration004InvestmentPlansDurationUnit,
  migration005CryptoPaymentProcessing,
  migration006WithdrawalRequests,
  migration007UpdateHeadquartersAddress,
  migration008NewsletterCampaigns,
  migration009UsernameAndOptionalProfileFields,
  migration010KycWalletVerification,
  migration011OptionalKycDefault,
  migration012WalletAndAccountFunding,
  migration013ReferralProgram,
  migration014InvestmentMaturityEngine,
];

export async function runMigrations(): Promise<string[]> {
  const db = getDb();
  const hasMigrationsTable = await db.schema.hasTable('schema_migrations');
  if (!hasMigrationsTable) {
    await db.schema.createTable('schema_migrations', (t) => {
      t.increments('id').primary();
      t.string('name', 191).notNullable().unique();
      t.timestamp('applied_at').defaultTo(db.fn.now()).notNullable();
    });
  }

  const appliedRows = await db('schema_migrations').select('name');
  const applied = new Set(appliedRows.map((r: { name: string }) => r.name));
  const newlyApplied: string[] = [];

  for (const migration of MIGRATIONS) {
    if (!applied.has(migration.name)) {
      await migration.up(db);
      await db('schema_migrations').insert({ name: migration.name });
      newlyApplied.push(migration.name);
    }
  }

  return newlyApplied;
}
