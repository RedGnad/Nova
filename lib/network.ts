/** Everything public that the page, the server and the scripts need to know about one network. */
export interface Network {
  name: "testnet" | "local";
  label: string;
  rpcUrl: string;
  passphrase: string;
  friendbotUrl: string;
  /** Its Horizon, which keeps transactions past the RPC's history; null where there is none. */
  horizonUrl: string | null;
  /** Null where there is none to link to. */
  explorerUrl: string | null;
  /** True when the prices come from the local stand-in and not from the Reflector oracle. */
  madeUpPrices: boolean;
  oracle: string;
  accountWasmHash: string;
  webauthnVerifier: string;
  ed25519Verifier: string;
  /** Nova's contract: three markets and the house. */
  house: string;
  /** The demo accounts run by Nova, and the address that signs their bets. */
  demoAccounts: string[];
  demoRunner: string;
}
