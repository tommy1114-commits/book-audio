export const EPUB_SYNC_LIMIT = 10 * 1024 * 1024;

export async function libraryRequest(config, action, payload = {}, keepalive = false) {
  const response = await fetch(config.endpoint, {
    method: "POST",
    keepalive,
    body: JSON.stringify({ ...payload, action, secret: config.secret }),
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw new Error("無法連線到 EPUB 同步服務。");
  const result = await response.json().catch(() => null);
  if (!result?.ok) {
    if (result?.error === "進度格式或裝置時間有誤。" || result?.error === "請求格式錯誤。") {
      throw new Error("請將 Apps Script 重新部署為支援 EPUB 同步的版本。");
    }
    throw new Error(result?.error || "無法讀取 EPUB 同步服務的回應。");
  }
  return result;
}

export async function encodeEpub(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 16384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  }
  return btoa(binary);
}

export function decodeEpub(id, content) {
  if (typeof content !== "string" || content.length > Math.ceil(EPUB_SYNC_LIMIT / 3) * 4) {
    throw new Error("同步的 EPUB 超過大小上限或內容無效。");
  }
  const bytes = Uint8Array.from(atob(content), char => char.charCodeAt(0));
  return new File([bytes], id + ".epub", { type: "application/epub+zip" });
}

const AUDIO_PART_SIZE = 8 * 1024 * 1024;
export const AUDIO_UPLOAD_LIMIT = AUDIO_PART_SIZE * 64;
const IMPORT_AUDIO_TYPES = {
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac",
  ogg: "audio/ogg", opus: "audio/ogg", flac: "audio/flac", webm: "audio/webm",
};

export function importedAudioType(name) {
  const extension = typeof name === "string" && /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase();
  return Object.hasOwn(IMPORT_AUDIO_TYPES, extension) ? IMPORT_AUDIO_TYPES[extension] : undefined;
}

export async function uploadAudio(config, { blob, id, bookId, ...metadata }) {
  const parts = Math.ceil(blob.size / AUDIO_PART_SIZE);
  if (!parts || parts > 64) throw new Error("音檔超過同步上限。");
  for (let index = 0; index < parts; index++) {
    const begin = index * AUDIO_PART_SIZE;
    const content = await encodeEpub(blob.slice(begin, begin + AUDIO_PART_SIZE));
    await libraryRequest(config, "audioPut", { bookId, id, index, content });
  }
  await libraryRequest(config, "audioCommit", { bookId, id, parts, metadata });
}

export async function downloadAudio(config, bookId, { id, parts, metadata }) {
  const chunks = [];
  for (let index = 0; index < parts; index++) {
    const { content } = await libraryRequest(config, "audioGet", { bookId, id, index });
    chunks.push(decodeEpub(id, content));
  }
  const type = metadata.importedAudio ? importedAudioType(metadata.importedAudio.name) : undefined;
  return { ...metadata, bookId, id, blob: new Blob(chunks, { type: type || "audio/wav" }) };
}
