import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Asset } from '@prisma/client';
import { config, Problem, token } from '../core.js';

function storagePath(key: string) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Problem(500, 'Invalid storage key');
  return resolve(config.STORAGE_DIR, key);
}
export async function persistAsset(buffer: Buffer) {
  if (!config.STORAGE_DIR) return { content: new Uint8Array(buffer), storageKey: null };
  const storageKey = token();
  await mkdir(config.STORAGE_DIR, { recursive: true, mode: 0o700 });
  await writeFile(storagePath(storageKey), buffer, { flag: 'wx', mode: 0o600 });
  return { content: null, storageKey };
}
export async function removeAsset(key: string | null) {
  if (key) await unlink(storagePath(key));
}
export async function assetBytes(asset: Asset) {
  if (asset.content) return Buffer.from(asset.content);
  if (config.STORAGE_DIR && asset.storageKey) return readFile(storagePath(asset.storageKey));
  throw new Problem(503, 'Attachment storage unavailable');
}
