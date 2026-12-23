/**
 * The relay's rules for opening accounts: a trial account opened by the browser's key alone, a fingerprint account as
 * before, nothing else; and only a fingerprint account changes its keys at our cost.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Address, hash, Keypair, rpc, xdr } from "@stellar/stellar-sdk";
import { invocation } from "../lib/chain.js";
import type { Network } from "../lib/network.js";
import { sharedDeployer, signedTrialCreation, trialAddress, trialCreation, trialSigner } from "../lib/trial.js";
import { checkCall, Refused, SHARED_DEPLOYER, type Call } from "./guard.js";
import networkFile from "../networks/testnet.json" with { type: "json" };

const LIVE = networkFile as unknown as Network;
const KEY = new Uint8Array(32).fill(9);
const OTHER_KEY = new Uint8Array(32).fill(10);
const noServer = {} as rpc.Server;

const refused = (call: Call, server = noServer) => assert.rejects(checkCall(server, LIVE, call), Refused);

/** A creation with its parts replaced: the call the relay would be handed. */
function creationWith(change: (args: xdr.CreateContractArgsV2) => xdr.CreateContractArgsV2, auth = 1): Call {
  const args = change(trialCreation(LIVE, KEY));
  const entry = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(args),
      subInvocations: [],
    }),
  });
  return { func: xdr.HostFunction.hostFunctionTypeCreateContractV2(args), auth: Array.from({ length: auth }, () => entry) };
}

const withArgs = (args: xdr.CreateContractArgsV2, constructorArgs: xdr.ScVal[]) =>
  new xdr.CreateContractArgsV2({ contractIdPreimage: args.contractIdPreimage, executable: args.executable, constructorArgs });
const withOrigin = (args: xdr.CreateContractArgsV2, deployer: string, salt: Uint8Array) =>
  new xdr.CreateContractArgsV2({
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
      new xdr.ContractIdPreimageFromAddress({ address: Address.fromString(deployer).toScAddress(), salt }),
    ),
    executable: args.executable,
    constructorArgs: args.constructorArgs,
  });
const signer = (verifier: string, key: Uint8Array) =>
  xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("External"), Address.fromString(verifier).toScVal(), xdr.ScVal.scvBytes(key)]);

test("a trial account's creation, as the page signs it, is paid for; its address follows from its key alone", async () => {
  const call = await signedTrialCreation(LIVE, KEY, 1000);
  await checkCall(noServer, LIVE, call);
  assert.equal(SHARED_DEPLOYER, sharedDeployer.publicKey());
  assert.equal(trialAddress(LIVE, KEY), trialAddress(LIVE, Uint8Array.from(KEY)));
  assert.notEqual(trialAddress(LIVE, KEY), trialAddress(LIVE, OTHER_KEY));
  assert.match(trialAddress(LIVE, KEY), /^C[A-Z2-7]{55}$/);
  // The deployer signs this creation and nothing under it.
  const entry = call.auth[0]!;
  assert.equal(entry.credentials.type, "sorobanCredentialsAddress");
  assert.equal(entry.rootInvocation.subInvocations.length, 0);
});

