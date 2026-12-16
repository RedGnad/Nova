/**
 * What our relay agrees to pay for. Nothing else goes through:
 * - creating a player's account, with one fingerprint and the official account code;
 * - on such an account, allowing a second key on one of our contracts only, or extending its end date;
 * - on our first contract: a bet signed by its player, or settling and paying a round, which anyone may do;
 * - on our second: a bet, a deposit or a withdrawal signed by its player, or settling, paying and collecting,
 *   which anyone may do.
 *
 * This protects our fee budget, not the players: the chain itself checks every signature.
 */
import { Address, Contract, hash, Keypair, rpc, xdr } from "@stellar/stellar-sdk";
import type { Network } from "../lib/network.js";

export class Refused extends Error {}

export interface Call {
  func: xdr.HostFunction;
  auth: xdr.SorobanAuthorizationEntry[];
}

/** The kit signs account creations with this published key. It holds nothing and pays nothing. */
const SHARED_DEPLOYER = Keypair.fromRawEd25519Seed(hash(new TextEncoder().encode("openzeppelin-smart-account-kit"))).publicKey();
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

  const ours = target === network.nova ? FIRST : target === network.house ? SECOND : null;
  if (ours) {
    if (ours.forAnyone.includes(name)) {
      refuseUnless(call.auth.length === 0, "This call takes no signature");
      return;
    }
    refuseUnless(ours.signed.includes(name), "This call of our contract is not paid for");
    const player = invoke.args[0];
    refuseUnless(player?.type === "scvAddress" && player.address.type === "scAddressTypeContract", "The call comes from an account made here");
    checkSignature(call, Address.fromScAddress(player.address).toString());
    return;
  }

  checkSignature(call, target);
  if (name === "add_context_rule") {
    const rule = invoke.args[0];
    const allowed = [network.nova, network.house].filter((contract) => contract !== undefined);
    refuseUnless(rule && allowed.some((contract) => sameXdr(rule, onlyContract(contract))), "The second key may reach our contracts only");
  } else {
    refuseUnless(name === "update_context_rule_valid_until", "This change of an account is not paid for");
  }
  refuseUnless(await runsAccountCode(server, network, target), "This account does not run the expected code");
}

/** Per contract of ours: the calls anyone may make, and those signed by the player named first. */
const FIRST = { forAnyone: ["settle", "pay"], signed: ["bet"] };
const SECOND = { forAnyone: ["settle", "pay", "collect"], signed: ["bet", "deposit", "withdraw"] };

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
    "A new account has one fingerprint and no policy",
  );
  const signer = signers.vec![0]!;
  const parts = signer.type === "scvVec" ? (signer.vec ?? []) : [];
  const [kind, verifier, key] = parts;
  refuseUnless(
    parts.length === 3 &&
      kind?.type === "scvSymbol" &&
      kind.sym.toString() === "External" &&
      verifier?.type === "scvAddress" &&
      sameXdr(verifier.address, Address.fromString(network.webauthnVerifier).toScAddress()) &&
      key?.type === "scvBytes",
    "A new account is opened by a fingerprint",
  );
  const credentialId = key.bytes.toBytes().subarray(PUBLIC_KEY_BYTES);
  refuseUnless(
    credentialId.length > 0 && Buffer.compare(hash(credentialId), origin.fromAddress.salt.toBytes()) === 0,
    "The account's address does not match its fingerprint",
  );
  refuseUnless(auth.length === 1, "An account creation carries one signature");
}

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
