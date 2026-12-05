import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { WalletRecord } from '../types.ts';

interface WalletRow {
  id: number;
  address: string;
  label: string | null;
  created_at: string;
}

export class WalletRepository {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }

    this.db = new DatabaseSync(dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS wallets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        address TEXT NOT NULL UNIQUE,
        label TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
  }

  listWallets(): WalletRecord[] {
    const stmt = this.db.prepare(
      'SELECT id, address, label, created_at FROM wallets ORDER BY id ASC'
    );
    const rows = stmt.all() as unknown as WalletRow[];
    return rows.map((row) => ({
      id: row.id,
      address: row.address,
      label: row.label,
      createdAt: row.created_at,
    }));
  }

  getWalletById(id: number): WalletRecord | null {
    const stmt = this.db.prepare(
      'SELECT id, address, label, created_at FROM wallets WHERE id = ?'
    );
    const row = stmt.get(id) as unknown as WalletRow | undefined;
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      address: row.address,
      label: row.label,
      createdAt: row.created_at,
    };
  }

  getWalletByAddress(address: string): WalletRecord | null {
    const stmt = this.db.prepare(
      'SELECT id, address, label, created_at FROM wallets WHERE address = ?'
    );
    const row = stmt.get(address) as unknown as WalletRow | undefined;
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      address: row.address,
      label: row.label,
      createdAt: row.created_at,
    };
  }

  addWallet(address: string, label?: string | null): WalletRecord {
    const cleanLabel = label && label.trim().length > 0 ? label.trim().slice(0, 80) : null;
    const stmt = this.db.prepare(
      'INSERT INTO wallets (address, label) VALUES (?, ?) RETURNING id, address, label, created_at'
    );
    const row = stmt.get(address, cleanLabel) as unknown as WalletRow;
    return {
      id: row.id,
      address: row.address,
      label: row.label,
      createdAt: row.created_at,
    };
  }

  updateWalletLabel(id: number, label: string | null): WalletRecord | null {
    const cleanLabel = label && label.trim().length > 0 ? label.trim().slice(0, 80) : null;
    const stmt = this.db.prepare(
      'UPDATE wallets SET label = ? WHERE id = ? RETURNING id, address, label, created_at'
    );
    const row = stmt.get(cleanLabel, id) as unknown as WalletRow | undefined;
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      address: row.address,
      label: row.label,
      createdAt: row.created_at,
    };
  }

  removeWallet(id: number): boolean {
    const stmt = this.db.prepare('DELETE FROM wallets WHERE id = ?');
    const result = stmt.run(id);
    return Number(result.changes) > 0;
  }

  close(): void {
    this.db.close();
  }
}
