import { readEpub } from "./epub.js";
import { readLocal, storeRequest } from "./storage.js";
import { renderTrack, trackPosition, trackVersion } from "./audio.js";
import { fetchCloudVoices, synthesizeCloudBatch } from "./cloud-voice.js";

const $ = id => document.getElementById(id);
const audio = $("audio");
const speech = window.speechSynthesis;
const positions = readLocal("positions", {});
const voices = [];
let config = readLocal("sync", {});
let books = [];
let book;
let position;
let speaking = false;
let speechRun = 0;
let track;
let tracks = new Map();
let audioActive = false;
let objectUrl;
let generation;
let syncTimer;
let lastSavedSecond = 0;
let shownSection;
let highlightedText;
let cloudVoices = [];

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
    }, 20000);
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
  if (audioActive && !audio.paused) saveAudio(true);
  audioActive = false;
  audio.pause();
}

function releaseTrack() {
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
  const location = cue => book.sections[cue.section].title + "第 " + (cue.chunk + 1) + " 段";
  const range = first === last ? location(first) : location(first) + " ～ " + location(last);
  const seconds = Math.round(last.seconds + last.duration);
  const duration = Math.floor(seconds / 60) + " 分 " + (seconds % 60) + " 秒";
  const voice = prepared.voice ? "Google · " + prepared.voice : "裝置語音";
  return range + " · " + duration + " · " + voice;
}

function attachTrack(prepared) {
  releaseTrack();
  track = prepared;
  lastSavedSecond = 0;
  objectUrl = URL.createObjectURL(track.blob);
  audio.src = objectUrl;
  audio.defaultPlaybackRate = Number($("rate").value);
  audio.playbackRate = Number($("rate").value);
  $("savedTracks").value = track.id;
  set("trackDetails", describeTrack(track));
  $("savedAudio").hidden = false;
}

function showTracks() {
  const available = [...tracks.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  $("savedTracks").replaceChildren(...available.map(prepared => {
    const date = prepared.createdAt ? new Date(prepared.createdAt).toLocaleString("zh-TW") + " · " : "";
    return new Option(date + describeTrack(prepared), prepared.id);
  }));
  if (track) $("savedTracks").value = track.id;
  else if (available.length) attachTrack(available[0]);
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
  } else speak();
};
$("rate").onchange = () => {
  audio.defaultPlaybackRate = Number($("rate").value);
  audio.playbackRate = Number($("rate").value);
  if (speaking) { stopSpeech(); speak(); }
};
$("voice").onchange = () => { if (speaking) { stopSpeech(); speak(); } };
function clearCloudVoices() {
  cloudVoices = [];
  $("audioVoice").replaceChildren(new Option("裝置語音", ""));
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
    set("cloudStatus", available.length
      ? "選用 Google 聲音生成音檔時，朗讀文字會傳給 Google，並可能產生費用。"
      : "Google 沒有提供這本書語言的聲音。");
  } catch (error) {
    if (config === credentials && book === entry) set("cloudStatus", error.message);
  } finally {
    $("loadCloudVoices").disabled = false;
  }
};
$("audioVoice").onchange = () => localStorage.setItem("cloudVoice:" + book.language, JSON.stringify($("audioVoice").value));
$("prepare").onclick = async () => {
  if (generation) {
    generation.abort();
    set("audioStatus", "正在取消生成…");
    return;
  }
  const entry = book;
  const voice = cloudVoices.find(voice => voice.name === $("audioVoice").value);
  const credentials = config;
  pauseAudio();
  stopSpeech();
  const controller = new AbortController();
  generation = controller;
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
    }
    await storeRequest("audio", "put", prepared).catch(() => {
      if (entry === book) set("audioStatus", "音檔可在這次工作階段播放。瀏覽器空間不足，無法保留快取。");
    });
  } catch (error) {
    if (entry === book) set("audioStatus", controller.signal.aborted ? "已取消生成。" : "無法生成音檔。 " + error.message);
  } finally {
    generation = undefined;
    set("prepare", "生成音檔");
  }
};

audio.onplay = () => {
  audioActive = true;
  stopSpeech();
  saveAudio(true);
  if (navigator.audioSession) {
    try { navigator.audioSession.type = "playback"; } catch { /* Browser default is still usable. */ }
  }
  if ("mediaSession" in navigator && typeof MediaMetadata !== "undefined") {
    navigator.mediaSession.metadata = new MediaMetadata({ title: book.title, artist: book.author });
  }
};
audio.ontimeupdate = () => { if (!audio.paused) saveAudio(); };
audio.onpause = () => {
  if (!audio.paused) return;
  saveAudio(true);
  audioActive = false;
};
audio.onseeking = () => { if (!audio.paused) saveAudio(true); };
audio.onended = () => {
  if (!track) return;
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
audio.onerror = () => { if (track) set("audioStatus", "瀏覽器無法開啟這段音檔，請重新生成。"); };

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
  clearCloudVoices();
  localStorage.setItem("sync", JSON.stringify(config));
  $("dialog").close();
  if (book) {
    set("syncStatus", endpoint ? "同步中…" : "已停用同步。");
    if (endpoint) void syncBook(book);
  }
};
$("syncNow").onclick = () => {
  if (!audio.paused) saveAudio(true);
  void syncBook(book, true);
};
document.addEventListener("visibilitychange", () => {
  if (!book) return;
  if (!audio.paused) saveAudio(true);
  void syncBook(book);
});
window.addEventListener("online", () => { if (book) void syncBook(book); });

populateVoices();
speech?.addEventListener("voiceschanged", populateVoices);
try {
  books = await storeRequest("books", "getAll");
  library();
  const selected = books.find(entry => entry.id === localStorage.getItem("selected")) || books[0];
  if (selected) void openBook(selected);
} catch (error) {
  set("libraryStatus", "無法開啟本機書架。 " + error.message);
}
