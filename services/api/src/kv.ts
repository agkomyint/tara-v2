import { RedisClient } from "bun";

/** Short-lived data shared by every copy of the API: sessions cache and rate-limit counters. */
export type Kv = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<void>;
  delete(key: string): Promise<void>;
  getAndDelete(key: string): Promise<string | null>;
  /** Adds one and returns the count; the key expires `ttlSeconds` after it was first counted. */
  increment(key: string, ttlSeconds: number): Promise<number>;
};

const INCREMENT = "local n = redis.call('INCR', KEYS[1]) if n == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end return n";

export function redisKv(url: string, prefix = "tara:"): Kv & { ping(): Promise<void>; close(): void } {
  const client = new RedisClient(url);
  return {
    get: (key) => client.get(prefix + key),
    async set(key, value, ttl) {
      await client.send("SET", ttl && ttl > 0 ? [prefix + key, value, "EX", String(Math.ceil(ttl))] : [prefix + key, value]);
    },
    async delete(key) {
      await client.del(prefix + key);
    },
    getAndDelete: async (key) => (await client.send("GETDEL", [prefix + key])) as string | null,
    increment: async (key, ttl) => Number(await client.send("EVAL", [INCREMENT, "1", prefix + key, String(Math.ceil(ttl))])),
    async ping() {
      await client.send("PING", []);
    },
    close: () => client.close(),
  };
}

/** For tests only: one process, nothing survives a restart. */
export function memoryKv(): Kv {
  const items = new Map<string, { value: string; until: number }>();
  const read = (key: string) => {
    const item = items.get(key);
    if (item && item.until <= Date.now()) items.delete(key);
    return items.get(key) ?? null;
  };
  const until = (ttl?: number) => (ttl && ttl > 0 ? Date.now() + ttl * 1000 : Number.POSITIVE_INFINITY);
  return {
    get: async (key) => read(key)?.value ?? null,
    async set(key, value, ttl) {
      items.set(key, { value, until: until(ttl) });
    },
    async delete(key) {
      items.delete(key);
    },
    async getAndDelete(key) {
      const value = read(key)?.value ?? null;
      items.delete(key);
      return value;
    },
    async increment(key, ttl) {
      const item = read(key);
      const count = Number(item?.value ?? 0) + 1;
      items.set(key, { value: String(count), until: item?.until ?? until(ttl) });
      return count;
    },
  };
}