test("every other shape of a trial creation is refused", async () => {
  const fingerprintVerifierWithTrialKey = creationWith((args) => withArgs(args, [xdr.ScVal.scvVec([signer(LIVE.webauthnVerifier, KEY)]), xdr.ScVal.scvMap([])]));
  const keyOf33 = new Uint8Array(33).fill(9);
  const longKey = creationWith((args) => withOrigin(withArgs(args, [xdr.ScVal.scvVec([signer(LIVE.ed25519Verifier, keyOf33)]), xdr.ScVal.scvMap([])]), SHARED_DEPLOYER, hash(keyOf33)));
  const saltOfAnotherKey = creationWith((args) => withOrigin(args, SHARED_DEPLOYER, hash(OTHER_KEY)));
  const twoSigners = creationWith((args) => withArgs(args, [xdr.ScVal.scvVec([trialSigner(LIVE, KEY), trialSigner(LIVE, OTHER_KEY)]), xdr.ScVal.scvMap([])]));
  const withPolicy = creationWith((args) =>
    withArgs(args, [
      xdr.ScVal.scvVec([trialSigner(LIVE, KEY)]),
      xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: Address.fromString(LIVE.house).toScVal(), val: xdr.ScVal.scvVoid() })]),
    ]),
  );
  const anotherVerifier = creationWith((args) => withArgs(args, [xdr.ScVal.scvVec([signer(LIVE.house, KEY)]), xdr.ScVal.scvMap([])]));
  const anotherDeployer = creationWith((args) => withOrigin(args, Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(1)).publicKey(), hash(KEY)));
  const anotherCode = creationWith(
    (args) => new xdr.CreateContractArgsV2({ contractIdPreimage: args.contractIdPreimage, executable: xdr.ContractExecutable.contractExecutableWasm(new Uint8Array(32)), constructorArgs: args.constructorArgs }),
  );
  const twoSignatures = creationWith((args) => args, 2);
  const delegated = creationWith((args) =>
    withArgs(args, [xdr.ScVal.scvVec([xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Delegated"), Address.fromString(SHARED_DEPLOYER).toScVal()])]), xdr.ScVal.scvMap([])]),
  );
  for (const call of [fingerprintVerifierWithTrialKey, longKey, saltOfAnotherKey, twoSigners, withPolicy, anotherVerifier, anotherDeployer, anotherCode, twoSignatures, delegated]) {
    await refused(call);
  }
  // The shape they all start from passes: each refusal is its change's.
  await checkCall(noServer, LIVE, creationWith((args) => args));
});

test("a fingerprint account's creation is paid for as before", async () => {
  const credentialId = new Uint8Array(16).fill(3);
  const key = new Uint8Array([...new Uint8Array(65).fill(4), ...credentialId]);
  await checkCall(
    noServer,
    LIVE,
    creationWith((args) => withOrigin(withArgs(args, [xdr.ScVal.scvVec([signer(LIVE.webauthnVerifier, key)]), xdr.ScVal.scvMap([])]), SHARED_DEPLOYER, hash(credentialId))),
  );
});

/** A stand-in RPC: the account runs the official code, and its first rule holds this signer. */
function chainWith(firstSigner: xdr.ScVal | "unreadable"): rpc.Server {
  const instance = xdr.LedgerEntryData.contractData(
    new xdr.ContractDataEntry({
      ext: xdr.ExtensionPoint.v0(),
      contract: Address.fromString(trialAddress(LIVE, KEY)).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
      val: xdr.ScVal.scvContractInstance(
        new xdr.ScContractInstance({ executable: xdr.ContractExecutable.contractExecutableWasm(Uint8Array.from(Buffer.from(LIVE.accountWasmHash, "hex"))), storage: null }),
      ),
    }),
  );
  return {
    getLedgerEntries: async () => ({ entries: [{ val: instance }], latestLedger: 1 }),
    simulateTransaction: async () =>
      firstSigner === "unreadable"
        ? { error: "HostError: Error(Contract, #3000)", latestLedger: 1, events: [], id: "1", _parsed: true }
        : {
            latestLedger: 1,
            events: [],
            id: "1",
            _parsed: true,
            transactionData: null,
            minResourceFee: "0",
            result: { auth: [], retval: xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("signers"), val: xdr.ScVal.scvVec([firstSigner]) })]) },
          },
  } as unknown as rpc.Server;
}

/** The account's own call allowing a second key on our contract, signed by the account. */
function addSecondKey(account: string): Call {
  const func = invocation(account, "add_context_rule", [
    xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("CallContract"), Address.fromString(LIVE.house).toScVal()]),
    xdr.ScVal.scvString("Nova bets"),
  ]);
  if (func.type !== "hostFunctionTypeInvokeContract") throw new Error("A contract call");
  const invoked = func.invokeContract;
  const entry = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({ address: Address.fromString(account).toScAddress(), nonce: 1n, signatureExpirationLedger: 10, signature: xdr.ScVal.scvVoid() }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invoked),
      subInvocations: [],
    }),
  });
  return { func, auth: [entry] };
}

test("only an account opened by a fingerprint allows a second key at our cost: a trial account, or an unreadable one, does not", async () => {
  const account = trialAddress(LIVE, KEY);
  const fingerprint = signer(LIVE.webauthnVerifier, new Uint8Array(81).fill(4));
  await checkCall(chainWith(fingerprint), LIVE, addSecondKey(account));
  await refused(addSecondKey(account), chainWith(trialSigner(LIVE, KEY)));
  await refused(addSecondKey(account), chainWith("unreadable"));
});
