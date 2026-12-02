const ENC_PREFIX = "AREUM_V3_ENC:";

async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMat = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: 120000, hash: "SHA-256" },
    keyMat,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

function toB64(bytes: Uint8Array): string {
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}

function fromB64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function encryptBackup(payload: unknown, password: string): Promise<string> {
  if (!password || password.length < 4) throw new Error("암호는 4자 이상 입력해 주세요.");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);
  const plain = new TextEncoder().encode(JSON.stringify(payload));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain));
  return ENC_PREFIX + JSON.stringify({ v: 1, salt: toB64(salt), iv: toB64(iv), data: toB64(cipher) });
}

export async function decryptBackup<T = unknown>(content: string, password: string): Promise<T> {
  if (!content.startsWith(ENC_PREFIX)) throw new Error("올바른 아름다운 세상 암호화 백업 파일이 아닙니다.");
  const env = JSON.parse(content.slice(ENC_PREFIX.length));
  const salt = fromB64(env.salt);
  const iv = fromB64(env.iv);
  const data = fromB64(env.data);
  const key = await deriveKey(password, salt);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, data as BufferSource);
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}
