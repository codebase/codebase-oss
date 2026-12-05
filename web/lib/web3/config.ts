import { createConfig, http } from 'wagmi';
import { base } from 'wagmi/chains';
import { baseAccount, injected, walletConnect } from 'wagmi/connectors';

/**
 * Public web3 runtime config. Defaults keep local dev working, but production
 * should inject explicit values through environment variables.
 */
export const baseRpcUrl = process.env.NEXT_PUBLIC_BASE_RPC_URL || base.rpcUrls.default.http[0];
export const walletConnectProjectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID?.trim() || null;

const isBrowser = typeof window !== 'undefined';

function buildConnectors() {
  const connectors = [
    baseAccount({ appName: 'Codebase' }),
    injected({
      target() {
        return {
          id: 'injected',
          name: 'Browser Wallet',
          provider: isBrowser ? (window as any).ethereum : undefined, // eslint-disable-line @typescript-eslint/no-explicit-any
        };
      },
    }),
  ];

  // WalletConnect accesses localStorage on init — only add it client-side
  if (isBrowser && walletConnectProjectId) {
    connectors.push(
      walletConnect({
        projectId: walletConnectProjectId,
        showQrModal: true,
      }) as any, // eslint-disable-line @typescript-eslint/no-explicit-any
    );
  }

  return connectors;
}

export const web3Config = createConfig({
  chains: [base],
  connectors: buildConnectors(),
  transports: {
    [base.id]: http(baseRpcUrl),
  },
  ssr: true,
});
