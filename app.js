import { readEpub } from "./epub.js";
import { EPUB_SYNC_LIMIT, libraryRequest, encodeEpub, decodeEpub, uploadAudio, downloadAudio } from "./library-sync.js";
import { readLocal, storeRequest } from "./storage.js";
import { renderTrack, trackPosition, trackVersion } from "./audio.js";
import { fetchCloudVoices, synthesizeCloudBatch } from "./cloud-voice.js";

const $ = id => document.getElementById(id);
const audio = $("audio");
const voicePreview = $("voicePreview");
const trackSeek = $("trackSeek");
const speech = window.speechSynthesis;
const positions = readLocal("positions", {});
const voices = [];
let config = readLocal("sync", {});
let books = [];
let libraryReady = false;
let libraryQueue = Promise.resolve();
let librarySyncing = false;
let audioSyncQueue = Promise.resolve();
let syncingAudioEntry;
let uploadingAudio = false;
let screenWakeLock;
let requestingWakeLock = false;
let pollingProgress = false;
const PROGRESS_INTERVAL = 5000;
let lastPushedTrackSecond = 0;
let book;
let position;
let speaking = false;
let speechRun = 0;
let track;
let tracks = new Map();
let audioActive = false;
let awaitingTrackResume = false;
let lastStoredTrackSecond = -1;
let objectUrl;
let generation;
let syncTimer;
let lastSavedSecond = 0;
let shownSection;
let highlightedText;
let cloudVoices = [];
let previewRequest;
let previewUrl;

const newPosition = () => ({ section: 0, chunk: 0, fraction: 0, updatedAt: 0 });
const samePlace = (a, b) => a.section === b.section && a.chunk === b.chunk && Math.abs(a.fraction - b.fraction) < .001;
const set = (id, text) => { $(id).textContent = text; };
const chunkText = () => book.sections[position.section].chunks[position.chunk];

function library() {
  const entries = books.map(entry => {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = entry.title;
    button.setAttribute("aria-current", String(entry.id === book?.id));
    button.onclick = () => void openBook(entry);
    li.append(button);
    return li;
  });
  $("books").replaceChildren(...entries);
}

function display() {
  $("chapter").value = position.section;
  const section = book.sections[position.section];
  const text = $("chapterText");
  if (shownSection !== section) {
    const content = document.createDocumentFragment();
    section.chunks.forEach((chunk, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = chunk;
      button.onclick = () => jump({ section: position.section, chunk: index, fraction: 0 }, true);
      content.append(button);
    });
    text.replaceChildren(content);
    text.scrollTop = 0;
    shownSection = section;
    highlightedText = undefined;
    if (position.chunk) text.scrollTop = text.children[position.chunk].offsetTop - text.offsetTop;
  }
  const current = text.children[position.chunk];
  if (highlightedText !== current) {
    highlightedText?.removeAttribute("aria-current");
    current.setAttribute("aria-current", "true");
    highlightedText = current;
    set("position", "第 " + (position.chunk + 1) + " 段，共 " + section.chunks.length + " 段");
  }
  set("play", speaking ? "暫停朗讀" : "開始朗讀");
  $("previous").disabled = !position.section && !position.chunk;
  $("next").disabled = !neighbor(1);
}

function neighbor(direction) {
  let section = position.section;
  let chunk = position.chunk + direction;
  if (chunk < 0 && section > 0) chunk = book.sections[--section].chunks.length - 1;
  if (chunk >= book.sections[section].chunks.length) {
    section++;
    chunk = 0;
  }
  return chunk < 0 || section >= book.sections.length ? null : { section, chunk, fraction: 0 };
}

function remember(next, immediate = false) {
  if (samePlace(position, next)) return;
  position = { ...next, updatedAt: Math.max(Date.now(), position.updatedAt + 1) };
  positions[book.id] = position;
  localStorage.setItem("positions", JSON.stringify(positions));
  display();
  if (immediate) void syncBook(book);
  else if (!syncTimer && config.endpoint) {
    syncTimer = setTimeout(() => {
      syncTimer = undefined;
      if (book) void syncBook(book);
    }, PROGRESS_INTERVAL);
  }
}

function validPosition(entry, candidate) {
  return Number.isInteger(candidate?.section) && Number.isInteger(candidate.chunk) &&
    Boolean(entry.sections[candidate.section]?.chunks[candidate.chunk]) &&
    Number.isFinite(candidate.fraction) && candidate.fraction >= 0 && candidate.fraction < 1 &&
    Number.isFinite(candidate.updatedAt);
}

