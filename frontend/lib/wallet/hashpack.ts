'use client';

// The visitor's own Hedera wallet (HashPack, or any wallet that speaks Hedera's WalletConnect methods), for /demo.
// It only ever signs the body of one transfer the server built (`hedera_signTransaction`, HIP-820); the server
// checks the signature and pays. Loaded on first use, so the page doesn't carry WalletConnect until it's wanted.

import type { DAppConnector } from '@hashgraph/hedera-wallet-connect';

export const PROJECT_ID = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? '';

let connector: Promise<DAppConnector> | null = null;

function load(): Promise<DAppConnector> {
  if (!PROJECT_ID) return Promise.reject(new Error('WalletConnect is not set up on this site (no project id).'));
  connector ??= (async () => {
    const [{ DAppConnector, HederaChainId, HederaJsonRpcMethod, HederaSessionEvent }, { LedgerId }] = await Promise.all([
      import('@hashgraph/hedera-wallet-connect'),
      import('@hiero-ledger/sdk'),
    ]);
    const dc = new DAppConnector(
      {
        name: 'Queue',
        description: 'Pay an AI agent per call in USDC on Hedera.',
        url: window.location.origin,
        icons: [`${window.location.origin}/favicon.ico`],
      },
      LedgerId.TESTNET,
      PROJECT_ID,
      Object.values(HederaJsonRpcMethod),
      [HederaSessionEvent.ChainChanged, HederaSessionEvent.AccountsChanged],
      [HederaChainId.Testnet],
    );
    await dc.init({ logger: 'error' });
    return dc;
  })();
  connector.catch(() => (connector = null));
  return connector;
}

const accountOf = (dc: DAppConnector): string | null => dc.signers[0]?.getAccountId().toString() ?? null;

/** The account of a session kept from an earlier visit, if any. */
export async function restore(): Promise<string | null> {
  if (!PROJECT_ID) return null;
  return accountOf(await load());
}

/** Opens the WalletConnect modal (QR code, or the HashPack extension) and returns the connected account. */
export async function connect(): Promise<string> {
  const dc = await load();
  await dc.openModal();
  const account = accountOf(dc);
  if (!account) throw new Error('The wallet connected without a Hedera testnet account.');
  return account;
}

export async function disconnect(): Promise<void> {
  const dc = await load();
  await dc.disconnectAll().catch(() => {});
}

/** Asks the wallet to sign a transfer's body; returns its signature map, base64. */
export async function signBody(accountId: string, body: string): Promise<string> {
  const dc = await load();
  const res = (await dc.signTransaction({ signerAccountId: `hedera:testnet:${accountId}`, transactionBody: body })) as unknown as {
    signatureMap?: string;
    result?: { signatureMap?: string };
  };
  const map = res.signatureMap ?? res.result?.signatureMap;
  if (!map) throw new Error('The wallet returned no signature.');
  return map;
}
