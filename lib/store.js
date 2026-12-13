import { kv } from '@vercel/kv';

export async function getRaffle(key) {
  return await kv.get(key);
}

export async function setRaffle(key, data) {
  await kv.set(key, data, { ex: 7200 });
}

export async function deleteRaffle(key) {
  await kv.del(key);
}