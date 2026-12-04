# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- Initial project scaffold with Node.js 24 native TypeScript, Express 5, and built-in `node:sqlite`.
- Project governance documentation (`AGENTS.md`, `CHANGELOG.md`, `README.md`).
- SQLite persistence layer (`src/db/wallets.ts`) storing only Bitcoin wallet addresses and optional labels.
- Mempool.space client (`src/services/mempool.ts`) fetching paginated on-chain transaction history, live BTC/USD spot price, and historical BTC/USD prices (since 2010) at runtime with zero API keys.
- Average Cost Basis PnL engine (`src/services/pnl.ts`) computing individual wallet PnL and aggregated portfolio PnL (realized + unrealized in USD) while excluding internal transfers between tracked wallets from portfolio PnL.
- REST API endpoints (`GET /api/health`, `GET /api/wallets`, `POST /api/wallets`, `DELETE /api/wallets/:id`, `GET /api/portfolio`).
- Lightweight vanilla HTML/CSS/JS dashboard (`public/`) with wallet management (add/remove with optional labels), manual Refresh, portfolio & per-wallet PnL summaries, and a filterable transaction history table.
- Automated unit and API integration test suite (`tests/pnl.test.ts`, `tests/api.test.ts`) using `node:test`.

### Changed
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
