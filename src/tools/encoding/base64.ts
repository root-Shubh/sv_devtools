// Base64 encode/decode with UTF-8 text. Pure logic, no VS Code dependency.

export type CodecResult = { ok: true; text: string } | { ok: false; message: string };

const STRICT = /^[A-Za-z0-9+/]*={0,2}$/;

export function base64Encode(text: string): CodecResult {
  return { ok: true, text: Buffer.from(text, "utf8").toString("base64") };
}

// The bytes behind Base64 text or a base64 data URI, or undefined when it is neither.
export function base64Bytes(text: string): Buffer | undefined {
  // Accept a data URI, the URL-safe alphabet and whitespace/newlines from copy-paste.
  const normalized = text
    .replace(/^\s*data:[^,]{0,200};base64,/i, "")
    .replace(/\s+/g, "")
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  if (!STRICT.test(normalized) || normalized.length % 4 === 1) return undefined;
  return Buffer.from(normalized + "=".repeat((4 - (normalized.length % 4)) % 4), "base64");
}

export interface FileType {
  label: string;
  ext: string;
  image: boolean;
}

// File signatures: the offset and the bytes there, written as latin1 text.
const SIGNATURES: readonly (FileType & { at: [number, string][] })[] = [
  { label: "PNG image", ext: "png", image: true, at: [[0, "\x89PNG\r\n\x1a\n"]] },
  { label: "JPEG image", ext: "jpg", image: true, at: [[0, "\xff\xd8\xff"]] },
  { label: "GIF image", ext: "gif", image: true, at: [[0, "GIF87a"]] },
  { label: "GIF image", ext: "gif", image: true, at: [[0, "GIF89a"]] },
  {
    label: "WebP image",
    ext: "webp",
    image: true,
    at: [
      [0, "RIFF"],
      [8, "WEBP"]
    ]
  },
  {
    label: "BMP image",
    ext: "bmp",
    image: true,
    at: [
      [0, "BM"],
      [6, "\0\0\0\0"]
    ]
  },
  { label: "ICO image", ext: "ico", image: true, at: [[0, "\0\0\x01\0"]] },
  { label: "PDF document", ext: "pdf", image: false, at: [[0, "%PDF-"]] },
  { label: "ZIP archive (also docx, xlsx, jar, apk)", ext: "zip", image: false, at: [[0, "PK\x03\x04"]] },
  { label: "Gzip data", ext: "gz", image: false, at: [[0, "\x1f\x8b\x08"]] },
  {
    label: "WAV audio",
    ext: "wav",
    image: false,
    at: [
      [0, "RIFF"],
      [8, "WAVE"]
    ]
  },
  { label: "MP3 audio", ext: "mp3", image: false, at: [[0, "ID3"]] },
  { label: "MP4 media", ext: "mp4", image: false, at: [[4, "ftyp"]] }
];

export function fileTypeOf(bytes: Buffer): FileType | undefined {
  const found = SIGNATURES.find((s) =>
    s.at.every(([offset, magic]) => bytes.subarray(offset, offset + magic.length).toString("latin1") === magic)
  );
  return found && { label: found.label, ext: found.ext, image: found.image };
}

export function base64Decode(text: string): CodecResult {
  const decoded = base64Bytes(text);
  if (!decoded) return { ok: false, message: "Input is not valid Base64." };
  // Empty text is valid: it is what an empty string encodes to, so round trips work.
  if (decoded.length === 0) return { ok: true, text: "" };
  // Reject bytes that are not valid UTF-8 rather than producing replacement characters silently.
  const roundTrip = decoded.toString("utf8");
  if (roundTrip.includes("�") && !Buffer.from(roundTrip, "utf8").equals(decoded)) {
    return { ok: false, message: "Decoded bytes are not valid UTF-8 text." };
  }
  return { ok: true, text: roundTrip };
}
