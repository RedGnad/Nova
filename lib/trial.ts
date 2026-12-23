/**
 * A trial account: opened at a first tap with no fingerprint. One key the browser makes signs for it, alone in its
 * default rule; its address follows from that key, so the browser finds it again from the key alone. The account kit
 * opens fingerprint accounts the same way, from the same published deployer, with the fingerprint's id as the salt.
 */
import { Address, authorizeEntry, hash, Keypair, type rpc, scValToNative, StrKey, xdr } from "@stellar/stellar-sdk";
import type { Network } from "./network.js";

/** The kit's deployer: its secret is derived from a published phrase. It holds nothing and pays nothing. */
export const sharedDeployer = Keypair.fromRawEd25519Seed(hash(new TextEncoder().encode("openzeppelin-smart-account-kit")));

/** Size of the browser key's public part, the whole of a trial signer's key data. */
export const TRIAL_KEY_BYTES = 32;

/**
 * How long the deployer's signature of a creation stays valid: about two minutes of ledgers, as a bet's. Until then a
 * creation handed to the relay may still go in; after it, it never will, and the same key sends another.
 */
export const TRIAL_SIGNATURE_LEDGERS = 24;

/** The trial signer, `External(ed25519 verifier, public key)`, as the account contract encodes it. */
export function trialSigner(network: Pick<Network, "ed25519Verifier">, publicKey: Uint8Array): xdr.ScVal {
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("External"),
    Address.fromString(network.ed25519Verifier).toScVal(),
    xdr.ScVal.scvBytes(publicKey),
  ]);
}

function preimageOf(publicKey: Uint8Array): xdr.ContractIdPreimage {
  return xdr.ContractIdPreimage.contractIdPreimageFromAddress(
    new xdr.ContractIdPreimageFromAddress({ address: Address.fromString(sharedDeployer.publicKey()).toScAddress(), salt: hash(publicKey) }),
  );
}

/** The creation of the trial account of this key: the official account code, the trial signer alone, no policy. */
export function trialCreation(network: Pick<Network, "ed25519Verifier" | "accountWasmHash">, publicKey: Uint8Array): xdr.CreateContractArgsV2 {
  if (publicKey.length !== TRIAL_KEY_BYTES) throw new Error(`A trial key has ${TRIAL_KEY_BYTES} bytes`);
  return new xdr.CreateContractArgsV2({
    contractIdPreimage: preimageOf(publicKey),
    executable: xdr.ContractExecutable.contractExecutableWasm(fromHex(network.accountWasmHash)),
    constructorArgs: [xdr.ScVal.scvVec([trialSigner(network, publicKey)]), xdr.ScVal.scvMap([])],
  });
}

/** Where the trial account of this key lives, created or not. */
export function trialAddress(network: Pick<Network, "passphrase">, publicKey: Uint8Array): string {
  const id = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({ networkId: hash(new TextEncoder().encode(network.passphrase)), contractIdPreimage: preimageOf(publicKey) }),
  );
  return StrKey.encodeContract(hash(id.toXdr()));
}

/**
 * The call that opens the trial account of this key, with the deployer's signature, ready for the relay. The
 * signature covers this creation only, nothing under it, until `TRIAL_SIGNATURE_LEDGERS` after `latestLedger`.
 */
export async function signedTrialCreation(
  network: Pick<Network, "ed25519Verifier" | "accountWasmHash" | "passphrase">,
  publicKey: Uint8Array,
  latestLedger: number,
): Promise<{ func: xdr.HostFunction; auth: xdr.SorobanAuthorizationEntry[] }> {
  const args = trialCreation(network, publicKey);
  const until = latestLedger + TRIAL_SIGNATURE_LEDGERS;
  const unsigned = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(sharedDeployer.publicKey()).toScAddress(),
        nonce: randomNonce(),
        signatureExpirationLedger: until,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(args),
      subInvocations: [],
    }),
  });
  const signed = await authorizeEntry(unsigned, sharedDeployer, until, network.passphrase);
  return { func: xdr.HostFunction.hostFunctionTypeCreateContractV2(args), auth: [signed] };
}

/** A nonce the deployer has not used: 63 random bits, never negative. */
function randomNonce(): bigint {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return new DataView(bytes.buffer).getBigUint64(0) >> 1n;
}

function fromHex(text: string): Uint8Array {
  return Uint8Array.from(text.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}

/** The most ledger keys one `getLedgerEntries` call takes. */
const ENTRIES_PER_CALL = 200;

/**
 * The account's first signer, as its contract keeps it: the signer of rule 0, set when the account was created. In
 * OpenZeppelin's smart account, read from the keys `get_context_rule(0)` reads on testnet, 23 Dec 2026.
 */
function firstSignerKey(account: string): xdr.LedgerKey {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(account).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("SignerData"), xdr.ScVal.scvU32(0)]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
}

/**
 * Of these accounts, the ones read as opened by a trial key: a first signer that is not a fingerprint. Only contract
 * accounts are read, in batches; one whose signer could not be read is never said to be a trial account. Throws when
 * a batch could not be read.
 */
export async function readTrialAccounts(
  server: Pick<rpc.Server, "getLedgerEntries">,
  network: Pick<Network, "webauthnVerifier">,
  accounts: string[],
): Promise<Set<string>> {
  const trial = new Set<string>();
  const contracts = accounts.filter((account) => StrKey.isValidContract(account));
  for (let at = 0; at < contracts.length; at += ENTRIES_PER_CALL) {
    const batch = contracts.slice(at, at + ENTRIES_PER_CALL);
    const { entries } = await server.getLedgerEntries(...batch.map(firstSignerKey));
    for (const entry of entries) {
      if (entry.key.type !== "contractData" || entry.val.type !== "contractData") continue;
      const account = Address.fromScAddress(entry.key.contractData.contract).toString();
      const signer = (scValToNative(entry.val.contractData.val) as { signer?: unknown[] }).signer;
      if (Array.isArray(signer) && signer[0] === "External" && signer[1] !== network.webauthnVerifier) trial.add(account);
    }
  }
  return trial;
}
