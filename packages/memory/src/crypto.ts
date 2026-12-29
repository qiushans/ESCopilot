import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

export interface TextCodec { encode(value?: string): string | null; decode(value?: string | null): string | undefined; }
export class PlainTextCodec implements TextCodec { encode(value?: string): string | null { return value ?? null; } decode(value?: string | null): string | undefined { return value ?? undefined; } }
export class AesGcmTextCodec implements TextCodec {
  private key: Buffer;
  constructor(secret: string) { this.key = normalizeKey(secret); }
  encode(value?: string): string | null {
    if (value === undefined || value === null) return null;
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
  }
  decode(value?: string | null): string | undefined {
    if (!value) return undefined;
    if (!value.startsWith("v1:")) return value;
    const [, ivB64, tagB64, dataB64] = value.split(":");
    if (!ivB64 || !tagB64 || dataB64 === undefined) throw new Error("Invalid encrypted text payload");
    const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(ivB64, "base64"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
  }
}
export function createTextCodec(secret?: string): TextCodec { return secret ? new AesGcmTextCodec(secret) : new PlainTextCodec(); }
function normalizeKey(secret: string): Buffer { const maybe = Buffer.from(secret, "base64"); if (maybe.length === 32) return maybe; return createHash("sha256").update(secret).digest(); }
