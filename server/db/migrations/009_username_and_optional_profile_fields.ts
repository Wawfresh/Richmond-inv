import type { Knex } from 'knex';
import type { AppMigration } from './001_initial_schema.ts';
import { isMysqlClient } from '../connection.ts';

export const migration009UsernameAndOptionalProfileFields: AppMigration = {
  name: '009_username_and_optional_profile_fields',
  async up(knex: Knex) {
    const hasUsername = await knex.schema.hasColumn('users', 'username');
    if (!hasUsername) {
      await knex.schema.alterTable('users', (t) => {
        t.string('username', 64).nullable();
      });
    }

    // Create unique index on username (both MySQL and SQLite allow multiple NULL values)
    try {
      if (isMysqlClient()) {
        await knex.raw('CREATE UNIQUE INDEX users_username_unique ON users (username)');
      } else {
        await knex.raw('CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique ON users (username)');
      }
    } catch {
      // Index may already exist on re-run
    }

    // On MySQL/MariaDB, relax optional investor_profiles columns to NULLable in place
    // (preserving all existing user rows without touching data).
    if (isMysqlClient()) {
      await knex.raw('ALTER TABLE investor_profiles MODIFY COLUMN telephone VARCHAR(40) NULL');
      await knex.raw('ALTER TABLE investor_profiles MODIFY COLUMN date_of_birth DATE NULL');
      await knex.raw('ALTER TABLE investor_profiles MODIFY COLUMN country_of_residence VARCHAR(100) NULL');
      await knex.raw('ALTER TABLE investor_profiles MODIFY COLUMN residential_address VARCHAR(255) NULL');
      await knex.raw('ALTER TABLE investor_profiles MODIFY COLUMN city VARCHAR(100) NULL');
      await knex.raw('ALTER TABLE investor_profiles MODIFY COLUMN state_region VARCHAR(100) NULL');
      await knex.raw('ALTER TABLE investor_profiles MODIFY COLUMN postal_code VARCHAR(40) NULL');
    }
  },
  async down(knex: Knex) {
    const hasUsername = await knex.schema.hasColumn('users', 'username');
    if (hasUsername) {
      await knex.schema.alterTable('users', (t) => {
        t.dropColumn('username');
      });
    }
  },
};
