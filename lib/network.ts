/** Everything public that the page, the server and the scripts need to know about one network. */
export interface Network {
  name: "testnet" | "local";
  label: string;
  rpcUrl: string;
  passphrase: string;
  friendbotUrl: string;
  /** Null where there is none to link to. */
  explorerUrl: string | null;
  /** True when the prices come from the local stand-in and not from the Reflector oracle. */
  madeUpPrices: boolean;
  nova: string;
  oracle: string;
  accountWasmHash: string;
  webauthnVerifier: string;
  ed25519Verifier: string;
  /** Nova's second contract, its demo accounts and the address that signs their bets: absent until deployed. */
  house?: string;
  demoAccounts?: string[];
  demoRunner?: string;
}
