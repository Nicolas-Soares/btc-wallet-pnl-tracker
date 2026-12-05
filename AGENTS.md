# AGENTS.md — AI Agent Instructions

> **MANDATORY:** Every AI agent interacting with this repository MUST read both `AGENTS.md` and `CHANGELOG.md` before making any edits, running commands, or proposing changes.

## Project Overview

**Bitcoin PnL Tracker** is a lightweight, self-hosted web application that tracks `N` individual Bitcoin mainnet wallet addresses, fetches their transaction history and historical/current BTC/USD prices at runtime from **Mempool.space**, and calculates individual wallet PnL and aggregated portfolio PnL in USD.

## Non-Negotiable Rules

1. **Read First:** Always read `AGENTS.md` and `CHANGELOG.md` before interacting with the project.
2. **Update Changelog:** Always record notable changes in `CHANGELOG.md` following Keep a Changelog format.
3. **No Git Commits or Pushes:** Never run `git commit` or `git push` unless the user explicitly instructs you to do so.
4. **English Only:** All source code, filenames, comments, UI copy, tests, and documentation must be written strictly in **English**.
5. **Keep It Lightweight:** Avoid unnecessary dependencies, build steps, or frontend frameworks. Prefer Node.js built-in modules (`node:sqlite`, `node:test`, `fetch`) and clean vanilla HTML/CSS/JS.
6. **Runtime-Only Market & Blockchain Data:** SQLite (`data/wallets.db`) MUST persist **only** wallet addresses and optional labels. Never persist transactions, prices, or PnL snapshots to SQLite — always fetch and compute them at runtime.

## Architecture & Tech Stack

- **Runtime:** Node.js v24+ with native TypeScript execution (`node --env-file-if-exists=.env src/server.ts`). Keep all TypeScript syntax erasable (`erasableSyntaxOnly: true` in `tsconfig.json`; use `import type`, avoid `enum` and constructor parameter properties).
- **Backend:** Express 5 (`src/app.ts`, `src/server.ts`) + built-in `node:sqlite` (`src/db/wallets.ts`).
- **Blockchain & Price Data:** 100% **Mempool.space** public REST API (`src/services/mempool.ts`) — zero API keys required. Mempool.space is fetched **only** on initial page load and when the user clicks **Refresh** (`GET /api/portfolio`); adding or removing wallets (`POST /api/wallets`, `DELETE /api/wallets/:id`) performs offline validation/persistence only with zero Mempool network calls:
  - Address stats (for xpub gap-limit discovery): `GET /api/address/{address}`
  - Transaction history (paginated): `GET /api/address/{address}/txs` and `GET /api/address/{address}/txs/chain/{last_seen_txid}`
  - Live spot price: `GET /api/v1/prices`
  - Historical USD price table (back to 2010): `GET /api/v1/historical-price?currency=USD`
- **PnL Engine (`src/services/pnl.ts`):**
  - Uses **Average Cost Basis** with **Realized PnL**, **Unrealized PnL**, and **Total PnL (`Realized + Unrealized`)** in USD.
  - Individual wallet PnL evaluates each wallet's own net satoshi inflows (`BUY`) and outflows (`SELL`) across all addresses belonging to that wallet (automatically netting out change outputs returning to either the same address or a derived `1/i` change address of an `xpub`/`ypub`/`zpub`).
  - Aggregated portfolio PnL deduplicates transactions by `txid` across all tracked wallets and ignores pure internal transfers between tracked wallets (only reducing BTC holdings by the on-chain mining fee while preserving USD cost basis).
- **Supported Wallet Inputs:** **Single-sig extended public keys** (`xpub`, `ypub`, `zpub` — derived locally via `@scure/bip32` with BIP44 gap limit 20 across receive `0/i` and change `1/i` chains, auto-detecting Native SegWit / Nested SegWit / Legacy for `xpub`), **Electrum 2FA / Multisig P2WSH extended public keys** (`Zpub` 2-of-3 `sortedmulti` stored canonically as `Zpub2of3:<k1>,<k2>,<k3>`), AND **individual Bitcoin mainnet addresses** — Legacy (`1...`), P2SH (`3...`), Native SegWit Bech32 (`bc1q...`), and Taproot Bech32m (`bc1p...`). Private keys (`xprv`/`yprv`/`zprv`/`Zprv`) are strictly rejected.
- **Frontend (`public/`):** Static vanilla HTML5, CSS3, and ES Modules (`public/index.html`, `public/styles.css`, `public/app.js`).

## Directory Structure

```text
.
├── AGENTS.md           # Mandatory AI agent instructions (read first)
├── CHANGELOG.md        # Project changelog (read first, keep updated)
├── README.md           # Setup & usage documentation
├── package.json        # Scripts & minimal dependencies
├── tsconfig.json       # Strict TypeScript config (type-checking only)
├── .env.example        # Optional environment variable overrides
├── data/               # Local SQLite database directory (gitignored)
├── public/             # Lightweight vanilla frontend (HTML/CSS/JS)
├── src/
│   ├── app.ts          # Express application factory & REST routes
│   ├── server.ts       # HTTP server entrypoint
│   ├── types.ts        # Shared TypeScript interfaces
│   ├── db/
│   │   └── wallets.ts  # node:sqlite wallet repository
│   ├── services/
│   │   ├── mempool.ts  # Mempool.space transactions & prices client
│   │   └── pnl.ts      # Average Cost Basis PnL calculation engine
│   └── utils/
│       └── address.ts  # Bitcoin mainnet address format validation
└── tests/
    ├── pnl.test.ts     # Unit tests for PnL, prices, and address validation
    └── api.test.ts     # Integration tests for REST API & SQLite persistence
```

## Commands

- Install dependencies: `npm install`
- Start app: `npm start`
- Start in watch mode: `npm run dev`
- Type-check: `npm run typecheck`
- Run tests: `npm test`
