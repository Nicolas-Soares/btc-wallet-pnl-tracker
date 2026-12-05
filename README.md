# Bitcoin PnL Tracker

A lightweight, self-hosted web app to track Bitcoin Profit & Loss (PnL) across multiple Bitcoin mainnet wallet addresses in USD.

## Features

- **Zero API keys required:** Fetches full on-chain transaction history and historical/live BTC/USD prices at runtime from [Mempool.space](https://mempool.space/).
- **SQLite wallet persistence:** Persists only your wallet addresses and optional labels in a local SQLite database (`data/wallets.db`). All transactions, prices, and PnL calculations run dynamically at runtime.
- **Individual & Portfolio PnL (USD):**
  - Uses **Average Cost Basis** to calculate **Realized PnL**, **Unrealized PnL**, and **Total PnL**.
  - Automatically nets out change outputs returning to the same address.
  - Automatically detects and excludes internal transfers between your own tracked wallets from both individual wallet PnL and Total Portfolio PnL, carrying over cost basis chronologically from sender to receiver.
- **Simple, fast UI:** View portfolio summary, per-wallet PnL cards, add/remove wallets anytime, filter transactions by wallet, and refresh on demand.

## Requirements

- **Node.js v24+** (uses built-in TypeScript stripping, `node:sqlite`, `fetch`, and `node:test`).

## Quick Start

```bash
npm install
npm start
```

Open `http://localhost:3000` in your browser.

On Windows, you can also double-click `setup-env.bat` to create `.env` from `.env.example`, and then run `start.bat` to install dependencies (if needed) and start the app.

## Optional Configuration

Copy `.env.example` to `.env` if you want to customize the port, database path, or Mempool API base URL:

```env
PORT=3000
DB_PATH=./data/wallets.db
MEMPOOL_API_BASE_URL=https://mempool.space/api
```

## Scripts

- `npm start` — Start the server.
- `npm run dev` — Start the server with auto-reload (`node --watch`).
- `npm run typecheck` — Run TypeScript strict type checking (`tsc --noEmit`).
- `npm test` — Run unit and API integration tests (`node --test`).
