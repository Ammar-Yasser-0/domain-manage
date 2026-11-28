import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { StringDecoder } from "node:string_decoder";
import { resolve } from "node:path";
import { createPasswordHash } from "../src/server/auth.js";

async function main(): Promise<void> {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
    throw new Error("Run `npm run vault:setup` in an interactive terminal.");
  }
  const envPath = resolve(process.cwd(), ".env");
  const existing = existsSync(envPath) ? await readFile(envPath, "utf8") : "";
  if (/^\s*(VAULT_PASSWORD_HASH|VAULT_SESSION_SECRET|CREDENTIAL_ENCRYPTION_KEYS_JSON|CREDENTIAL_ENCRYPTION_ACTIVE_VERSION)\s*=/m.test(existing)) {
    throw new Error(".env already contains vault settings. Remove those entries before generating replacements.");
  }

  let password = await readHidden("Choose the vault password (12+ characters): ");
  if ([...password].length < 12 || Buffer.byteLength(password, "utf8") > 1024) {
    password = "";
    throw new Error("Use a password with at least 12 characters and no more than 1024 UTF-8 bytes.");
  }
  const confirmation = await readHidden("Confirm the vault password: ");
  if (password !== confirmation) {
    password = "";
    throw new Error("The passwords did not match. No values were written.");
  }

  const passwordHash = await createPasswordHash(password);
  password = "";
  const sessionSecret = randomBytes(32).toString("base64url");
  const encryptionKey = randomBytes(32).toString("base64url");
  const separator = existing.length === 0 || existing.endsWith("\n") ? "" : "\n";
  const additions = [
    "# DomainFlow vault settings. Keep server-only and do not commit this file.",
    "VAULT_PASSWORD_HASH=" + passwordHash,
    "VAULT_SESSION_SECRET=" + sessionSecret,
    'CREDENTIAL_ENCRYPTION_KEYS_JSON={"1":"' + encryptionKey + '"}',
    "CREDENTIAL_ENCRYPTION_ACTIVE_VERSION=1",
    "",
  ].join("\n");
  await writeFile(envPath, existing + separator + additions, { encoding: "utf8", mode: 0o600 });
  if (process.platform !== "win32") await chmod(envPath, 0o600);
  console.log("Generated vault settings in the ignored .env file. Copy them through the server environment settings interface.");
}

function readHidden(prompt: string): Promise<string> {
  return new Promise((resolvePrompt, rejectPrompt) => {
    const input = process.stdin;
    const decoder = new StringDecoder("utf8");
    let value = "";
    let settled = false;
    function cleanup(): void {
      if (settled) return;
      settled = true;
      input.off("data", onData);
      input.setRawMode(false);
      process.stdout.write("\n");
    }
    function onData(chunk: Buffer): void {
      for (const character of decoder.write(chunk)) {
        if (character === "\u0003" || character === "\u0004") {
          cleanup();
          rejectPrompt(new Error("Vault setup cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          cleanup();
          resolvePrompt(value);
          return;
        }
        if (character === "\u007f" || character === "\b") value = [...value].slice(0, -1).join("");
        else if (character >= " ") value += character;
      }
    }
    process.stdout.write(prompt);
    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
  });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Unknown setup error.";
  console.error(message);
  process.exitCode = 1;
});
