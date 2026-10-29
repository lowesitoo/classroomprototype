/*
 * Schema migrations for the local SQLite database.
 *
 * Rules (see docs/data-model-v2.md):
 *  - Version 1 is the schema shipped in 0.1.0 (db/schema.sql). There are no
 *    migrations yet; MIGRATIONS is where v2 will be added in a later phase.
 *  - The caller backs up the file before any pending migration runs (beforeMigrate).
 *  - Each migration and its version bump run in ONE transaction: a failure rolls
 *    back completely and the database stays at its previous, usable version.
 *  - A database newer than this app is never opened or modified.
 *  - Migrations never UPDATE or DELETE ledger rows (the triggers forbid it anyway);
 *    historical rewards are preserved and corrections are new rows.
 */
'use strict';

/** @type {{version:number, name:string, up:(db:any)=>void}[]} */
const MIGRATIONS = [];

class NewerSchemaError extends Error {
  constructor(found, supported) {
    super(`This data file was created by a newer version of Classroom Quest (format ${found}; this app supports up to ${supported}). Please update the app.`);
    this.code = 'NEWER_SCHEMA';
  }
}
class MigrationError extends Error {
  constructor(m, cause) {
    super(`Updating the data file to format ${m.version} (${m.name}) failed: ${cause.message}`);
    this.code = 'MIGRATION_FAILED';
    this.cause = cause;
  }
}

function latestVersion(migrations) {
  return migrations.reduce((v, m) => Math.max(v, m.version), 1);
}

function currentVersion(db) {
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
  return row ? Number(row.value) : 1;
}

/**
 * Apply pending migrations in order. Returns { from, to, applied }.
 * beforeMigrate(fromVersion) is called once, before the first pending migration.
 */
function migrate(db, opts) {
  const migrations = (opts && opts.migrations) || MIGRATIONS;
  const latest = latestVersion(migrations);
  const from = currentVersion(db);
  if (from > latest) throw new NewerSchemaError(from, latest);
  const pending = migrations.filter((m) => m.version > from).sort((a, b) => a.version - b.version);
  if (!pending.length) return { from, to: from, applied: [] };
  if (opts && opts.beforeMigrate) opts.beforeMigrate(from);
  const applied = [];
  for (const m of pending) {
    db.exec('BEGIN IMMEDIATE');
    try {
      m.up(db);
      db.prepare("UPDATE meta SET value = ? WHERE key = 'schema_version'").run(String(m.version));
      db.exec('COMMIT');
      applied.push(m.version);
    } catch (e) {
      db.exec('ROLLBACK');
      throw new MigrationError(m, e);
    }
  }
  return { from, to: applied[applied.length - 1], applied };
}

module.exports = { MIGRATIONS, migrate, latestVersion, currentVersion, NewerSchemaError, MigrationError };
