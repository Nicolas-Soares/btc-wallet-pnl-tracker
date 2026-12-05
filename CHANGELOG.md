# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Added Windows batch scripts at the project root: `setup-env.bat` (creates `.env` from `.env.example`) and `start.bat` (installs dependencies if missing and runs `npm start`), documented in `README.md`.
- Added a custom Bitcoin coin SVG browser favicon (`public/favicon.svg`, linked in `public/index.html`).
- Added `PATCH /api/wallets/:id` (`src/app.ts`, `src/db/wallets.ts`) and inline clickable wallet label editing in the dashboard (`public/app.js`, `public/styles.css`), persisting label changes directly to SQLite without triggering Mempool/Esplora refreshes.
- Added 3-state clickable sorting (descending -> ascending -> unsorted) across `Date`, `Amount (₿)`, `₿ Price (USD)`, `Total (USD)`, and `Realized PnL` columns, plus a `Type` filter (`All Types`, `Buy`, `Sell`, `Internal (All)`, `Internal In`, `Internal Out`) in the Transaction History section (`public/index.html`, `public/app.js`, `public/styles.css`).
- Initial project scaffold with Node.js 24 native TypeScript, Express 5, and built-in `node:sqlite`.
- Project governance documentation (`AGENTS.md`, `CHANGELOG.md`, `README.md`).
- SQLite persistence layer (`src/db/wallets.ts`) storing only Bitcoin wallet addresses and optional labels.
- Mempool.space client (`src/services/mempool.ts`) fetching paginated on-chain transaction history, live BTC/USD spot price, and historical BTC/USD prices (since 2010) at runtime with zero API keys.
- Average Cost Basis PnL engine (`src/services/pnl.ts`) computing individual wallet PnL and aggregated portfolio PnL (realized + unrealized in USD) while excluding internal transfers between tracked wallets from portfolio PnL.
- REST API endpoints (`GET /api/health`, `GET /api/wallets`, `POST /api/wallets`, `DELETE /api/wallets/:id`, `GET /api/portfolio`).
- Lightweight vanilla HTML/CSS/JS dashboard (`public/`) with wallet management (add/remove with optional labels), manual Refresh, portfolio & per-wallet PnL summaries, and a filterable transaction history table.
- Automated unit and API integration test suite (`tests/pnl.test.ts`, `tests/api.test.ts`) using `node:test`.
- Optional `ESPLORA_API_BASE_URL` environment variable (`src/server.ts`, `.env.example`) and `MempoolClientOptions.pricesBaseUrl` (`src/services/mempool.ts`) to offload Esplora address/transaction queries to a separate provider (e.g., `https://blockstream.info/api`) while keeping `MEMPOOL_API_BASE_URL` for BTC/USD price endpoints.

