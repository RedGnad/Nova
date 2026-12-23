/**
 * What our relay agrees to pay for. Nothing else goes through:
 * - creating a player's account with the official account code: with one fingerprint, or as a trial account with one
 *   key of the browser's (lib/trial.ts);
 * - on a fingerprint account, allowing a second key on our contract only, or extending its end date;
 * - on our contract: a bet, a deposit or a withdrawal signed by its player, or settling, paying and collecting,
 *   which anyone may do.
 *
 * This protects our fee budget, not the players: the chain itself checks every signature.
 */
import { Address, Contract, hash, rpc, xdr } from "@stellar/stellar-sdk";
import { readAt } from "../lib/chain.js";
import type { Network } from "../lib/network.js";
import { sharedDeployer, TRIAL_KEY_BYTES } from "../lib/trial.js";

export class Refused extends Error {}

export interface Call {
  func: xdr.HostFunction;
  auth: xdr.SorobanAuthorizationEntry[];
}

/** The kit signs account creations with this published key, and the page signs trial ones. It holds nothing and pays nothing. */
export const SHARED_DEPLOYER = sharedDeployer.publicKey();
const PUBLIC_KEY_BYTES = 65;

const sameXdr = (left: { toXdr(): Uint8Array }, right: { toXdr(): Uint8Array }) =>
  Buffer.compare(left.toXdr(), right.toXdr()) === 0;

function refuseUnless(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new Refused(reason);
}

export function parseCall(body: unknown): Call {
  const { func, auth } = (body ?? {}) as { func?: unknown; auth?: unknown };
  refuseUnless(typeof func === "string" && Array.isArray(auth) && auth.length <= 1, "Expected { func, auth } with at most one signature");
  refuseUnless(auth.every((entry) => typeof entry === "string"), "Signatures must be base64 text");
  try {
    return {
      func: xdr.HostFunction.fromXdr(func, "base64"),
      auth: (auth as string[]).map((entry) => xdr.SorobanAuthorizationEntry.fromXdr(entry, "base64")),
    };
  } catch {
    throw new Refused("This is not a readable call");
  }
}

export async function checkCall(server: rpc.Server, network: Network, call: Call): Promise<void> {
  if (call.func.type === "hostFunctionTypeCreateContractV2") {
    checkAccountCreation(network, call.func.createContractV2, call.auth);
    return;
  }
  refuseUnless(call.func.type === "hostFunctionTypeInvokeContract", "Only contract calls are paid for");
  const invoke = call.func.invokeContract;
  refuseUnless(invoke.contractAddress.type === "scAddressTypeContract", "The target must be a contract");
  const target = Address.fromScAddress(invoke.contractAddress).toString();
  const name = invoke.functionName.toString();

  if (target === network.house) {
    if (FOR_ANYONE.includes(name)) {
      refuseUnless(call.auth.length === 0, "This call takes no signature");
      return;
    }
    refuseUnless(SIGNED.includes(name), "This call of our contract is not paid for");
    const player = invoke.args[0];
    refuseUnless(player?.type === "scvAddress" && player.address.type === "scAddressTypeContract", "The call comes from an account made here");
    checkSignature(call, Address.fromScAddress(player.address).toString());
    return;
  }

  checkSignature(call, target);
  if (name === "add_context_rule") {
    const rule = invoke.args[0];
    refuseUnless(rule && sameXdr(rule, onlyContract(network.house)), "The second key may reach our contract only");
  } else {
    refuseUnless(name === "update_context_rule_valid_until", "This change of an account is not paid for");
  }
  refuseUnless(await runsAccountCode(server, network, target), "This account does not run the expected code");
  refuseUnless(await openedByFingerprint(server, network, target), "Only an account opened by a fingerprint changes its keys here");
}

/** The calls of our contract anyone may make, and those signed by the player named first. */
const FOR_ANYONE = ["settle", "pay", "collect"];
const SIGNED = ["bet", "deposit", "withdraw"];

/** The rule type `CallContract(contract)`, as the account contract encodes it. */
function onlyContract(contract: string): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("CallContract"), Address.fromString(contract).toScVal()]);
}

