// Browser equivalents for the two node:crypto functions the original Harness imports.
import { sha256 } from './vendor/noble-hashes-2.0.1/sha2.js';
import { bytesToHex } from './vendor/noble-hashes-2.0.1/utils.js';

export function createHash(algorithm) {
  if (algorithm !== 'sha256') throw new Error('Unsupported hash algorithm');
  const hash = sha256.create();
  return {
    update(input) { hash.update(new TextEncoder().encode(input)); return this; },
    digest(encoding) {
      if (encoding !== 'hex') throw new Error('Unsupported hash encoding');
      return bytesToHex(hash.digest());
    },
  };
}

export function randomUUID() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytesToHex(bytes);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