let syncQueue = Promise.resolve();
function syncBook(entry, manual = false) {
  if (!config.endpoint) {
    if (manual) set("syncStatus", "請先完成同步設定。");
    return Promise.resolve();
  }
  const credentials = config;
  const operation = async () => {
    if (credentials !== config) return;
    try {
      const local = positions[entry.id];
      const response = await fetch(credentials.endpoint, {
        method: "POST",
        body: JSON.stringify({ secret: credentials.secret, id: entry.id, position: local }),
        signal: AbortSignal.timeout(12000),
        keepalive: true,
      });
      if (!response.ok) throw new Error("同步服務暫時無法連線。");
      const data = await response.json();
      if (!data.ok) throw new Error(data.error || "試算表同步失敗。");
      if (credentials !== config) return;
      const remote = data.position;
      if (validPosition(entry, remote) && remote.updatedAt > (positions[entry.id]?.updatedAt || 0)) {
        if (book?.id === entry.id && (speaking || !audio.paused || generation)) {
          set("syncStatus", "另一台裝置有較新的進度。暫停後可同步這本書。");
          return;
        }
        positions[entry.id] = remote;
        localStorage.setItem("positions", JSON.stringify(positions));
        if (book?.id === entry.id) {
          position = remote;
          display();
        }
      }
      if (book?.id === entry.id) set("syncStatus", "已同步 " + new Date().toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" }));
    } catch (error) {
      if (credentials === config && book?.id === entry.id) set("syncStatus", "同步未完成，進度已留在本機。 " + error.message);
    }
  };
  syncQueue = syncQueue.then(operation, operation);
  return syncQueue;
}

function stopSpeech() {
  speaking = false;
  speechRun++;
  speech?.cancel();
  if (book) display();
}

function speak() {
  if (!speech) {
    set("playStatus", "這個瀏覽器沒有即時朗讀功能。你可以使用鎖屏播放來生成音檔。");
    return;
  }
  clearVoicePreview();
  pauseAudio();
  speaking = true;
  set("playStatus", "");
  display();
  const currentRun = ++speechRun;
  const text = chunkText();
  const start = Math.min(text.length - 1, Math.floor(text.length * position.fraction));
  const utterance = new SpeechSynthesisUtterance(text.slice(start));
  const voice = voices.find(item => item.voiceURI === $("voice").value);
  utterance.lang = voice?.lang || book.language;
  if (voice) utterance.voice = voice;
  utterance.rate = Number($("rate").value);
  utterance.onboundary = event => {
    if (currentRun === speechRun && Number.isFinite(event.charIndex)) {
      const boundary = start + event.charIndex;
      remember({ section: position.section, chunk: position.chunk, fraction: Math.min(.999, boundary / text.length) });
    }
  };
  utterance.onend = () => {
    if (currentRun !== speechRun) return;
    const next = neighbor(1);
    if (next) {
      remember(next);
      speak();
    } else {
      remember({ ...position, fraction: .999 }, true);
      stopSpeech();
      set("playStatus", "已讀完這本書。");
    }
  };
  utterance.onerror = event => {
    if (currentRun !== speechRun) return;
    stopSpeech();
    set("playStatus", "無法播放這個聲音。請更換聲音或生成音檔。 " + event.error);
  };
  speech.speak(utterance);
}

function populateVoices() {
  const selected = $("voice").value;
  voices.splice(0, voices.length, ...(speech?.getVoices() || []));
  $("voice").replaceChildren(new Option("自動", ""), ...voices.map(voice => new Option(voice.name + " · " + voice.lang, voice.voiceURI)));
  if (voices.some(voice => voice.voiceURI === selected)) $("voice").value = selected;
}

function pauseAudio() {
  if (audioActive && !audio.paused) {
    saveAudio(true);
    publishTrackPosition(audio.currentTime, true);
  }
  audioActive = false;
  audio.pause();
}

function releaseTrack() {
  saveTrackProgress(true);
  pauseAudio();
  track = undefined;
  audio.removeAttribute("src");
  audio.load();
  $("savedAudio").hidden = true;
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = undefined;
}

function describeTrack(prepared) {
  const first = prepared.cues[0];
  const last = prepared.cues.at(-1);
  const location = cue => book.sections[cue.section].title + " · 第 " + (cue.chunk + 1) + " 段";
  const range = first === last ? location(first) : location(first) + " ～ " + location(last);
  const seconds = Math.round(last.seconds + last.duration);
  const duration = Math.floor(seconds / 60) + " 分 " + (seconds % 60) + " 秒";
  const voice = prepared.voice ? "Google · " + prepared.voice : "裝置語音";
  return range + " · " + duration + " · " + voice;
}

function attachTrack(prepared) {
  releaseTrack();
  track = prepared;
  awaitingTrackResume = true;
  lastStoredTrackSecond = -1;
  saveAudioPreference("selectedTrack:" + book.id, track.id);
  lastSavedSecond = 0;
  objectUrl = URL.createObjectURL(track.blob);
  audio.src = objectUrl;
  applyTrackSpeed();
  set("trackStatus", "");
  lastPushedTrackSecond = audio.currentTime || 0;
  updateTrackControls();
  $("savedTracks").value = track.id;
  set("trackDetails", describeTrack(track));
  $("savedAudio").hidden = false;
}

function showTracks() {
  const available = [...tracks.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  $("savedTracks").replaceChildren(...available.map(prepared => {
    const date = prepared.createdAt ? new Date(prepared.createdAt).toLocaleString("zh-TW") + " · " : "";
    const first = prepared.cues[0];
    return new Option(date + "第 " + (first.section + 1) + " 章 · 第 " + (first.chunk + 1) + " 段起", prepared.id);
  }));
  if (track) $("savedTracks").value = track.id;
  else if (available.length) {
    const selected = tracks.get(readLocal("selectedTrack:" + book.id, ""));
    attachTrack(selected || available[0]);
  }
}

$("savedTracks").onchange = () => attachTrack(tracks.get($("savedTracks").value));

async function openBook(entry) {
  if (book?.id === entry.id) return;
  if (book) {
    stopSpeech();
    void syncBook(book);
  }
  generation?.abort();
  releaseTrack();
  tracks = new Map();
  book = entry;
  position = validPosition(entry, positions[entry.id]) ? positions[entry.id] : newPosition();
  localStorage.setItem("selected", entry.id);
  $("empty").hidden = true;
  $("reader").hidden = false;
  set("title", entry.title);
  set("author", entry.author);
  clearCloudVoices();
  for (const id of ["playStatus", "syncStatus", "audioStatus"]) set(id, "");
  showTrackSyncStatus("");
  $("chapter").replaceChildren(...entry.sections.map((section, index) => new Option(section.title, index)));
  display();
  library();
  void syncBook(entry);
  try {
    const [legacy, cached] = await Promise.all([
      storeRequest("audio", "get", entry.id),
      storeRequest("audio", "getBookAudio", entry.id),
    ]);
    if (book !== entry) return;
    for (const prepared of [legacy, ...cached]) {
      if (prepared?.version === trackVersion() && !tracks.has(prepared.id)) tracks.set(prepared.id, prepared);
    }
    showTracks();
    void syncAudio(entry);
  } catch {
    if (book === entry && !track && !generation) set("audioStatus", "無法讀取已儲存的音檔。");
  }
}

function jump(next, start = false) {
  if (!next) return;
  const resume = speaking;
  stopSpeech();
  pauseAudio();
  remember(next, true);
  if (resume || start) speak();
}

function saveAudio(force = false) {
  if (!track || !audioActive || audio.ended) return;
  if (!force && Math.abs(audio.currentTime - lastSavedSecond) < 3) return;
  lastSavedSecond = audio.currentTime;
  remember(trackPosition(track, audio.currentTime), force);
}

function syncLibrary(manual = false) {
  const credentials = config;
  if (!libraryReady || !credentials.endpoint) {
    if (manual) set("librarySyncStatus", "請先完成同步設定。");
    return;
  }
  const operation = async () => {
    if (credentials !== config) return;
    librarySyncing = true;
    $("syncLibrary").disabled = true;
    set("librarySyncStatus", "正在同步書架…");
    try {
      const { ids } = await libraryRequest(credentials, "listEpubs");
      if (credentials !== config) return;
      if (!Array.isArray(ids) || ids.some(id => typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id))) {
        throw new Error("雲端書目格式不正確。");
      }
      const remote = new Set(ids);
      const pending = await storeRequest("pendingEpub", "getAll");
      let failures = 0;
      for (const { id, file } of pending) {
        if (credentials !== config) return;
        try {
          if (!remote.has(id)) {
            const content = await encodeEpub(file);
            if (credentials !== config) return;
            await libraryRequest(credentials, "putEpub", { id, content });
          }
          if (credentials !== config) return;
          await storeRequest("pendingEpub", "delete", id);
        } catch { failures++; }
      }
      let added = 0;
      for (const id of remote) {
        if (credentials !== config) return;
        if (books.some(entry => entry.id === id)) continue;
        try {
          const { content } = await libraryRequest(credentials, "getEpub", { id });
          if (credentials !== config) return;
          const imported = await readEpub(decodeEpub(id, content));
          if (credentials !== config) return;
          if (imported.id !== id) throw new Error("EPUB 內容驗證失敗。");
          await storeRequest("books", "put", imported);
          if (books.some(entry => entry.id === id)) continue;
          books.push(imported);
          added++;
          library();
          if (!book) void openBook(imported);
        } catch { failures++; }
      }
      if (credentials !== config) return;
      const summary = added ? "已下載 " + added + " 本書。" : "書架已同步。";
      set("librarySyncStatus", failures ? "有 " + failures + " 本書尚未同步，可再試一次。" : summary);
    } catch (error) {
      if (credentials === config) set("librarySyncStatus", "書架同步未完成。 " + error.message);
    } finally {
      librarySyncing = false;
      $("syncLibrary").disabled = false;
    }
  };
  libraryQueue = libraryQueue.then(operation, operation);
  return libraryQueue;
}

$("syncLibrary").onclick = () => {
  void syncLibrary(true);
  void syncAudio(book);
};

function validCloudClip(entry, item) {
  return typeof item?.id === "string" && /^[a-f0-9-]{36}$/.test(item.id) &&
    Number.isInteger(item.parts) && item.parts > 0 && item.parts <= 64 &&
    item.metadata?.version === trackVersion() &&
    Array.isArray(item.metadata.cues) && item.metadata.cues.length > 0 &&
    item.metadata.cues.every(cue => Number.isInteger(cue?.section) && Number.isInteger(cue.chunk) &&
      entry.sections[cue.section]?.chunks[cue.chunk] &&
      Number.isFinite(cue.seconds) && cue.seconds >= 0 && Number.isFinite(cue.duration) && cue.duration > 0) &&
    Number.isInteger(item.metadata.next?.section) && item.metadata.next.section >= 0 &&
    (item.metadata.next.section === entry.sections.length ||
      Boolean(entry.sections[item.metadata.next.section]?.chunks[item.metadata.next.chunk]));
}

function showWakeStatus(message) {
  set("uploadWakeStatus", uploadingAudio ? message : "");
  set("generationWakeStatus", generation && !generation.signal.aborted ? message : "");
}

function audioWorkNeedsScreen() {
  return uploadingAudio || Boolean(generation && !generation.signal.aborted);
}

async function updateAudioWakeLock() {
  if (!audioWorkNeedsScreen() || document.hidden) {
    const lock = screenWakeLock;
    screenWakeLock = undefined;
    showWakeStatus("");
    if (lock && !lock.released) await lock.release().catch(() => {});
    return;
  }
  if (screenWakeLock && !screenWakeLock.released) {
    showWakeStatus("已請求保持螢幕亮起。");
    return;
  }
  if (requestingWakeLock) return;
  const unavailable = "無法保持螢幕亮起。可暫時延長手機的自動鎖定時間。";
  if (!navigator.wakeLock) {
    showWakeStatus(unavailable);
    return;
  }
  requestingWakeLock = true;
  showWakeStatus("正在請求保持螢幕亮起…");
  try {
    const lock = await navigator.wakeLock.request("screen");
    if (!audioWorkNeedsScreen() || document.hidden) {
      await lock.release();
      return;
    }
    if (lock.released) {
      showWakeStatus(unavailable);
      return;
    }
    screenWakeLock = lock;
    lock.addEventListener("release", () => {
      if (screenWakeLock !== lock) return;
      screenWakeLock = undefined;
      showWakeStatus(document.hidden ? "" : unavailable);
    }, { once: true });
    showWakeStatus("已請求保持螢幕亮起。");
  } catch {
    if (!document.hidden) showWakeStatus(unavailable);
  } finally {
    requestingWakeLock = false;
  }
}

function showTrackSyncStatus(text, uploading = false) {
  if (uploadingAudio !== uploading) {
    uploadingAudio = uploading;
    void updateAudioWakeLock();
  }
  $("trackSyncStatus").classList.toggle("is-uploading", uploading);
  set("trackSyncStatus", text);
}

function syncAudio(entry) {
  const credentials = config;
  if (!entry || !credentials.endpoint) return;
  const operation = async () => {
    if (book !== entry || config !== credentials) return;
    syncingAudioEntry = entry;
    try {
      const { clips, position: remote } = await libraryRequest(credentials, "audioList", { bookId: entry.id });
      if (book !== entry || config !== credentials) return;
      if (!Array.isArray(clips)) throw new Error("雲端音檔清單格式不正確。");
      const remoteIds = new Set(clips.map(item => item?.id));
      const available = clips.filter(item => validCloudClip(entry, item));
      available.sort((a, b) => Number(b.id === remote?.id) - Number(a.id === remote?.id));
      for (const item of available) {
        if (book !== entry || config !== credentials) return;
        if (tracks.has(item.id)) continue;
        showTrackSyncStatus("正在下載雲端音檔…");
        const downloaded = await downloadAudio(credentials, entry.id, item);
        await storeRequest("audio", "put", downloaded);
        if (book !== entry || config !== credentials) return;
        if (!tracks.has(item.id)) tracks.set(item.id, downloaded);
        showTracks();
        applyCloudTrackPosition(entry, remote);
      }
      applyCloudTrackPosition(entry, remote);
      const local = readLocal("cloudTrackPosition:" + entry.id, null);
      if (local && local.updatedAt > (remote?.updatedAt || 0)) {
        await libraryRequest(credentials, "audioPosition", { bookId: entry.id, id: local.id, position: local });
      }
      for (const prepared of tracks.values()) {
        if (book !== entry || config !== credentials) return;
        if (!prepared.bookId || remoteIds.has(prepared.id)) continue;
        showTrackSyncStatus("正在上傳音檔。請保持網頁開啟，直到顯示「音檔已同步」。", true);
        await uploadAudio(credentials, prepared);
      }
      if (book === entry && config === credentials && tracks.size) showTrackSyncStatus("音檔已同步。");
    } catch (error) {
      if (book === entry && config === credentials) showTrackSyncStatus("音檔同步未完成。 " + error.message);
    } finally {
      syncingAudioEntry = undefined;
    }
  };
  audioSyncQueue = audioSyncQueue.then(operation, operation);
  return audioSyncQueue;
}

async function refreshPlaybackProgress() {
  const entry = book;
  const credentials = config;
  if (!entry || !credentials.endpoint || document.hidden || pollingProgress) return;
  pollingProgress = true;
  try {
    const textProgress = syncBook(entry);
    try {
      if (syncingAudioEntry !== entry) {
        const { position: remote } = await libraryRequest(credentials, "audioBookmark", { bookId: entry.id });
        if (book === entry && config === credentials) {
          const local = readLocal("cloudTrackPosition:" + entry.id, null);
          if (local && local.updatedAt > (remote?.updatedAt || 0)) {
            await libraryRequest(credentials, "audioPosition", { bookId: entry.id, id: local.id, position: local });
          } else if (remote && !tracks.has(remote.id)) {
            await syncAudio(entry);
          } else {
            applyCloudTrackPosition(entry, remote);
          }
        }
      }
    } catch {
      // A later refresh retries without interrupting playback.
    } finally {
      await textProgress;
    }
  } finally {
    pollingProgress = false;
  }
}

function applyCloudTrackPosition(entry, remote) {
  if (remote === null || !tracks.has(remote?.id) || !audio.paused || speaking ||
      !Number.isFinite(remote.seconds) || remote.seconds < 0 || !Number.isSafeInteger(remote.updatedAt)) return;
  const key = "cloudTrackPosition:" + entry.id;
  if (remote.updatedAt <= (readLocal(key, null)?.updatedAt || 0)) return;
  saveAudioPreference(key, remote);
  saveAudioPreference("trackProgress:" + remote.id, remote.seconds);
  const selected = tracks.get(remote.id);
  if (track !== selected) attachTrack(selected);
  else {
    awaitingTrackResume = true;
    restoreTrackProgress();
  }
}

function publishTrackPosition(seconds = audio.currentTime, keepalive = false) {
  if (!book || !track?.bookId || awaitingTrackResume || !Number.isFinite(seconds)) return;
  const key = "cloudTrackPosition:" + book.id;
  const previous = readLocal(key, null);
  if (previous?.id === track.id && previous.seconds === seconds) return;
  const position = { id: track.id, seconds, updatedAt: Math.max(Date.now(), (previous?.updatedAt || 0) + 1) };
  lastPushedTrackSecond = seconds;
  saveAudioPreference(key, position);
  if (config.endpoint) {
    void libraryRequest(config, "audioPosition", { bookId: book.id, id: track.id, position }, keepalive)
      .catch(() => { /* The next audio sync retries the locally stored position. */ });
  }
}

$("import").onclick = () => $("file").click();
$("file").onchange = async () => {
  const [file] = $("file").files;
  if (!file) return;
  $("import").disabled = true;
  set("libraryStatus", "正在讀取 EPUB…");
  try {
    const imported = await readEpub(file);
    await storeRequest("books", "put", imported);
    if (!books.some(entry => entry.id === imported.id)) books.unshift(imported);
    await openBook(books.find(entry => entry.id === imported.id));
    set("libraryStatus", "已匯入「" + imported.title + "」。");
    if (file.size > EPUB_SYNC_LIMIT) {
      set("libraryStatus", "已匯入本機。此 EPUB 超過 10 MB 的跨裝置同步上限。");
    } else {
      try {
        await storeRequest("pendingEpub", "put", { id: imported.id, file });
        if (config.endpoint) void syncLibrary();
        else set("librarySyncStatus", "EPUB 等待上傳。完成同步設定後會自動同步。");
      } catch {
        set("librarySyncStatus", "無法保留待上傳檔案。請在同步設定完成後重新匯入。");
      }
    }
  } catch (error) {
    set("libraryStatus", "匯入失敗。 " + (error.message || error));
  } finally {
    $("file").value = "";
    $("import").disabled = false;
  }
};
$("chapter").onchange = () => jump({ section: Number($("chapter").value), chunk: 0, fraction: 0 });
$("findPosition").onclick = () => {
  highlightedText?.scrollIntoView({ block: "nearest" });
  highlightedText?.focus({ preventScroll: true });
};
$("previous").onclick = () => jump(neighbor(-1));
$("next").onclick = () => jump(neighbor(1));
$("play").onclick = () => {
  if (speaking) {
    stopSpeech();
    void syncBook(book);
  } else {
    speak();
    if (speaking) void syncBook(book);
  }
};
$("rate").onchange = () => {
  if (speaking) { stopSpeech(); speak(); }
};
$("voice").onchange = () => { if (speaking) { stopSpeech(); speak(); } };
function clearVoicePreview() {
  previewRequest?.abort();
  previewRequest = undefined;
  $("previewVoice").disabled = !$("audioVoice").value;
  if (previewUrl) {
    voicePreview.pause();
    voicePreview.removeAttribute("src");
    voicePreview.load();
    URL.revokeObjectURL(previewUrl);
    previewUrl = undefined;
  }
  voicePreview.hidden = true;
  set("previewStatus", "");
}

function clearCloudVoices() {
  cloudVoices = [];
  $("audioVoice").replaceChildren(new Option("裝置語音", ""));
  clearVoicePreview();
  set("cloudStatus", "");
}

$("loadCloudVoices").onclick = async () => {
  if (!config.endpoint) {
    set("cloudStatus", "先在同步設定輸入已啟用 Google 語音的 Apps Script 網址與密鑰。");
    return;
  }
  const credentials = config;
  const entry = book;
  $("loadCloudVoices").disabled = true;
  set("cloudStatus", "正在載入 Google 聲音…");
  try {
    const available = await fetchCloudVoices(credentials, entry.language);
    if (config !== credentials || book !== entry) return;
    const selected = $("audioVoice").value || readLocal("cloudVoice:" + entry.language, "");
    cloudVoices = available;
    const gender = { FEMALE: "女聲", MALE: "男聲", NEUTRAL: "中性" };
    $("audioVoice").replaceChildren(new Option("裝置語音", ""), ...available.map(voice =>
      new Option([voice.name, gender[voice.gender]].filter(Boolean).join(" · "), voice.name)));
    if (available.some(voice => voice.name === selected)) $("audioVoice").value = selected;
    clearVoicePreview();
    set("cloudStatus", available.length
      ? "試聽會使用固定範例。生成音檔時會將書籍段落傳給 Google。兩者皆可能產生費用。"
      : "Google 沒有提供這本書語言的聲音。");
  } catch (error) {
    if (config === credentials && book === entry) set("cloudStatus", error.message);
  } finally {
    $("loadCloudVoices").disabled = false;
  }
};
$("audioVoice").onchange = () => {
  clearVoicePreview();
  localStorage.setItem("cloudVoice:" + book.language, JSON.stringify($("audioVoice").value));
};

$("previewVoice").onclick = async () => {
  const voice = cloudVoices.find(item => item.name === $("audioVoice").value);
  if (!voice) return;
  if (previewUrl) {
    const currentUrl = previewUrl;
    voicePreview.currentTime = 0;
    await voicePreview.play().catch(() => {
      if (previewUrl === currentUrl) set("previewStatus", "請按下方播放器的播放鍵試聽。");
    });
    return;
  }
  const examples = {
    cmn: "你好，歡迎來到聽書架。現在，讓我們一起聽一段故事。",
    yue: "你好，歡迎嚟到聽書架。而家，一齊聽一段故事啦。",
    en: "Welcome to the listening shelf. Let's listen to a short story together.",
    ja: "ようこそ。これから短い物語を一緒に聞きましょう。",
  };
  const language = voice.language.split("-")[0].toLowerCase();
  const controller = new AbortController();
  previewRequest = controller;
  $("previewVoice").disabled = true;
  set("previewStatus", "正在準備試聽…");
  try {
    const [clip] = await synthesizeCloudBatch(config, voice, [examples[language] || "1, 2, 3. 4, 5, 6."], controller.signal);
    if (controller.signal.aborted) return;
    previewUrl = URL.createObjectURL(new Blob([clip], { type: "audio/wav" }));
    voicePreview.src = previewUrl;
    voicePreview.hidden = false;
    set("previewStatus", "");
    try { await voicePreview.play(); }
    catch {
      if (!controller.signal.aborted) set("previewStatus", "請按下方播放器的播放鍵試聽。");
    }
  } catch (error) {
    if (!controller.signal.aborted) set("previewStatus", "無法試聽。 " + error.message);
  } finally {
    if (previewRequest === controller) {
      previewRequest = undefined;
      $("previewVoice").disabled = false;
    }
  }
};

voicePreview.onplay = () => {
  pauseAudio();
  stopSpeech();
  set("previewStatus", "");
};
voicePreview.onerror = () => {
  if (previewUrl) {
    clearVoicePreview();
    set("previewStatus", "無法播放試聽音檔，請再試一次。");
  }
};
function prepareCompletionSound() {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return () => {};
  let context;
  try {
    context = new AudioContext();
    void context.resume().catch(() => {});
  } catch {
    if (context) void context.close().catch(() => {});
    return () => {};
  }
  return completed => {
    if (!completed || context.state !== "running") {
      void context.close().catch(() => {});
      return;
    }
    const start = context.currentTime + .02;
    try {
      for (const [index, frequency] of [660, 880].entries()) {
        const note = context.createOscillator();
        const volume = context.createGain();
        const begin = start + index * .15;
        note.frequency.value = frequency;
        volume.gain.setValueAtTime(0, begin);
        volume.gain.linearRampToValueAtTime(.08, begin + .025);
        volume.gain.exponentialRampToValueAtTime(.001, begin + .14);
        note.connect(volume).connect(context.destination);
        if (index === 1) note.onended = () => { void context.close().catch(() => {}); };
        note.start(begin);
        note.stop(begin + .15);
      }
    } catch {
      void context.close().catch(() => {});
    }
  };
}

$("prepare").onclick = async () => {
  if (generation) {
    generation.abort();
    void updateAudioWakeLock();
    set("audioStatus", "正在取消生成…");
    return;
  }
  const entry = book;
  const voice = cloudVoices.find(voice => voice.name === $("audioVoice").value);
  const completionSound = voice ? prepareCompletionSound() : undefined;
  let completed = false;
  const credentials = config;
  clearVoicePreview();
  pauseAudio();
  stopSpeech();
  const controller = new AbortController();
  generation = controller;
  void updateAudioWakeLock();
  set("prepare", "取消生成");
  try {
    const prepared = await renderTrack(entry, position, Number($("length").value), controller.signal, message => {
      if (!controller.signal.aborted) set("audioStatus", message);
    }, voice ? {
      name: voice.name,
      batch: (texts, signal) => synthesizeCloudBatch(credentials, voice, texts, signal),
    } : undefined);
    controller.signal.throwIfAborted();
    prepared.bookId = entry.id;
    prepared.id = crypto.randomUUID();
    prepared.createdAt = Date.now();
    if (entry === book) {
      tracks.set(prepared.id, prepared);
      const keepPlaying = !audio.paused;
      showTracks();
      if (!keepPlaying && track !== prepared) attachTrack(prepared);
      set("audioStatus", "音檔已就緒，可以從已生成的音檔清單播放。");
      completed = true;
      completionSound?.(true);
    }
    await storeRequest("audio", "put", prepared).catch(() => {
      if (entry === book) set("audioStatus", "音檔可在這次工作階段播放。瀏覽器空間不足，無法保留快取。");
    });
    void syncAudio(entry);
  } catch (error) {
    if (entry === book) set("audioStatus", controller.signal.aborted ? "已取消生成。" : "無法生成音檔。 " + error.message);
  } finally {
    if (!completed) completionSound?.(false);
    generation = undefined;
    void updateAudioWakeLock();
    set("prepare", "生成音檔");
  }
};

function saveAudioPreference(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { /* Playback remains available when browser storage is full. */ }
}

function saveTrackProgress(force = false) {
  if (!track || awaitingTrackResume || !audio.readyState || audio.ended || !Number.isFinite(audio.currentTime)) return;
  const second = Math.floor(audio.currentTime);
  if (!force && second === lastStoredTrackSecond) return;
  lastStoredTrackSecond = second;
  saveAudioPreference("trackProgress:" + track.id, audio.currentTime);
}

function restoreTrackProgress() {
  if (track && awaitingTrackResume && Number.isFinite(audio.duration)) {
    const saved = readLocal("trackProgress:" + track.id, 0);
    if (Number.isFinite(saved) && saved >= 0 && saved < audio.duration) audio.currentTime = saved;
    lastPushedTrackSecond = audio.currentTime;
    awaitingTrackResume = false;
  }
  updateTrackControls();
}

function timeLabel(seconds) {
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

function updateTrackControls() {
  const duration = track && audio.readyState && Number.isFinite(audio.duration) ? audio.duration : 0;
  const elapsed = duration ? Math.min(audio.currentTime, duration) : 0;
  trackSeek.max = duration || 1;
  trackSeek.value = elapsed;
  trackSeek.disabled = $("trackBack").disabled = $("trackForward").disabled = !duration;
  set("trackElapsed", timeLabel(elapsed));
  set("trackTotal", timeLabel(duration));
  trackSeek.setAttribute("aria-valuetext", timeLabel(elapsed) + " / " + timeLabel(duration));
  set("trackPlay", audio.paused || audio.ended ? "播放" : "暫停");
}

function applyTrackSpeed() {
  const speed = Number($("trackSpeed").value);
  audio.defaultPlaybackRate = speed;
  audio.playbackRate = speed;
}

const savedSpeed = readLocal("trackSpeed", "1");
if (["1", "1.25", "1.5", "1.75", "2"].includes(savedSpeed)) $("trackSpeed").value = savedSpeed;
$("trackSpeed").onchange = () => {
  applyTrackSpeed();
  localStorage.setItem("trackSpeed", JSON.stringify($("trackSpeed").value));
};

$("trackPlay").onclick = async () => {
  if (!track) return;
  if (!audio.paused && !audio.ended) {
    audio.pause();
    return;
  }
  const selected = track;
  set("trackStatus", "");
  try { await audio.play(); }
  catch (error) {
    if (track === selected && error.name !== "AbortError") set("trackStatus", "無法播放這段音檔，請再試一次。");
  }
};
trackSeek.oninput = () => { audio.currentTime = Number(trackSeek.value); };
$("trackBack").onclick = () => { audio.currentTime = Math.max(0, audio.currentTime - 10); };
$("trackForward").onclick = () => { audio.currentTime = Math.min(audio.duration, audio.currentTime + 10); };
audio.onloadedmetadata = restoreTrackProgress;
audio.ondurationchange = updateTrackControls;

audio.onplay = () => {
  updateTrackControls();
  clearVoicePreview();
  audioActive = true;
  stopSpeech();
  saveAudio(true);
  publishTrackPosition(audio.currentTime, true);
  if (navigator.audioSession) {
    try { navigator.audioSession.type = "playback"; } catch { /* Browser default is still usable. */ }
  }
  if ("mediaSession" in navigator && typeof MediaMetadata !== "undefined") {
    navigator.mediaSession.metadata = new MediaMetadata({ title: book.title, artist: book.author });
  }
};
audio.ontimeupdate = () => {
  updateTrackControls();
  if (!audio.paused) {
    saveTrackProgress();
    saveAudio();
    if (Math.abs(audio.currentTime - lastPushedTrackSecond) >= PROGRESS_INTERVAL / 1000) publishTrackPosition();
  }
};
audio.onpause = () => {
  updateTrackControls();
  if (!audio.paused) return;
  saveTrackProgress(true);
  if (audioActive) publishTrackPosition(audio.currentTime, true);
  saveAudio(true);
  audioActive = false;
};
audio.onseeking = () => { if (!audio.paused) saveAudio(true); };
audio.onseeked = () => saveTrackProgress(true);
audio.onended = () => {
  updateTrackControls();
  if (!track) return;
  saveAudioPreference("trackProgress:" + track.id, 0);
  publishTrackPosition(0, true);
  audioActive = false;
  if (track.next.section < book.sections.length) {
    const next = track.next;
    remember(next, true);
    set("audioStatus", "這段音檔已播完。解鎖後可生成下一段。");
  } else {
    const final = trackPosition(track, audio.duration);
    remember(final, true);
    set("audioStatus", "已播完這本書。");
  }
};
audio.onerror = () => { if (track) set("trackStatus", "瀏覽器無法開啟這段音檔，請重新生成。"); };

$("settings").onclick = () => {
  $("endpoint").value = config.endpoint || "";
  $("secret").value = config.secret || "";
  set("configStatus", "");
  $("dialog").showModal();
};
$("closeSettings").onclick = () => $("dialog").close();
$("syncForm").onsubmit = event => {
  event.preventDefault();
  const endpoint = $("endpoint").value.trim();
  const secret = $("secret").value.trim();
  if ((endpoint || secret) && (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(endpoint) || !/^[A-Fa-f0-9]{64}$/.test(secret))) {
    set("configStatus", "請輸入完整的 /exec 網址及 64 碼十六進位密鑰，或清空兩欄以停用同步。");
    return;
  }
  config = { endpoint, secret };
  showTrackSyncStatus("");
  clearCloudVoices();
  localStorage.setItem("sync", JSON.stringify(config));
  $("dialog").close();
  if (endpoint) void syncLibrary();
  else set("librarySyncStatus", "已停用書架同步。");
  if (book) {
    set("syncStatus", endpoint ? "同步中…" : "已停用同步。");
    if (endpoint) {
      void syncBook(book);
      void syncAudio(book);
    }
  }
};
$("syncNow").onclick = () => {
  if (!audio.paused) saveAudio(true);
  void syncBook(book, true);
  void syncAudio(book);
};
window.addEventListener("pagehide", () => {
  saveTrackProgress(true);
  if (audioActive && !audio.ended) publishTrackPosition(audio.currentTime, true);
});
document.addEventListener("visibilitychange", () => {
  void updateAudioWakeLock();
  if (document.hidden) {
    saveTrackProgress(true);
    if (audioActive && !audio.ended) publishTrackPosition(audio.currentTime, true);
  }
  else void syncAudio(book);
  if (!document.hidden && !librarySyncing) void syncLibrary();
  if (!book) return;
  if (!audio.paused) saveAudio(true);
  void syncBook(book);
});
window.addEventListener("online", () => {
  if (!librarySyncing) void syncLibrary();
  void syncAudio(book);
  if (book) void syncBook(book);
});
setInterval(() => {
  if (!document.hidden && !librarySyncing) {
    void syncLibrary();
    void syncAudio(book);
  }
}, 60000);
setInterval(() => void refreshPlaybackProgress(), PROGRESS_INTERVAL);

populateVoices();
speech?.addEventListener("voiceschanged", populateVoices);
try {
  books = await storeRequest("books", "getAll");
  library();
  const selected = books.find(entry => entry.id === localStorage.getItem("selected")) || books[0];
  if (selected) void openBook(selected);
  libraryReady = true;
  void syncLibrary();
} catch (error) {
  set("libraryStatus", "無法開啟本機書架。 " + error.message);
}