/** The one signature must be the account's, for exactly this call and nothing under it. */
function checkSignature(call: Call, account: string): void {
  const entry = call.auth[0];
  refuseUnless(entry, "This call needs its player's signature");
  const credentials = entry.credentials;
  const signer =
    credentials.type === "sorobanCredentialsAddress"
      ? credentials.address
      : credentials.type === "sorobanCredentialsAddressV2"
        ? credentials.addressV2
        : null;
  refuseUnless(signer && sameXdr(signer.address, Address.fromString(account).toScAddress()), "Signed by another account");
  const root = entry.rootInvocation;
  refuseUnless(
    root.subInvocations.length === 0 &&
      root.function.type === "sorobanAuthorizedFunctionTypeContractFn" &&
      call.func.type === "hostFunctionTypeInvokeContract" &&
      sameXdr(root.function.contractFn, call.func.invokeContract),
    "The signature is for another call",
  );
}

/** The account's first rule, the one it was created with, holds a fingerprint: it is not a trial account. */
async function openedByFingerprint(server: rpc.Server, network: Network, account: string): Promise<boolean> {
  try {
    const { value } = await readAt<{ signers?: unknown[] }>(server, network.passphrase, account, "get_context_rule", [xdr.ScVal.scvU32(0)]);
    return (value.signers ?? []).some((signer) => Array.isArray(signer) && signer[0] === "External" && signer[1] === network.webauthnVerifier);
  } catch {
    return false;
  }
}

async function runsAccountCode(server: rpc.Server, network: Network, account: string): Promise<boolean> {
  const { entries } = await server.getLedgerEntries(new Contract(account).getFootprint());
  const entry = entries[0]?.val;
  if (entry?.type !== "contractData" || entry.contractData.val.type !== "scvContractInstance") return false;
  const executable = entry.contractData.val.instance.executable;
  return executable.type === "contractExecutableWasm" && hex(executable.wasmHash.toBytes()) === network.accountWasmHash;
}

function checkAccountCreation(network: Network, create: xdr.CreateContractArgsV2, auth: Call["auth"]): void {
  refuseUnless(
    create.executable.type === "contractExecutableWasm" &&
      hex(create.executable.wasmHash.toBytes()) === network.accountWasmHash,
    "Only the official account code is paid for",
  );
  const origin = create.contractIdPreimage;
  refuseUnless(
    origin.type === "contractIdPreimageFromAddress" &&
      sameXdr(origin.fromAddress.address, Address.fromString(SHARED_DEPLOYER).toScAddress()),
    "Unexpected origin for a new account",
  );

  const [signers, policies] = create.constructorArgs;
  refuseUnless(
    create.constructorArgs.length === 2 &&
      signers?.type === "scvVec" &&
      signers.vec?.length === 1 &&
      policies?.type === "scvMap" &&
      (policies.map ?? []).length === 0,
    "A new account has one key and no policy",
  );
  const signer = signers.vec![0]!;
  const parts = signer.type === "scvVec" ? (signer.vec ?? []) : [];
  const [kind, verifier, key] = parts;
  refuseUnless(
    parts.length === 3 && kind?.type === "scvSymbol" && kind.sym.toString() === "External" && verifier?.type === "scvAddress" && key?.type === "scvBytes",
    "A new account is opened by a fingerprint or a trial key",
  );
  const bytes = key.bytes.toBytes();
  const salt = origin.fromAddress.salt.toBytes();
  if (sameXdr(verifier.address, Address.fromString(network.webauthnVerifier).toScAddress())) {
    // A fingerprint: its public key, then its id, which names the address.
    const credentialId = bytes.subarray(PUBLIC_KEY_BYTES);
    refuseUnless(credentialId.length > 0 && Buffer.compare(hash(credentialId), salt) === 0, "The account's address does not match its fingerprint");
  } else {
    // A trial key: its 32 bytes alone, which name the address.
    refuseUnless(sameXdr(verifier.address, Address.fromString(network.ed25519Verifier).toScAddress()), "A new account is opened by a fingerprint or a trial key");
    refuseUnless(bytes.length === TRIAL_KEY_BYTES && Buffer.compare(hash(bytes), salt) === 0, "The account's address does not match its trial key");
  }
  refuseUnless(auth.length === 1, "An account creation carries one signature");
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
