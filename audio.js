const MODEL_VERSION = "0.9.1";
const MAX_SECONDS = 80 * 60;
const MODEL = "ayousanz/piper-plus-tsukuyomi-chan";
const SUPPORTED_LANGUAGES = new Set(["zh", "en", "ja", "ko", "es", "fr", "pt", "sv"]);
let engine;

async function getEngine(status) {
  if (!engine) {
    engine = (async () => {
      const [{ PiperPlus }, ort] = await Promise.all([import("piper-plus"), import("onnxruntime-web")]);
      ort.env.wasm.numThreads = 1;
      return PiperPlus.initialize({ model: MODEL, ort, onProgress: update => {
        const percent = Number.isFinite(update.progress) ? " " + Math.round(update.progress * 100) + "%" : "";
        status("正在下載或載入聲音模型" + percent);
      } });
    })().catch(error => {
      engine = undefined;
      throw error;
    });
  }
  return engine;
}

export function trackVersion() {
  return MODEL_VERSION;
}

export function trackPosition(track, seconds) {
  let lo = 0;
  let hi = track.cues.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (track.cues[mid].seconds <= seconds) lo = mid;
    else hi = mid - 1;
  }
  const cue = track.cues[lo];
  return { section: cue.section, chunk: cue.chunk, fraction: Math.min(.999, Math.max(0, (seconds - cue.seconds) / cue.duration)) };
}

export function trackTime(track, position) {
  const cue = track.cues.find(entry => entry.section === position.section && entry.chunk === position.chunk);
  return cue ? cue.seconds + position.fraction * cue.duration : null;
}

function audioBlob(parts, sampleRate, sampleCount) {
  const header = new DataView(new ArrayBuffer(44));
  header.setUint32(0, 0x52494646);
  header.setUint32(4, 36 + sampleCount * 2, true);
  header.setUint32(8, 0x57415645);
  header.setUint32(12, 0x666d7420);
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, sampleRate, true);
  header.setUint32(28, sampleRate * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(36, 0x64617461);
  header.setUint32(40, sampleCount * 2, true);
  return new Blob([header.buffer, ...parts], { type: "audio/wav" });
}

export async function renderTrack(book, start, minutes, signal, status) {
  const tts = await getEngine(status);
  const language = book.language.split("-")[0];
  const options = SUPPORTED_LANGUAGES.has(language) ? { language } : {};
  let section = start.section;
  let chunk = start.chunk;
  let sampleRate;
  let sampleCount = 0;
  const parts = [];
  const cues = [];
  let seconds = 0;
  while (section < book.sections.length && seconds < Math.min(MAX_SECONDS, minutes * 60)) {
    signal.throwIfAborted();
    const text = book.sections[section].chunks[chunk];
    const result = await tts.synthesize(text, options);
    signal.throwIfAborted();
    const wav = result.toWav();
    const rate = new DataView(wav).getUint32(24, true);
    const count = (wav.byteLength - 44) / 2;
    sampleRate ??= rate;
    if (sampleRate !== rate || count <= 0) throw new Error("聲音模型傳回了無法使用的音訊。");
    const duration = count / rate + .16;
    cues.push({ section, chunk, seconds, duration });
    const gap = Math.round(rate * .16);
    parts.push(new Uint8Array(wav, 44), new Uint8Array(gap * 2));
    sampleCount += count + gap;
    seconds = sampleCount / rate;
    status("已生成 " + Math.floor(seconds / 60) + " 分 " + Math.floor(seconds % 60) + " 秒音訊");
    chunk++;
    if (chunk === book.sections[section].chunks.length) {
      section++;
      chunk = 0;
    }
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  return { id: book.id, version: MODEL_VERSION, cues, blob: audioBlob(parts, sampleRate, sampleCount), next: { section, chunk, fraction: 0 } };
}
