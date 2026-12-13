const axios = require('axios');
const {
  Connection,
  VersionedTransaction,
  PublicKey,
} = require('@solana/web3.js');
const config = require('./config');

const connection = new Connection(config.solanaRpcUrl, 'confirmed');

/**
 * Gets a swap quote from Jupiter.
 * amountLamports must be an integer string/number in the input token's smallest unit.
 */
async function getQuote({ inputMint, outputMint, amountLamports, slippageBps }) {
  const { data } = await axios.get(`${config.jupiterApiUrl}/quote`, {
    params: {
      inputMint,
      outputMint,
      amount: Math.floor(amountLamports),
      slippageBps: slippageBps ?? config.defaultSlippageBps,
    },
    timeout: 15000,
  });
  if (!data || !data.routePlan || data.routePlan.length === 0) {
    throw new Error('No swap route found for this token pair / amount.');
  }
  return data;
}

/** Builds, signs, and sends the swap transaction for a given quote. Returns the tx signature. */
async function executeSwap({ quoteResponse, keypair }) {
  const { data } = await axios.post(
    `${config.jupiterApiUrl}/swap`,
    {
      quoteResponse,
      userPublicKey: keypair.publicKey.toBase58(),
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: 'auto',
    },
    { timeout: 15000 }
  );

  const swapTxBuf = Buffer.from(data.swapTransaction, 'base64');
  const transaction = VersionedTransaction.deserialize(swapTxBuf);
  transaction.sign([keypair]);

  const rawTx = transaction.serialize();
  const signature = await connection.sendRawTransaction(rawTx, {
    skipPreflight: true,
    maxRetries: 3,
  });

  const latestBlockHash = await connection.getLatestBlockhash();
  const confirmation = await connection.confirmTransaction(
    {
      signature,
      blockhash: latestBlockHash.blockhash,
      lastValidBlockHeight: latestBlockHash.lastValidBlockHeight,
    },
    'confirmed'
  );

  if (confirmation.value.err) {
    throw new Error(`Swap transaction failed on-chain: ${JSON.stringify(confirmation.value.err)}`);
  }

  return signature;
}

/** High-level buy: spend `solAmount` SOL to acquire `outputMint` token. */
async function buyToken({ keypair, outputMint, solAmount, slippageBps }) {
  const amountLamports = Math.floor(solAmount * 1e9);
  const quote = await getQuote({
    inputMint: config.solMint,
    outputMint,
    amountLamports,
    slippageBps,
  });
  const signature = await executeSwap({ quoteResponse: quote, keypair });
  return { signature, quote };
}

/**
 * High-level sell: sell `tokenAmountRaw` (smallest unit, integer) of `inputMint` back to SOL.
 * Caller is responsible for looking up the token's decimals and the wallet's balance.
 */
async function sellToken({ keypair, inputMint, tokenAmountRaw, slippageBps }) {
  const quote = await getQuote({
    inputMint,
    outputMint: config.solMint,
    amountLamports: tokenAmountRaw,
    slippageBps,
  });
  const signature = await executeSwap({ quoteResponse: quote, keypair });
  return { signature, quote };
}

/** Fetches the token balance (raw + decimals) for a given mint in a given wallet. */
async function getTokenBalance(ownerPublicKey, mint) {
  const owner = new PublicKey(ownerPublicKey);
  const mintPk = new PublicKey(mint);
  const resp = await connection.getParsedTokenAccountsByOwner(owner, { mint: mintPk });
  if (resp.value.length === 0) return { raw: 0n, decimals: 0, uiAmount: 0 };
  const info = resp.value[0].account.data.parsed.info.tokenAmount;
  return { raw: BigInt(info.amount), decimals: info.decimals, uiAmount: info.uiAmount };
}

async function getSolBalance(ownerPublicKey) {
  const lamports = await connection.getBalance(new PublicKey(ownerPublicKey));
  return lamports / 1e9;
}

module.exports = {
  connection,
  getQuote,
  executeSwap,
  buyToken,
  sellToken,
  getTokenBalance,
  getSolBalance,
};
