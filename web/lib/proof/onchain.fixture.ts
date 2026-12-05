/**
 * Recorded verification of every transaction the proof page cites.
 *
 * Captured on 2026-11-05 from the public Base RPC (https://mainnet.base.org)
 * with eth_getTransactionReceipt and eth_getBlockByNumber, then decoded: the
 * only ERC-20 Transfer log in each receipt is the USDC payment from the
 * paying agent's wallet to Codebase's receiver. The test checks the page's
 * claims against this data instead of calling the network. Re-capture with
 * the same two RPC calls if a new transaction is added.
 */
export interface VerifiedTransfer {
  hash: string;
  blockNumber: number;
  /** ISO time of the block, from eth_getBlockByNumber. */
  blockTime: string;
  /** Receipt status; '0x1' is success. */
  status: string;
  /** Account that broadcast the transaction (the x402 facilitator). */
  sender: string;
  /** Contract the transaction called: USDC, via transferWithAuthorization. */
  to: string;
  transfer: { token: string; from: string; to: string; value: string };
  gasUsed: number;
}

export const VERIFIED_TRANSFERS: VerifiedTransfer[] = [
  {
    hash: '0x8703401e56a0e10181e0032e634a7086296e7226b1ef48414739ef94ff52ef89',
    blockNumber: 52222606,
    blockTime: '2026-10-05T21:09:19Z',
    status: '0x1',
    sender: '0xb87e1a2cc2b4643f2892768e80e41167f17c5860',
    to: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
    transfer: {
      token: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
      from: '0xfc14c71745859356d23989282fbd24d9fc61c34b',
      to: '0xbfc5db94e38698119b72335d210217273cb3272a',
      value: '1000000',
    },
    gasUsed: 86262,
  },
  {
    hash: '0xa4bebed635114d9984cf6030dbe59b1bc1d835def019c7841f9373e7ac74be20',
    blockNumber: 52227321,
    blockTime: '2026-10-05T23:46:29Z',
    status: '0x1',
    sender: '0x772003a2e9c2ccc8af956870a37a66f64f8cec38',
    to: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
    transfer: {
      token: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
      from: '0xfc14c71745859356d23989282fbd24d9fc61c34b',
      to: '0xbfc5db94e38698119b72335d210217273cb3272a',
      value: '1000000',
    },
    gasUsed: 86254,
  },
  {
    hash: '0xfa7a401ca380865136cb886ad4ff9268ef90e30bb61f7dfe65e6fb02063540f2',
    blockNumber: 52228085,
    blockTime: '2026-10-06T00:11:57Z',
    status: '0x1',
    sender: '0x93f6601151ccb08f333ab4b1cccfb1e188c0be44',
    to: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
    transfer: {
      token: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
      from: '0xfc14c71745859356d23989282fbd24d9fc61c34b',
      to: '0xbfc5db94e38698119b72335d210217273cb3272a',
      value: '1000000',
    },
    gasUsed: 86242,
  },
];
