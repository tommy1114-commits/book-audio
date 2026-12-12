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

function readPcm(wav) {
  const view = new DataView(wav);
  if (wav.byteLength < 44 || view.getUint32(0) !== 0x52494646 || view.getUint32(8) !== 0x57415645) {
    throw new Error("語音服務傳回的檔案不是 WAV。");
  }
  let rate;
  for (let offset = 12; offset + 8 <= wav.byteLength;) {
    const type = view.getUint32(offset);
    const size = view.getUint32(offset + 4, true);
    const data = offset + 8;
    if (data + size > wav.byteLength) break;
    if (type === 0x666d7420 && size >= 16) {
      if (view.getUint16(data, true) !== 1 || view.getUint16(data + 2, true) !== 1 ||
          view.getUint16(data + 14, true) !== 16) break;
      rate = view.getUint32(data + 4, true);
    } else if (type === 0x64617461 && rate && size > 0 && size % 2 === 0) {
      return { rate, pcm: new Uint8Array(wav, data, size) };
    }
    offset = data + size + (size % 2);
  }
  throw new Error("語音服務傳回了無法使用的音訊。");
}

export async function renderTrack(book, start, minutes, signal, status, voice, end) {
  const tts = voice ? null : await getEngine(status);
  const language = book.language.split("-")[0];
  const options = SUPPORTED_LANGUAGES.has(language) ? { language } : {};
  let section = start.section;
  let chunk = start.chunk;
  let sampleRate;
  let sampleCount = 0;
  const parts = [];
  const cues = [];
  let seconds = 0;
  const hasText = () => section < book.sections.length && (!end || section < end.section ||
    (section === end.section && chunk < end.chunk));
  while (hasText() && (end || seconds < Math.min(MAX_SECONDS, minutes * 60))) {
    signal.throwIfAborted();
    const batch = [];
    const batchSize = voice ? 4 : 1;
    while (batch.length < batchSize && hasText()) {
      const chunks = book.sections[section].chunks;
      batch.push({ section, chunk, text: chunks[chunk] });
      chunk++;
      if (chunk === chunks.length) {
        section++;
        chunk = 0;
      }
    }
    if (voice && !seconds) status("正在用 Google 聲音生成音檔…");
    const wavs = voice ? await voice.batch(batch.map(cue => cue.text), signal, batch)
      : [(await tts.synthesize(batch[0].text, options)).toWav()];
    signal.throwIfAborted();
    wavs.forEach((wav, index) => {
      const startTime = seconds;
      const utterances = Array.isArray(wav) ? wav : [wav];
      for (const [line, utterance] of utterances.entries()) {
        const { rate, pcm } = readPcm(utterance);
        sampleRate ??= rate;
        if (sampleRate !== rate) throw new Error("語音服務傳回了不同取樣率的音訊。");
        const gap = Math.round(rate * (line === utterances.length - 1 ? .16 : .08));
        sampleCount += pcm.byteLength / 2 + gap;
        if (sampleCount > 0x7fffffe0) throw new Error("音檔太長，請增加分集數後重試。");
        parts.push(pcm, new Uint8Array(gap * 2));
        seconds = sampleCount / rate;
      }
      cues.push({ section: batch[index].section, chunk: batch[index].chunk, seconds: startTime, duration: seconds - startTime });
    });
    status("已生成 " + Math.floor(seconds / 60) + " 分 " + Math.floor(seconds % 60) + " 秒音訊");
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  return { id: book.id, version: MODEL_VERSION, voice: voice?.name, cues, blob: audioBlob(parts, sampleRate, sampleCount), next: { section, chunk, fraction: 0 } };
}
