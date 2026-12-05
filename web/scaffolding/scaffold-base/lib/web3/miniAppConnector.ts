import { createConnector } from "wagmi";
import { getAddress, numberToHex, SwitchChainError, type EIP1193Provider } from "viem";
import { sdk } from "@farcaster/miniapp-sdk";

/**
 * wagmi connector for the wallet a Farcaster mini-app host injects. It wraps
 * the EIP-1193 provider from `sdk.wallet.getEthereumProvider()` so the app
 * can connect, send and switch chains through the host exactly like it does
 * through Base Account or a browser wallet.
 *
 * Outside a host every call answers "not authorized" immediately: the SDK's
 * `isInMiniApp()` check is a short timed race, so wagmi's reconnect never
 * hangs on a provider that will never answer. Nothing here holds keys.
 */
export const MINIAPP_CONNECTOR_ID = "farcasterMiniApp";

export function miniAppConnector() {
  let provider: EIP1193Provider | undefined;

  return createConnector<EIP1193Provider>((config) => ({
    id: MINIAPP_CONNECTOR_ID,
    name: "Farcaster",
    type: MINIAPP_CONNECTOR_ID,

    async connect({ chainId, withCapabilities } = {}) {
      const eth = await this.getProvider();
      const requested = await eth.request({ method: "eth_requestAccounts" });
      const accounts = requested.map((account) => getAddress(account));
      let currentChainId = await this.getChainId();
      if (chainId && currentChainId !== chainId) {
        const chain = await this.switchChain!({ chainId });
        currentChainId = chain.id;
      }
      // Same shape wagmi's own connectors return for the capabilities variant.
      return {
        accounts: (withCapabilities
          ? accounts.map((address) => ({ address, capabilities: {} }))
          : accounts) as never,
        chainId: currentChainId,
      };
    },

    async disconnect() {
      // The host owns the session; there is nothing to tear down locally.
    },

    async getAccounts() {
      const eth = await this.getProvider();
      const accounts = await eth.request({ method: "eth_accounts" });
      return accounts.map((account) => getAddress(account));
    },

    async getChainId() {
      const eth = await this.getProvider();
      return Number(await eth.request({ method: "eth_chainId" }));
    },

    async getProvider() {
      if (provider) return provider;
      if (!(await sdk.isInMiniApp())) {
        throw new Error("Not running inside a Farcaster mini-app host");
      }
      const found = await sdk.wallet.getEthereumProvider();
      if (!found) throw new Error("This mini-app host has no wallet");
      // ox's Provider and viem's EIP1193Provider are the same EIP-1193 surface.
      provider = found as unknown as EIP1193Provider;
      return provider;
    },

    async isAuthorized() {
      try {
        if (!(await sdk.isInMiniApp())) return false;
        return (await this.getAccounts()).length > 0;
      } catch {
        return false;
      }
    },

    async switchChain({ chainId }) {
      const chain = config.chains.find((candidate) => candidate.id === chainId);
      if (!chain) throw new SwitchChainError(new Error(`Chain ${chainId} is not configured`));
      const eth = await this.getProvider();
      await eth.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: numberToHex(chainId) }],
      });
      return chain;
    },

    onAccountsChanged(accounts) {
      if (accounts.length === 0) config.emitter.emit("disconnect");
      else config.emitter.emit("change", { accounts: accounts.map((account) => getAddress(account)) });
    },

    onChainChanged(chain) {
      config.emitter.emit("change", { chainId: Number(chain) });
    },

    onDisconnect() {
      config.emitter.emit("disconnect");
    },
  }));
}
