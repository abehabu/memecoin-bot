const crypto = require('crypto');
const { Keypair } = require('@solana/web3.js');
const bs58 = require('bs58').default;
const config = require('./config');

const ALGO = 'aes-256-gcm';
const masterKey = Buffer.from(config.walletEncryptionKey, 'hex'); // 32 bytes

/**
 * Encrypts a secret key (Uint8Array, 64 bytes) into a string blob:
 * base64(iv):base64(authTag):base64(ciphertext)
 */
function encryptSecretKey(secretKeyBytes) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, masterKey, iv);
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(secretKeyBytes)), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [iv.toString('base64'), authTag.toString('base64'), ciphertext.toString('base64')].join(':');
}

function decryptSecretKey(blob) {
  const [ivB64, tagB64, dataB64] = blob.split(':');
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(dataB64, 'base64');
  const decipher = crypto.createDecipheriv(ALGO, masterKey, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return new Uint8Array(plaintext);
}

/** Generates a brand new Solana keypair. Returns { publicKey, encryptedSecret }. */
function generateWallet() {
  const keypair = Keypair.generate();
  const encryptedSecret = encryptSecretKey(keypair.secretKey);
  return {
    publicKey: keypair.publicKey.toBase58(),
    encryptedSecret,
  };
}

/** Rehydrates a Keypair object from an encrypted blob, for signing transactions. */
function loadKeypair(encryptedSecret) {
  const secretKeyBytes = decryptSecretKey(encryptedSecret);
  return Keypair.fromSecretKey(secretKeyBytes);
}

/** Exports the raw base58 private key - only ever called for explicit user-initiated export. */
function exportPrivateKeyBase58(encryptedSecret) {
  const secretKeyBytes = decryptSecretKey(encryptedSecret);
  return bs58.encode(secretKeyBytes);
}

module.exports = {
  generateWallet,
  loadKeypair,
  exportPrivateKeyBase58,
};
