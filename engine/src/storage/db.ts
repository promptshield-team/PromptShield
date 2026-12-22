import Database from 'better-sqlite3';

export type Db = Database.Database;

/** One SQLite file for settings, folders, masked history, receipts and encrypted vault entries. */
export function openDb(path: string): Db {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS folders (path TEXT PRIMARY KEY, tag TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, created INTEGER NOT NULL, disclosed TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, conversation TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL, masked TEXT NOT NULL, sent TEXT, meta TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS vault (
      conversation TEXT NOT NULL, placeholder TEXT NOT NULL, type TEXT NOT NULL, sealed BLOB NOT NULL,
      PRIMARY KEY (conversation, placeholder)
    );
    CREATE TABLE IF NOT EXISTS receipts (seq INTEGER PRIMARY KEY, body TEXT NOT NULL, prev TEXT NOT NULL, hash TEXT NOT NULL);
  `);
  return db;
}
