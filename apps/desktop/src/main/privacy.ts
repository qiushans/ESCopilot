import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { UserSettingsOverrides } from "@escopilot/shared";

export interface Vault {
  isEncryptionAvailable(): boolean;
  encryptString(text: string): Buffer;
  decryptString(value: Buffer): string;
}

const prefix = "win:v1:";
function seal(vault: Vault, value: string) {
  if (!vault.isEncryptionAvailable()) throw Error("Windows credential protection unavailable.");
  return prefix + vault.encryptString(value).toString("base64");
}
function open(vault: Vault, value: string) {
  if (!vault.isEncryptionAvailable() || !value.startsWith(prefix)) throw Error("Invalid protected credential.");
  const result = vault.decryptString(Buffer.from(value.slice(prefix.length), "base64"));
  if (!result.trim()) throw Error("Protected credential is empty.");
  return result;
}

// Never save a replacement key until the existing database has passed its decryption check.
export function memoryCredential(vault: Vault, dbPath: string, configured?: string, recovery = false) {
  const file = dbPath + ".key";
  if (configured?.trim()) return { secret: configured };
  if (existsSync(file)) return { secret: open(vault, readFileSync(file, "utf8")) };
  if (recovery) throw Error("Restore the original Windows key file or ESCOPILOT_MEMORY_KEY.");
  const secret = randomBytes(32).toString("base64");
  const encrypted = seal(vault, secret);
  return { secret, persist: () => writeFileSync(file, encrypted, { flag: "wx", mode: 0o600 }) };
}

export function saveProtectedSettings(vault: Vault, file: string, settings: UserSettingsOverrides) {
  const json = JSON.stringify(settings, (key, value) =>
    key === "apiKey" && value ? seal(vault, value) : value, 2);
  const tmp = file + "." + randomUUID() + ".tmp";
  writeFileSync(tmp, json, { flag: "wx", mode: 0o600 });
  renameSync(tmp, file);
}

export function readProtectedSettings(vault: Vault, file: string): UserSettingsOverrides {
  if (!existsSync(file)) return {};
  let migrate = false;
  const settings = JSON.parse(readFileSync(file, "utf8"), (key, value) => {
    if (key !== "apiKey" || !value) return value;
    if (typeof value !== "string") throw Error("Invalid provider credential.");
    if (value.startsWith(prefix)) return open(vault, value);
    migrate = true;
    return value;
  });
  if (migrate) saveProtectedSettings(vault, file, settings);
  return settings;
}
