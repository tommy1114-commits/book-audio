function googleLanguage(language) {
  if (/^zh-(?:(?:Hant-)?TW|Hant)$/i.test(language)) return "cmn-TW";
  if (/^zh-(?:Hant-)?(?:HK|MO)$/i.test(language)) return "yue-HK";
  if (/^zh(?:-|$)/i.test(language)) return "cmn-CN";
  return language;
}

async function cloudRequest(config, payload, signal) {
  let response;
  try {
    response = await fetch(config.endpoint, {
      method: "POST",
      body: JSON.stringify({ ...payload, secret: config.secret }),
      signal,
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error("無法連線到 Apps Script。請確認部署網址。");
  }
  if (!response.ok) throw new Error("Apps Script 暫時無法使用。");
  const data = await response.json().catch(() => null);
  if (!data?.ok || !data.result) {
    throw new Error(data?.error || "請更新 Apps Script 並重新部署後再試。");
  }
  return data.result;
}

export async function fetchCloudVoices(config, language) {
  return cloudRequest(config, { action: "voices", language: googleLanguage(language) }, AbortSignal.timeout(20000));
}

export async function synthesizeCloudBatch(config, voice, texts, signal) {
  const clips = await cloudRequest(config, {
    action: "synthesize",
    voice: voice.name,
    language: voice.language,
    texts,
  }, AbortSignal.any([signal, AbortSignal.timeout(60000)]));
  if (!Array.isArray(clips) || clips.length !== texts.length) throw new Error("Google 傳回的音檔數量不符。");
  return clips.map(encoded => Uint8Array.from(atob(encoded), char => char.charCodeAt(0)).buffer);
}

export function analyzeProductionBatch(config, genre, units, roles, scene, signal) {
  return cloudRequest(config, { action: "productionAnalyze", genre, units, roles, scene },
    AbortSignal.any([signal, AbortSignal.timeout(90000)]));
}

export async function synthesizeProductionBatch(config, language, genre, lines, signal) {
  const clips = await cloudRequest(config, { action: "productionSpeak", genre, language: googleLanguage(language), lines },
    AbortSignal.any([signal, AbortSignal.timeout(90000)]));
  if (!Array.isArray(clips) || clips.length !== lines.length) throw new Error("Gemini 傳回的音檔數量不符。");
  return clips.map(encoded => Uint8Array.from(atob(encoded), char => char.charCodeAt(0)).buffer);
}
