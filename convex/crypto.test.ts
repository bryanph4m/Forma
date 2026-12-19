import { expect, test } from "vitest";
import { decrypt, encrypt, randomHex, sha256Hex } from "./crypto";

const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));

test("token encryption round-trips and never stores plaintext", async () => {
  const blob = await encrypt("refresh-token-123", key);
  expect(blob).not.toContain("refresh-token-123");
  expect(await decrypt(blob, key)).toBe("refresh-token-123");
  expect(await encrypt("refresh-token-123", key)).not.toBe(blob); // fresh IV each time
});

test("decrypt fails with the wrong key", async () => {
  const other = btoa(String.fromCharCode(...new Uint8Array(32)));
  await expect(decrypt(await encrypt("x", key), other)).rejects.toThrow();
});

test("session hashes match what the server checks", async () => {
  expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  expect(randomHex()).toMatch(/^[0-9a-f]{64}$/);
});