### Changed
- Removed the public key / script-type badge (`xpub`/`ypub`/`zpub`/`Zpub` tag) from tracked wallet card titles (`public/app.js`, `public/styles.css`) for a cleaner header layout.
- Removed the top header bar from the frontend, keeping only the live BTC/USD spot price and Refresh button in the top-right corner for a cleaner, more compact layout.
- Simplified UI copy (renamed `Total Portfolio PnL` to `Portfolio` and removed explanatory helper texts) and updated the dark palette to Uniswap-style neutrals (`#131313` / `#1b1b1b` / `#222222`), `#2681ff` accent color, `#1c4cfc` Refresh button, and slightly thicker rounded borders (`2px`).
- Polished dashboard styling: `#fff305` Pending badge, emphasized section headings and wallet labels, highlighted `BTC` (`#f0b954`) and `USD` (`#48fa9e`) tokens across all static and dynamic views, subtle hover transitions on buttons and cards, slight translucency on main section blocks, removed input placeholders, and renamed `Bitcoin Address *` to `Bitcoin Address`.
- Refactored layout into a single-viewport (`100dvh`) desktop dashboard with a compact vertical right sidebar for adding wallets, internally scrollable Tracked Wallets and Transaction History panels, and clean `#75effa` wallet label text without a pill border/glow.
- Restored the original single-column centered element positioning (Portfolio -> Tracked Wallets with inline Add Wallet form -> Transaction History) while preserving all styling updates, including `#75effa` wallet labels.
- Switched frontend typography to `Inter` (Uniswap UI font), formatted the live spot price badge as `1 BTC = $...`, and updated wallet label color to `#db77fc`.
- Removed the outer box around the live spot price, highlighted `1 BTC` together in `#f0b954`, and updated wallet label color to `#f677fc`.
- Increased container max-width by ~15% (`1360px`), increased block translucency by 20%, removed background auras from `BTC`/`USD` tokens while preserving the aura on `1 BTC`, and updated Cost Basis subtitle to `What you paid for your current BTC`.
- Replaced all UI occurrences of `BTC` with `₿`, matched the `Add Wallet` button color to `Refresh` (`#1c4cfc`), lightened the page's ambient blue background glow, and increased container max-width by 10% (`1500px`).
- Preserved exact `PnL` casing across uppercase KPI labels and table headers via `.pnl-case { text-transform: none }`.
- Replaced the generic browser `window.confirm` popup on wallet removal with a compact, styled native `<dialog>` confirmation modal supporting light-dismiss (`closedby="any"` with pointer fallback) and `Esc` dismissal.
- Added full `xpub` / `ypub` / `zpub` extended public key support alongside individual mainnet addresses: local BIP32 derivation (`src/utils/xpub.ts` via `@scure/bip32`), automatic script-type detection for `xpub` (`bc1q` / `3...` / `1...`), BIP44 gap-limit scanning (receive `0/i` + change `1/i`), and automatic change-address netting in the PnL engine.
- Restricted Mempool.space network fetches strictly to initial page load and manual `Refresh` clicks: adding or removing wallets validates offline, persists to SQLite, and updates the UI list immediately without triggering automatic Mempool fetches.
- Added native support for **Electrum 2FA / P2WSH 2-of-3 Multisig (`Zpub`)** wallets: dynamically reveals `Cosigner 2` and `Cosigner 3` inputs when a `Zpub` is entered, strips internal line wraps/whitespace copied from Electrum, validates distinctness and SLIP-132 `0x02aa7ed3` checksums, and derives `sortedmulti` P2WSH (`bc1q...` 62-char) receive (`0/i`) and change (`1/i`) addresses locally.
- Masked all extended public keys and Bitcoin wallet addresses across the frontend (cards, filter selector, transaction history, removal dialog, and hover tooltips) to display only the first 6 and last 6 characters (`xxxxxx...xxxxxx`).
- Updated the loading banner (`public/app.js`) to dynamically display the active blockchain and price API providers reported by `GET /api/health` (`src/app.ts`, `src/services/mempool.ts`).

### Fixed
- Fixed per-wallet PnL calculation and transaction history display for internal transfers between tracked wallets (`src/services/pnl.ts`, `src/types.ts`, `public/app.js`, `public/styles.css`): internal transfers now run in a unified chronological pass that carries cost basis from sender to receiver without booking fake Buy/Sell events or realized PnL, single-address UTXO consolidations are treated as fee-only self-transfers, and internal rows render cleanly with `Internal In` / `Internal Out` badges and `--` realized PnL.
- Hardened `MempoolClient` (`src/services/mempool.ts`) against transient socket/network errors (`ECONNRESET`, `UND_ERR_CONNECT_TIMEOUT`, timeouts) by wrapping `fetch` and JSON parsing in retryable exponential backoff (`1s` base) with `AbortSignal.timeout`, respecting `Retry-After` headers, and surfacing underlying `cause` codes in error messages.
- Switched HD wallet discovery to strictly sequential single-request scanning (`maxInFlight = 1`, `250ms` inter-request pacing) directly against `/address/{addr}/txs`—eliminating redundant `/address/{addr}` stats calls—and added optional `MEMPOOL_GAP_LIMIT` environment configuration (`src/server.ts`, `.env.example`) to reduce Mempool.space public API rate/connection throttling.
