'use client';

// MetaMask on Hedera's EVM side (checkpoint 22b), to create an agent: it signs the USDC approval for the bond and
// the factory call, like `make approve-bond` and `make create-agent` do from a keystore. The same address owns the
// agent's name on Sepolia. Hedera testnet is chain 296; MetaMask is asked to add it if it doesn't know it.

import { createPublicClient, createWalletClient, custom, getAddress, http, type Address, type EIP1193Provider } from 'viem';

import { HASHSCAN, hederaTestnet } from '../queue/chain';

type Injected = EIP1193Provider & { isMetaMask?: boolean; providers?: Injected[] };

/** MetaMask's provider, even when another extension also injects one. */
function provider(): Injected {
  const eth = (globalThis as { ethereum?: Injected }).ethereum;
  if (!eth) throw new Error('MetaMask is not installed in this browser. Install it from metamask.io, then reload.');
  return eth.providers?.find((p) => p.isMetaMask) ?? eth;
}

const CHAIN_HEX = `0x${hederaTestnet.id.toString(16)}`;

/** Asks for the account and moves MetaMask to Hedera testnet, adding the network the first time. */
export async function connect(): Promise<Address> {
  const p = provider();
  const [account] = (await p.request({ method: 'eth_requestAccounts' })) as string[];
  if (!account) throw new Error('MetaMask gave no account.');
  try {
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: CHAIN_HEX }] });
  } catch (e) {
    if ((e as { code?: number }).code !== 4902) throw e;
    await p.request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId: CHAIN_HEX,
          chainName: 'Hedera Testnet',
          nativeCurrency: { name: 'HBAR', symbol: 'HBAR', decimals: 18 },
          rpcUrls: ['https://testnet.hashio.io/api'],
          blockExplorerUrls: [HASHSCAN],
        },
      ],
    });
  }
  return getAddress(account);
}

const HASHIO = 'https://testnet.hashio.io/api';

/**
 * Reads go straight to Hashio (it allows browser calls); only signing goes through MetaMask. MetaMask's own fee guess
 * can fall below Hedera's gas price, and Hedera then refuses the transaction with no useful error, so each send
 * carries `fees()`: a legacy gas price a quarter above Hashio's current one.
 */
export function clients(account: Address) {
  const publicClient = createPublicClient({ chain: hederaTestnet, transport: http(HASHIO) });
  const fees = async () => ({ type: 'legacy' as const, gasPrice: ((await publicClient.getGasPrice()) * 5n) / 4n });
  return {
    publicClient,
    wallet: createWalletClient({ account, chain: hederaTestnet, transport: custom(provider()) }),
    fees,
  };
}

/** Calls `fn` when the user picks another account or network in MetaMask. Returns the unsubscribe. */
export function onChange(fn: () => void): () => void {
  const eth = (globalThis as { ethereum?: Injected }).ethereum;
  if (!eth?.on) return () => {};
  const p = provider();
  p.on('accountsChanged', fn);
  p.on('chainChanged', fn);
  return () => {
    p.removeListener('accountsChanged', fn);
    p.removeListener('chainChanged', fn);
  };
}
