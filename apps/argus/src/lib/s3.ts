import { S3Client } from "bun";

// Bun's native S3 client on Tara's private R2 bucket (the one Spaces uses, `SPACES_R2_*`). Everything ARGUS keeps
// is under `argus/`, so it never meets other apps' files; the keys saved in the database leave that out.
// Server-only: needs `bun --bun next`.
const client = new S3Client({
  endpoint: process.env.SPACES_R2_ACCOUNT_ID ? `https://${process.env.SPACES_R2_ACCOUNT_ID}.r2.cloudflarestorage.com` : process.env.S3_ENDPOINT,
  region: "auto",
  accessKeyId: process.env.SPACES_R2_ACCESS_KEY_ID ?? process.env.S3_ACCESS_KEY_ID,
  secretAccessKey: process.env.SPACES_R2_SECRET_ACCESS_KEY ?? process.env.S3_SECRET_ACCESS_KEY,
  bucket: process.env.SPACES_R2_BUCKET ?? process.env.S3_BUCKET,
});

const at = (key: string) => `argus/${key}`;

export const s3 = {
  file: (key: string) => client.file(at(key)),
  write: (key: string, data: Parameters<S3Client["write"]>[1], opts?: Parameters<S3Client["write"]>[2]) => client.write(at(key), data, opts),
  delete: (key: string) => client.delete(at(key)),
};

export function presignUpload(key: string, opts: { contentType?: string; expiresIn?: number } = {}) {
  return client.presign(at(key), { method: "PUT", expiresIn: opts.expiresIn ?? 300, type: opts.contentType });
}

export function presignDownload(key: string, expiresIn = 300) {
  return client.presign(at(key), { method: "GET", expiresIn });
}
