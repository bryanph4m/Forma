// Web Crypto helpers shared by Convex functions, the app and tests.

const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const randomHex = (bytes = 32) =>
  [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function sha256Hex(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const aesKey = (rawKey: string) =>
  crypto.subtle.importKey("raw", unb64(rawKey), "AES-GCM", false, ["encrypt", "decrypt"]);

/** AES-256-GCM. Output is "iv.ciphertext", both base64. */
export async function encrypt(plain: string, rawKey: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(rawKey), new TextEncoder().encode(plain));
  return `${b64(iv)}.${b64(ct)}`;
}

export async function decrypt(blob: string, rawKey: string) {
  const [iv, ct] = blob.split(".").map(unb64);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await aesKey(rawKey), ct);
  return new TextDecoder().decode(pt);
}
