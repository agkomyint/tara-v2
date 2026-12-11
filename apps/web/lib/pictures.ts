import { api } from "@/lib/api";

/** A picture waiting to go with a message: a small data URL, kept in this browser until it is sent. */
export type Picture = { id: string; url: string; name: string };

export const PICTURE_TYPES = "image/png,image/jpeg,image/webp,image/gif";
export const MAX_PICTURES = 4;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** One picture on its own. */
const PICTURE_CHARS = 300_000;
/** All of one message's pictures. The core keeps 600,000 characters of history, so a follow-up still sees them. */
const MESSAGE_CHARS = 480_000;
const LONGEST_SIDE = 1568;

export const pictureBudget = (count: number) => Math.min(PICTURE_CHARS, Math.floor(MESSAGE_CHARS / Math.max(1, count)));

export function sizeWithin(width: number, height: number, longest: number) {
  const scale = Math.min(1, longest / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const asDataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as string);
  reader.onerror = () => reject(new Error("That picture could not be read."));
  reader.readAsDataURL(blob);
});

/** The picture as a data URL of at most `maxChars`: left alone when small enough, else redrawn as a smaller JPEG. */
export async function shrink(source: Blob, maxChars = PICTURE_CHARS) {
  if (!PICTURE_TYPES.split(",").includes(source.type)) throw new Error("Add a JPEG, PNG, WebP or GIF picture.");
  if (source.size > MAX_FILE_BYTES) throw new Error("That picture is over 20 MB.");
  if (source.size * 1.4 <= maxChars) return asDataUrl(source);
  const bitmap = await createImageBitmap(source).catch(() => {
    throw new Error("That picture could not be read.");
  });
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  try {
    for (let longest = LONGEST_SIDE; context && longest >= 200; longest = Math.round(longest * 0.75)) {
      const size = sizeWithin(bitmap.width, bitmap.height, longest);
      canvas.width = size.width;
      canvas.height = size.height;
      // JPEG has no see-through parts; they would turn black.
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, size.width, size.height);
      context.drawImage(bitmap, 0, 0, size.width, size.height);
      for (const quality of [0.85, 0.7]) {
        const url = canvas.toDataURL("image/jpeg", quality);
        if (url.length <= maxChars) return url;
      }
    }
  } finally {
    bitmap.close();
  }
  throw new Error("That picture could not be made small enough.");
}

export async function toPicture(file: Blob, name = "Picture"): Promise<Picture> {
  return { id: crypto.randomUUID(), url: await shrink(file), name };
}

/** A centred square of the picture, 512 pixels at most, as a JPEG small enough to upload as a profile picture. */
export async function squareAvatar(file: Blob): Promise<Blob> {
  if (file.size > MAX_FILE_BYTES) throw new Error("That picture is too large.");
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("That picture could not be read."); });
  const side = Math.min(bitmap.width, bitmap.height);
  const out = Math.min(512, side);
  const canvas = document.createElement("canvas");
  canvas.width = out;
  canvas.height = out;
  canvas.getContext("2d")!.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, out, out);
  bitmap.close();
  for (const quality of [0.9, 0.75, 0.6]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
    if (blob && blob.size <= 1024 * 1024) return blob;
  }
  throw new Error("That picture could not be made small enough.");
}

export const dataBlob = async (url: string) => (await fetch(url)).blob();

/** Uploads one picture of a message: the stored key to show it again, and the data the model reads. */
export async function uploadPicture(url: string, maxChars: number) {
  const small = url.length <= maxChars ? url : await shrink(await dataBlob(url), maxChars);
  return { key: await api.uploads.add(await dataBlob(small)), url: small };
}

/** Where a message's picture is read from: still in the browser, or stored. */
export const pictureSrc = (value: string) => (value.startsWith("data:") ? value : api.uploads.url(value));
