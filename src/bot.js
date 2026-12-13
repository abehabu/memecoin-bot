// Prefer IPv4 DNS results. Some networks have broken/blackholed IPv6 routing,
// which causes Node's http client to hang until timeout before falling back
// to IPv4 (unlike curl and browsers, which handle this fallback faster).
require('dns').setDefaultResultOrder('ipv4first');

const { Telegraf } = require('telegraf');
const { PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL } = require('@solana/web3.js');
const config = require('./config');
const db = require('./db');
const walletManager = require('./walletManager');
const jupiter = require('./jupiterTrade');

const bot = new Telegraf(config.telegramToken);

// --- Helpers -----------------------------------------------------------

function ensureWallet(telegramId) {
  let wallet = db.getWallet(telegramId);
  if (!wallet) {
    const { publicKey, encryptedSecret } = walletManager.generateWallet();
    db.createWallet(telegramId, publicKey, encryptedSecret);
    wallet = db.getWallet(telegramId);
  }
  return wallet;
}

function fmt(n, decimals = 4) {
  return Number(n).toLocaleString(undefined, { maximumFractionDigits: decimals });
}

// --- Commands ------------------------------------------------------------

bot.command('export', (ctx) => {
  if (ctx.chat.type !== 'private') {
    return ctx.reply('For security, wallet export is only allowed in a private chat with this bot.');
  }

  return ctx.reply(
    'For your security, private key export requires typing the confirmation phrase.\n' +
    'Send: /confirmexport I_UNDERSTAND_THE_RISK\n\n' +
    'Anyone who has this key can take all funds in this wallet. Never share it or paste it anywhere else.'
  );
});

bot.command('confirmexport', (ctx) => {
  if (ctx.chat.type !== 'private') {
    return ctx.reply('Wallet export is only allowed in a private chat with this bot.');
  }

  const parts = ctx.message.text.trim().split(/\s+/);

  if (parts[1] !== 'I_UNDERSTAND_THE_RISK') {
    return ctx.reply('Confirmation phrase did not match. Export cancelled.');
  }

  const wallet = ensureWallet(ctx.from.id);

  if (!wallet) {
    return ctx.reply('Wallet not found. Please create a wallet first.');
  }

  const pk = walletManager.exportPrivateKeyBase58(wallet.encrypted_secret);

  return ctx.reply(
    `Private key (base58):\n<code>${pk}</code>\n\n` +
    'Never share this key. Delete this message after securely saving your key.',
    { parse_mode: 'HTML' }
  );
});

bot.command('wallet', (ctx) => {
  const wallet = ensureWallet(ctx.from.id);
  ctx.reply(`Your deposit address:\n<code>${wallet.public_key}</code>`, { parse_mode: 'HTML' });
});

bot.command('balance', async (ctx) => {
  const wallet = ensureWallet(ctx.from.id);
  try {
    const sol = await jupiter.getSolBalance(wallet.public_key);
    ctx.reply(`SOL balance: ${fmt(sol)} SOL\n\nTo check a specific token, use /token <mint>.`);
  } catch (err) {
    ctx.reply(`Couldn't fetch balance: ${err.message}`);
  }
});
bot.command('token', async (ctx) => {
  const [, mint] = ctx.message.text.split(/\s+/);
  if (!mint) return ctx.reply('Usage: /token <mint_address>');
  const wallet = ensureWallet(ctx.from.id);
  try {
    const bal = await jupiter.getTokenBalance(wallet.public_key, mint);
    ctx.reply(`Balance for ${mint}:\n${fmt(bal.uiAmount, 6)} tokens`);
  } catch (err) {
    ctx.reply(`Couldn't fetch token balance: ${err.message}`);
  }
});

bot.command('buy', async (ctx) => {
  const parts = ctx.message.text.split(/\s+/);
  const mint = parts[1];
  const solAmount = parseFloat(parts[2]);

  if (!mint || !solAmount || solAmount <= 0) {
    return ctx.reply('Usage: /buy <token_mint> <sol_amount>\nExample: /buy 7xKX...pump 0.1');
  }

  const wallet = ensureWallet(ctx.from.id);
  const solBalance = await jupiter.getSolBalance(wallet.public_key);
  if (solBalance < solAmount) {
    return ctx.reply(`Insufficient balance. You have ${fmt(solBalance)} SOL, tried to spend ${solAmount} SOL.`);
  }

  const statusMsg = await ctx.reply('Getting quote...');
  try {
    const keypair = walletManager.loadKeypair(wallet.encrypted_secret);
    const { signature, quote } = await jupiter.buyToken({ keypair, outputMint: mint, solAmount });

    db.recordTrade({
      telegramId: ctx.from.id,
      side: 'buy',
      inputMint: config.solMint,
      outputMint: mint,
      inAmount: quote.inAmount,
      outAmount: quote.outAmount,
      signature,
      status: 'confirmed',
    });

    await ctx.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      undefined,
      `✅ Bought successfully.\nSpent: ${solAmount} SOL\nReceived: ${quote.outAmount} (raw units) of ${mint}\nTx: https://solscan.io/tx/${signature}`
    );
  } catch (err) {
    db.recordTrade({
      telegramId: ctx.from.id,
      side: 'buy',
      inputMint: config.solMint,
      outputMint: mint,
      inAmount: String(Math.floor(solAmount * LAMPORTS_PER_SOL)),
      outAmount: '0',
      signature: null,
      status: 'failed',
    });
    await ctx.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      undefined,
      `❌ Buy failed: ${err.message}`
    );
  }
});

