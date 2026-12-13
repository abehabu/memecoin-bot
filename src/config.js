require('dotenv').config();

function required(name) {
  const val = process.env[name];
  if (!val) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return val;
}

const config = {
  telegramToken: required('TELEGRAM_BOT_TOKEN'),
  solanaRpcUrl: process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com',
  walletEncryptionKey: required('WALLET_ENCRYPTION_KEY'),
  jupiterApiUrl: process.env.JUPITER_API_URL || 'https://quote-api.jup.ag/v6',
  defaultSlippageBps: parseInt(process.env.DEFAULT_SLIPPAGE_BPS || '100', 10),
  dbPath: process.env.DB_PATH || './data/bot.sqlite',
  solMint: 'So11111111111111111111111111111111111111112',
};

if (!/^[0-9a-fA-F]{64}$/.test(config.walletEncryptionKey)) {
  throw new Error(
    'WALLET_ENCRYPTION_KEY must be a 64-character hex string (32 bytes). ' +
    "Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\""
  );
}

module.exports = config;
