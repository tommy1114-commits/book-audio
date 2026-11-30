import { readEpub } from "./epub.js";
import { readLocal, storeRequest } from "./storage.js";
import { renderTrack, trackPosition, trackTime, trackVersion } from "./audio.js";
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

const CHARS_PER_PAGE = 300;

function bookStats(entry) {
  let totalChars = 0;
  let totalChunks = 0;
  for (const s of entry.sections) {
    totalChunks += s.chunks.length;
    for (const c of s.chunks) totalChars += c.length;
  }
  const totalPages = Math.max(1, Math.ceil(totalChars / CHARS_PER_PAGE));
  return { totalChars, totalChunks, totalPages };
}

function positionProgress(entry, pos) {
  if (!entry || !pos) return { percent: "0.0%", page: 1, totalPages: 1 };
  const stats = entry._stats || (entry._stats = bookStats(entry));
  let chars = 0;
  for (let sIndex = 0; sIndex < entry.sections.length; sIndex++) {
    const s = entry.sections[sIndex];
    if (sIndex < pos.section) {
      for (const c of s.chunks) chars += c.length;
    } else if (sIndex === pos.section) {
      const maxC = Math.min(pos.chunk, s.chunks.length);
      for (let cIndex = 0; cIndex < maxC; cIndex++) {
        chars += s.chunks[cIndex].length;
      }
      if (s.chunks[pos.chunk]) {
        chars += Math.floor(s.chunks[pos.chunk].length * (pos.fraction || 0));
      }
      break;
    }
  }
  const percentNum = stats.totalChars ? Math.min(100, Math.max(0, (chars / stats.totalChars) * 100)) : 0;
  const page = Math.min(stats.totalPages, Math.max(1, Math.floor(chars / CHARS_PER_PAGE) + 1));
  return {
    percent: percentNum.toFixed(1) + "%",
    page,
    totalPages: stats.totalPages,
    chars,
    totalChars: stats.totalChars,
  };
}

function updatePrepareTarget() {
  if (!book || !position) {
    set("prepareTarget", "");
    return;
  }
  const section = book.sections[position.section];
  const progress = positionProgress(book, position);
  const title = section?.title ? `「${section.title}」` : "";
  set("prepareTarget", `📍 預計生成起點：第 ${position.section + 1} 章${title} 第 ${position.chunk + 1} 段（全書 ${progress.percent} · 約第 ${progress.page}/${progress.totalPages} 頁）`);
}

function updateTrackRange(prepared) {
  const el = $("trackRange");
  if (!prepared || !prepared.cues || !prepared.cues.length) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  const first = prepared.cues[0];
  const last = prepared.cues[prepared.cues.length - 1];
  const startSec = book.sections[first.section];
  const endSec = book.sections[last.section];
  const startProg = positionProgress(book, { section: first.section, chunk: first.chunk, fraction: 0 });
  const endProg = positionProgress(book, { section: last.section, chunk: last.chunk, fraction: 0.99 });
  const totalSeconds = Math.round(last.seconds + last.duration);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  const durStr = (mins > 0 ? `${mins} 分 ` : "") + `${secs} 秒`;

  const startTitle = startSec?.title ? `「${startSec.title}」` : "";
  const endTitle = endSec?.title ? `「${endSec.title}」` : "";
  const rangeDesc = (first.section === last.section)
    ? `第 ${first.section + 1} 章${startTitle} 第 ${first.chunk + 1}～${last.chunk + 1} 段`
    : `第 ${first.section + 1} 章${startTitle} 第 ${first.chunk + 1} 段 ～ 第 ${last.section + 1} 章${endTitle} 第 ${last.chunk + 1} 段`;

  el.textContent = `🎧 本段音檔範圍：${rangeDesc}（全書 ${startProg.percent} ～ ${endProg.percent} · 約第 ${startProg.page}～${endProg.page} 頁，時長 ${durStr}）`;
  el.hidden = false;
}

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
    const progress = positionProgress(book, position);
    set("position", `全書 ${progress.percent} · 約第 ${progress.page}/${progress.totalPages} 頁（第 ${position.section + 1} 章 · 第 ${position.chunk + 1}/${section.chunks.length} 段）`);
  }
  updatePrepareTarget();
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
          seekTrack();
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
  audio.pause();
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

function releaseTrack() {
  audio.pause();
  track = undefined;
  audio.removeAttribute("src");
  audio.hidden = true;
  updateTrackRange(null);
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = undefined;
}

function seekTrack() {
  if (!track) return;
  const time = trackTime(track, position);
  if (time === null) {
    releaseTrack();
    set("audioStatus", "目前位置在已生成的音檔範圍之外。");
  } else {
    audio.currentTime = time;
    lastSavedSecond = time;
  }
}

function attachTrack(prepared) {
  releaseTrack();
  track = prepared;
  objectUrl = URL.createObjectURL(track.blob);
  audio.src = objectUrl;
  audio.hidden = false;
  audio.defaultPlaybackRate = Number($("rate").value);
  audio.playbackRate = Number($("rate").value);
  seekTrack();
  updateTrackRange(prepared);
  if (track) set("audioStatus", (track.voice ? track.voice + " 音檔" : "音檔") + "已就緒。請按播放鍵，再鎖定手機。");
}

