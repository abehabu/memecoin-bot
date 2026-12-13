const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const config = require('./config');

const dir = path.dirname(config.dbPath);
if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

const db = new Database(config.dbPath);
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS wallets (
    telegram_id TEXT PRIMARY KEY,
    public_key TEXT NOT NULL,
    encrypted_secret TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_id TEXT NOT NULL,
    side TEXT NOT NULL,          -- 'buy' or 'sell'
    input_mint TEXT NOT NULL,
    output_mint TEXT NOT NULL,
    in_amount TEXT NOT NULL,
    out_amount TEXT NOT NULL,
    signature TEXT,
    status TEXT NOT NULL,        -- 'pending' | 'confirmed' | 'failed'
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

function getWallet(telegramId) {
  return db.prepare('SELECT * FROM wallets WHERE telegram_id = ?').get(String(telegramId));
}

function createWallet(telegramId, publicKey, encryptedSecret) {
  db.prepare(
    'INSERT INTO wallets (telegram_id, public_key, encrypted_secret) VALUES (?, ?, ?)'
  ).run(String(telegramId), publicKey, encryptedSecret);
}

function recordTrade(trade) {
  const stmt = db.prepare(`
    INSERT INTO trades (telegram_id, side, input_mint, output_mint, in_amount, out_amount, signature, status)
    VALUES (@telegramId, @side, @inputMint, @outputMint, @inAmount, @outAmount, @signature, @status)
  `);
  return stmt.run(trade).lastInsertRowid;
}

function getRecentTrades(telegramId, limit = 10) {
  return db
    .prepare('SELECT * FROM trades WHERE telegram_id = ? ORDER BY id DESC LIMIT ?')
    .all(String(telegramId), limit);
}

module.exports = { db, getWallet, createWallet, recordTrade, getRecentTrades };
