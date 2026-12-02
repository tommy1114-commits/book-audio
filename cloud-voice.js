function googleLanguage(language) {
  if (/^zh-(?:(?:Hant-)?TW|Hant)$/i.test(language)) return "cmn-TW";
  if (/^zh-(?:Hant-)?(?:HK|MO)$/i.test(language)) return "yue-HK";
  if (/^zh(?:-|$)/i.test(language)) return "cmn-CN";
  return language;
}

class CloudVoiceError extends Error {
  constructor(message, retryable = false) {
    super(message);
    this.retryable = retryable;
  }
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new DOMException("Aborted", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(signal.reason || new DOMException("Aborted", "AbortError"));
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

async function singleRequest(config, payload, userSignal, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;
  const onUserAbort = () => controller.abort(userSignal.reason);
  if (userSignal) {
    if (userSignal.aborted) throw userSignal.reason || new DOMException("Aborted", "AbortError");
    userSignal.addEventListener("abort", onUserAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  let response;
  try {
    response = await fetch(config.endpoint, {
      method: "POST",
      body: JSON.stringify({ ...payload, secret: config.secret }),
      signal: controller.signal,
    });
  } catch (error) {
    if (userSignal?.aborted) throw error;
    if (timedOut) {
      throw new CloudVoiceError("連線 Apps Script 逾時，請保持螢幕開啟並再試一次。", true);
    }
    throw new CloudVoiceError("無法連線到 Apps Script（請確認網路穩定、保持畫面開啟，或檢查部署網址）。", true);
  } finally {
    clearTimeout(timer);
    userSignal?.removeEventListener("abort", onUserAbort);
  }
  if (!response.ok) {
    const retryable = response.status >= 500 || response.status === 429 || response.status === 408;
    throw new CloudVoiceError("Apps Script 暫時無法使用（HTTP " + response.status + "）。", retryable);
  }
  const data = await response.json().catch(() => null);
  if (!data?.ok || !data.result) {
    const message = data?.error || "請更新 Apps Script 並重新部署後再試。";
    const retryable = !data || /暫時無法使用|配額/.test(message);
    throw new CloudVoiceError(message, retryable);
  }
  return data.result;
}

async function cloudRequest(config, payload, userSignal, timeoutMs, retries = 2) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (userSignal?.aborted) throw userSignal.reason || new DOMException("Aborted", "AbortError");
    try {
      return await singleRequest(config, payload, userSignal, timeoutMs);
    } catch (error) {
      if (userSignal?.aborted || !error?.retryable) throw error;
      lastError = error;
      if (attempt < retries) {
        await wait(1200 * (attempt + 1), userSignal);
      }
    }
  }
  throw lastError;
}

function decodeClips(clips, expectedCount) {
  if (!Array.isArray(clips) || clips.length !== expectedCount) {
    throw new Error("Google 傳回的音檔數量不符。");
  }
  return clips.map(encoded => Uint8Array.from(atob(encoded), char => char.charCodeAt(0)).buffer);
}

export async function fetchCloudVoices(config, language) {
  return cloudRequest(config, { action: "voices", language: googleLanguage(language) }, null, 20000, 1);
}

export async function synthesizeCloudBatch(config, voice, texts, signal) {
  const send = batch => cloudRequest(config, {
    action: "synthesize",
    voice: voice.name,
    language: voice.language,
    texts: batch,
  }, signal, 60000, 2);
  try {
    return decodeClips(await send(texts), texts.length);
  } catch (error) {
    if (signal?.aborted || !error?.retryable || texts.length <= 1) throw error;
    const buffers = [];
    for (const text of texts) {
      const [clip] = decodeClips(await send([text]), 1);
      buffers.push(clip);
    }
    return buffers;
  }
}
