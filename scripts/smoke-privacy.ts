import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MemoryStore } from "@escopilot/memory";
import { memoryCredential, readProtectedSettings, type Vault } from "../apps/desktop/src/main/privacy";

// Simulate a Windows account that only recognizes its own protected blobs.
const blobs: string[] = [];
const vault: Vault = {
  isEncryptionAvailable: () => true,
  encryptString: text => Buffer.from(String(blobs.push(text))),
  decryptString: value => blobs[Number(value.toString()) - 1] ?? ""
};
const dir = mkdtempSync(join(tmpdir(), "escopilot-privacy-"));
try {
  const dbPath = join(dir, "example.db");
  assert.throws(() => memoryCredential(vault, dbPath, "", true));
  assert.throws(() => memoryCredential({ ...vault, isEncryptionAvailable: () => false }, dbPath));
  const first = memoryCredential(vault, dbPath);
  first.persist!();
  assert.throws(() => first.persist!());
  assert(!readFileSync(dbPath + ".key","utf8").includes(first.secret));
  assert.equal(memoryCredential(vault, dbPath, "manual").secret, "manual");
  const db = new MemoryStore({ dbPath, encryptionSecret: first.secret });
  const session = db.createSession({ mode:"general", title:"Sample" });
  const text = "Synthetic confidential meeting statement";
  db.addTranscript({sessionId:session.id, speaker:"remote", source:"manual", language:"en", text});
  db.close();
  assert(!readFileSync(dbPath).includes(text));
  const reopened = new MemoryStore({ dbPath, encryptionSecret: memoryCredential(vault, dbPath, "", true).secret });
  reopened.assertCanDecrypt();
  reopened.close();
  const wrong = new MemoryStore({ dbPath, encryptionSecret:"unrelated" });
  assert.throws(() => wrong.assertCanDecrypt());
  wrong.close();
  const file = join(dir, "settings.json");
  const legacy = { groqAsr:{ apiKey:"synthetic-value" } };
  writeFileSync(file, JSON.stringify(legacy));
  assert.deepEqual(readProtectedSettings(vault,file),legacy);
  assert(!readFileSync(file,"utf8").includes(legacy.groqAsr.apiKey));
  assert.deepEqual(readProtectedSettings(vault,file),legacy);
  blobs.length = 0;
  assert.throws(() => memoryCredential(vault,dbPath));
  assert.throws(() => readProtectedSettings(vault,file));
  console.log("PASS: protected settings, auto key, encrypted SQLite, recovery and wrong-account handling");
} finally {
  rmSync(dir, {recursive:true,force:true});
}
