import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";

/** Keys live here, never in the repository. */
export const novaHome = join(homedir(), ".config", "nova");
export const operatorKeyFile = join(novaHome, "operator.json");

export function readKey(file: string): Keypair {
  return Keypair.fromSecret((JSON.parse(readFileSync(file, "utf8")) as { secret: string }).secret);
}
