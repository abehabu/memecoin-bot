# Solana Memecoin Trading Bot (Telegram)

A Telegram bot that gives each user a custodial Solana wallet and lets them
buy/sell tokens through the [Jupiter](https://station.jup.ag/docs/apis/swap-api)
swap aggregator — the standard router most Solana memecoins trade through.

## Features

- `/start` — generates a Solana wallet for the user (private key encrypted at rest)
- `/wallet` — shows the deposit address
- `/balance` — SOL balance
- `/token <mint>` — balance of a specific token
- `/buy <mint> <sol_amount>` — swap SOL → token
- `/sell <mint> <percent>` — swap a percentage of a held token → SOL
- `/withdraw <address> <amount>` — send SOL out of the bot wallet
- `/history` — last 10 trades
- `/export` → `/confirmexport I_UNDERSTAND_THE_RISK` — export the raw private key

## Setup

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Create a Telegram bot**
   Message [@BotFather](https://t.me/BotFather) on Telegram, run `/newbot`,
   and copy the token it gives you.

3. **Get a real Solana RPC endpoint**
   The public `api.mainnet-beta.solana.com` endpoint is heavily rate-limited
   and will fail under real usage. Get a free/paid endpoint from
   [Helius](https://helius.dev), [QuickNode](https://quicknode.com), or
   [Triton](https://triton.one).

4. **Generate a wallet encryption key**
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

5. **Configure environment**
   ```bash
   cp .env.example .env
   # fill in TELEGRAM_BOT_TOKEN, SOLANA_RPC_URL, WALLET_ENCRYPTION_KEY
   ```

6. **Run**
   ```bash
   npm start
   ```

## Architecture

```
src/
  config.js        - loads and validates environment config
  db.js             - SQLite storage for wallets + trade history
  walletManager.js  - generates Solana keypairs, encrypts/decrypts them (AES-256-GCM)
  jupiterTrade.js   - Jupiter quote/swap API integration, balance lookups
  bot.js            - Telegraf bot: command handlers wiring it all together
```

Each Telegram user gets one custodial Solana wallet. The private key is
encrypted with a master key (`WALLET_ENCRYPTION_KEY`) before being stored in
SQLite, and only decrypted in-memory at the moment a transaction needs signing.

## ⚠️ Security & risk, read this before running for real users

This bot is **custodial**: it holds users' private keys. That's a large
responsibility and a large attack surface. Before putting real money through it:

- **Protect `WALLET_ENCRYPTION_KEY` and the SQLite file independently.** Anyone
  with both can drain every wallet. Don't commit `.env` or `data/bot.sqlite`
  to version control. Consider a proper KMS/HSM instead of a flat file for
  production use.
- **Back up the database.** If `data/bot.sqlite` is lost, every user's funds
  are unrecoverable — there's no seed phrase recovery flow built in.
- **This is not audited.** Get a security review before handling third-party
  funds at any real scale. Custodial crypto bots are a common target and a
  common source of catastrophic bugs.
- **Memecoins are extremely high risk.** Most new tokens lose most or all of
  their value; some are honeypots that can't be sold, or straightforward rug
  pulls. Nothing here vets tokens for legitimacy — a valid Jupiter route is
  not a safety signal.
- **Slippage & MEV**: default slippage is 1% (`DEFAULT_SLIPPAGE_BPS`). On
  volatile tokens this may not be enough to land trades, or may be too loose
  and cost users money to sandwich attacks. Tune deliberately.
- **Regulatory exposure**: operating a custodial wallet service that executes
  trades for other people may trigger money-transmitter, broker-dealer, or
  similar licensing requirements depending on your jurisdiction and how
  publicly you offer this. This is worth a real conversation with a lawyer if
  you intend to run this for anyone beyond yourself.

## Extending this

Reasonable next additions, roughly in order of value:
- **Take-profit / stop-loss orders** — poll price via Jupiter quote and
  auto-sell when a threshold is hit.
- **New-pair alerts** — subscribe to a service like Birdeye or a Helius
  webhook for newly created liquidity pools.
- **Multi-wallet / non-custodial mode** — let power users import their own
  key instead of relying on the bot's custody.
- **Rate limiting & per-user trade limits** — cap how much a single user can
  move per hour to reduce blast radius of bugs or account compromise.