async function openBook(entry) {
  if (book?.id === entry.id) return;
  if (book) {
    saveAudio(true);
    stopSpeech();
    void syncBook(book);
  }
  generation?.abort();
  releaseTrack();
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
  updateTrackRange(null);
  display();
  updatePrepareTarget();
  library();
  await syncBook(entry);
  try {
    const cached = await storeRequest("audio", "get", entry.id);
    if (book === entry && !generation && !track && !speaking && cached?.version === trackVersion() &&
        trackTime(cached, position) !== null) attachTrack(cached);
  } catch { /* Local progress remains usable if the audio cache is unavailable. */ }
}

function jump(next, start = false) {
  if (!next) return;
  const resume = speaking;
  const resumeAudio = !audio.paused;
  stopSpeech();
  audio.pause();
  remember(next, true);
  seekTrack();
  if (resume || (start && !track)) speak();
  else if ((resumeAudio || start) && track) void audio.play().catch(() => set("audioStatus", "請按音檔播放器的播放鍵。"));
}

function saveAudio(force = false) {
  if (!track || audio.ended) return;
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
  audio.pause();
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
    if (entry === book && trackTime(prepared, position) !== null) attachTrack(prepared);
    else if (entry === book) set("audioStatus", "音檔已儲存，請回到生成時選擇的段落播放。");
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
  stopSpeech();
  if (navigator.audioSession) {
    try { navigator.audioSession.type = "playback"; } catch { /* Browser default is still usable. */ }
  }
  if ("mediaSession" in navigator && typeof MediaMetadata !== "undefined") {
    navigator.mediaSession.metadata = new MediaMetadata({ title: book.title, artist: book.author });
  }
};
audio.ontimeupdate = () => { if (!audio.paused) saveAudio(); };
audio.onpause = () => { if (track && !audio.ended && !speaking) saveAudio(true); };
audio.onseeking = () => { if (track && !speaking) saveAudio(); };
audio.onended = () => {
  if (!track) return;
  if (track.next.section < book.sections.length) {
    const next = track.next;
    releaseTrack();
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

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function base64ToFile(base64, filename) {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return new File([bytes.buffer], filename, { type: "application/epub+zip" });
}

async function loadDriveBooks() {
  if (!config.endpoint || !config.secret) {
    set("driveStatus", "請先至右上角「同步設定」輸入 Apps Script 網址與同步密鑰。");
    return;
  }
  set("driveStatus", "正在讀取 Google 雲端硬碟…");
  $("refreshDrive").disabled = true;
  $("driveBooks").replaceChildren();
  try {
    const res = await fetch(config.endpoint, {
      method: "POST",
      body: JSON.stringify({ secret: config.secret, action: "driveBooks" }),
    });
    if (!res.ok) throw new Error("Apps Script 暫時無法使用。");
    const data = await res.json().catch(() => null);
    if (!data?.ok) throw new Error(data?.error || "無法讀取雲端書庫。");
    const { books: driveList, folderName } = data;
    if (!driveList || !driveList.length) {
      set("driveStatus", `「${folderName}」資料夾目前沒有 .epub 檔案。請將檔案放入該資料夾後按重新整理。`);
      return;
    }
    set("driveStatus", `在「${folderName}」找到 ${driveList.length} 本書。`);
    const fragment = document.createDocumentFragment();
    driveList.forEach(item => {
      const li = document.createElement("li");
      li.className = "drive-item";

      const info = document.createElement("div");
      info.className = "drive-item-info";
      const name = document.createElement("span");
      name.className = "drive-item-name";
      name.textContent = item.name.replace(/\.epub$/i, "");
      const size = document.createElement("span");
      size.className = "drive-item-size";
      size.textContent = formatBytes(item.size);
      info.append(name, size);

      const actionBtn = document.createElement("button");
      actionBtn.type = "button";
      const existing = books.find(b => b.title === item.name.replace(/\.epub$/i, ""));
      actionBtn.textContent = existing ? "開啟書本" : "下載至書架";
      if (!existing) actionBtn.className = "primary";

      actionBtn.onclick = async () => {
        if (existing) {
          $("driveDialog").close();
          void openBook(existing);
          return;
        }
        actionBtn.disabled = true;
        actionBtn.textContent = "下載中…";
        set("driveStatus", `正在從 Google Drive 下載「${item.name}」…`);
        try {
          const downloadRes = await fetch(config.endpoint, {
            method: "POST",
            body: JSON.stringify({ secret: config.secret, action: "getDriveBook", fileId: item.id }),
          });
          if (!downloadRes.ok) throw new Error("下載失敗。");
          const dlData = await downloadRes.json().catch(() => null);
          if (!dlData?.ok || !dlData.content) throw new Error(dlData?.error || "無法下載檔案。");

          set("driveStatus", "下載完成，正在解析書籍…");
          const file = base64ToFile(dlData.content, dlData.name);
          const imported = await readEpub(file);
          await storeRequest("books", "put", imported);
          if (!books.some(b => b.id === imported.id)) books.unshift(imported);
          library();
          $("driveDialog").close();
          await openBook(imported);
        } catch (err) {
          set("driveStatus", "下載或解析失敗：" + err.message);
          actionBtn.disabled = false;
          actionBtn.textContent = "重試下載";
        }
      };

      li.append(info, actionBtn);
      fragment.append(li);
    });
    $("driveBooks").replaceChildren(fragment);
  } catch (err) {
    set("driveStatus", "讀取失敗：" + err.message);
  } finally {
    $("refreshDrive").disabled = false;
  }
}

$("openDrive").onclick = () => {
  set("driveStatus", "");
  $("driveDialog").showModal();
  void loadDriveBooks();
};
$("closeDrive").onclick = () => $("driveDialog").close();
$("refreshDrive").onclick = () => void loadDriveBooks();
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