bot.command('sell', async (ctx) => {
  const parts = ctx.message.text.split(/\s+/);
  const mint = parts[1];
  const percent = parseFloat(parts[2]);

  if (!mint || !percent || percent <= 0 || percent > 100) {
    return ctx.reply('Usage: /sell <token_mint> <percent>\nExample: /sell 7xKX...pump 50');
  }

  const wallet = ensureWallet(ctx.from.id);
  const statusMsg = await ctx.reply('Checking balance...');

  try {
    const balance = await jupiter.getTokenBalance(wallet.public_key, mint);
    if (balance.raw === 0n) {
      return ctx.telegram.editMessageText(ctx.chat.id, statusMsg.message_id, undefined, "You don't hold any of this token.");
    }

    const rawToSell = (balance.raw * BigInt(Math.floor(percent * 100))) / 10000n;
    const keypair = walletManager.loadKeypair(wallet.encrypted_secret);
    const { signature, quote } = await jupiter.sellToken({
      keypair,
      inputMint: mint,
      tokenAmountRaw: Number(rawToSell),
    });

    db.recordTrade({
      telegramId: ctx.from.id,
      side: 'sell',
      inputMint: mint,
      outputMint: config.solMint,
      inAmount: quote.inAmount,
      outAmount: quote.outAmount,
      signature,
      status: 'confirmed',
    });

    const solReceived = Number(quote.outAmount) / LAMPORTS_PER_SOL;
    await ctx.telegram.editMessageText(
      ctx.chat.id,
      statusMsg.message_id,
      undefined,
      `✅ Sold successfully.\nSold: ${percent}% of holdings\nReceived: ${fmt(solReceived)} SOL\nTx: https://solscan.io/tx/${signature}`
    );
  } catch (err) {
    await ctx.telegram.editMessageText(ctx.chat.id, statusMsg.message_id, undefined, `❌ Sell failed: ${err.message}`);
  }
});

bot.command('withdraw', async (ctx) => {
  const parts = ctx.message.text.split(/\s+/);
  const destAddress = parts[1];
  const amount = parseFloat(parts[2]);

  if (!destAddress || !amount || amount <= 0) {
    return ctx.reply('Usage: /withdraw <sol_address> <amount>');
  }

  let destPubkey;
  try {
    destPubkey = new PublicKey(destAddress);
  } catch {
    return ctx.reply('That does not look like a valid Solana address.');
  }

  const wallet = ensureWallet(ctx.from.id);
  try {
    const keypair = walletManager.loadKeypair(wallet.encrypted_secret);
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: keypair.publicKey,
        toPubkey: destPubkey,
        lamports: Math.floor(amount * LAMPORTS_PER_SOL),
      })
    );
    const signature = await jupiter.connection.sendTransaction(tx, [keypair]);
    await jupiter.connection.confirmTransaction(signature, 'confirmed');
    ctx.reply(`✅ Withdrew ${amount} SOL to ${destAddress}\nTx: https://solscan.io/tx/${signature}`);
  } catch (err) {
    ctx.reply(`❌ Withdrawal failed: ${err.message}`);
  }
});

bot.command('history', (ctx) => {
  const trades = db.getRecentTrades(ctx.from.id, 10);
  if (trades.length === 0) return ctx.reply('No trades yet.');
  const lines = trades.map((t) => {
    const icon = t.status === 'confirmed' ? '✅' : t.status === 'failed' ? '❌' : '⏳';
    return `${icon} ${t.side.toUpperCase()} ${t.created_at} — ${t.input_mint.slice(0, 4)}…→${t.output_mint.slice(0, 4)}…`;
  });
  ctx.reply(lines.join('\n'));
});

bot.command('export', (ctx) => {
  ctx.reply(
    'For your security, private key export requires typing the confirmation phrase.\n' +
    'Send: /confirmexport I_UNDERSTAND_THE_RISK\n\n' +
    'Anyone who has this key can take all funds in this wallet. Never share it or paste it anywhere else.'
  );
});

bot.command('confirmexport', (ctx) => {
  const parts = ctx.message.text.split(/\s+/);
  if (parts[1] !== 'I_UNDERSTAND_THE_RISK') {
    return ctx.reply('Confirmation phrase did not match. Export cancelled.');
  }
  const wallet = ensureWallet(ctx.from.id);
  const pk = walletManager.exportPrivateKeyBase58(wallet.encrypted_secret);
  ctx.reply(`Private key (base58):\n<code>${pk}</code>\n\nDelete this message once you've saved it securely.`, {
    parse_mode: 'HTML',
  });
});

bot.help((ctx) => {
  ctx.reply(
    '/start — create/show your wallet\n' +
    '/wallet — show deposit address\n' +
    '/balance — SOL balance\n' +
    '/token <mint> — balance of a specific token\n' +
    '/buy <mint> <sol_amount> — buy a token\n' +
    '/sell <mint> <percent> — sell a percentage of a token you hold\n' +
    '/withdraw <address> <amount> — withdraw SOL\n' +
    '/history — recent trades\n' +
    '/export — export your private key (requires confirmation)'
  );
});

bot.launch().then(() => console.log('Bot started.'));

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
