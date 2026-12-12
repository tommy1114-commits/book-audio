import { readEpub } from "./epub.js";
import { AUDIO_UPLOAD_LIMIT, EPUB_SYNC_LIMIT, importedAudioType, libraryRequest, encodeEpub, decodeEpub, uploadAudio, downloadAudio } from "./library-sync.js?v=2026.12.12.4";
import { readLocal, storeRequest } from "./storage.js?v=2026.12.12.3";
import { renderTrack, trackPosition, trackTime, trackVersion } from "./audio.js?v=2026.12.12.3";
import { fetchCloudVoices, synthesizeCloudBatch } from "./cloud-voice.js?v=2026.12.12.3";
import { setupProduction } from "./production.js?v=2026.12.12.5";
import { setupFalVoice } from "./fal-voice.js?v=2026.12.12.6";

const $ = id => document.getElementById(id);
const audio = $("audio");
const voicePreview = $("voicePreview");
const trackSeek = $("trackSeek");
const positions = readLocal("positions", {});
let config = readLocal("sync", {});
let books = [];
let libraryReady = false;
let libraryQueue = Promise.resolve();
let librarySyncing = false;
let audioSyncQueue = Promise.resolve();
let deletingAudio = false;
let syncingAudioEntry;
let uploadingAudio = false;
let screenWakeLock;
let requestingWakeLock = false;
let pollingProgress = false;
const PROGRESS_INTERVAL = 5000;
let lastPushedTrackSecond = 0;
let book;
let position;
let track;
let tracks = new Map();
let readingCachedTracks = false;
let audioActive = false;
let awaitingTrackResume = false;
let lastStoredTrackSecond = -1;
let objectUrl;
let generation;
let activeProduction;
let nextPlayback;
let dismissedNextTrack;
let syncTimer;
let lastSavedSecond = 0;
let shownSection;
let highlightedText;
let tabbableParagraph;
let cloudVoices = [];
let previewRequest;
let previewUrl;

const newPosition = () => ({ section: 0, chunk: 0, fraction: 0, updatedAt: 0 });
const samePlace = (a, b) => a.section === b.section && a.chunk === b.chunk && Math.abs(a.fraction - b.fraction) < .001;
const set = (id, text) => {
  const target = $(id);
  if (target.textContent !== text) target.textContent = text;
  if (id === "trackStatus") $("readingTrackStatus").textContent = text;
};
const localOnlyStatus = "此 App 尚未設定雲端同步。若其他裝置已有書籍，請在這裡填入同一組部署網址和同步密鑰。";
const views = { shelf: $("shelfView"), reader: $("reader"), player: $("playerView") };
let currentView = "shelf";

function updateMiniPlayer() {
  const visible = Boolean(track) && currentView !== "player";
  $("miniPlayer").hidden = !visible;
  document.body.classList.toggle("has-mini", visible);
}

function showView(view, focus = true) {
  if ((view === "reader" && !book) || (view === "player" && !track)) return;
  currentView = view;
  document.body.dataset.view = view;
  for (const [name, panel] of Object.entries(views)) panel.hidden = view !== name;
  $("backToShelf").hidden = view === "shelf";
  $("settings").hidden = view !== "shelf";
  $("chapterNav").hidden = view !== "reader";
  $("viewLabel").hidden = view === "reader";
  set("viewLabelText", view === "player" ? "播放器" : "聽書架");
  const audioStatus = $("audioManagementStatus");
  if (view === "reader") $("bookTracks").after(audioStatus);
  else {
    revealBookTrack(null);
    $("trackSyncStatus").before(audioStatus);
  }
  updateMiniPlayer();
  window.scrollTo(0, 0);
  if (view === "reader" && track && highlightedText) {
    const text = $("chapterText");
    text.scrollTop += highlightedText.getBoundingClientRect().top - text.getBoundingClientRect().top - 6;
  }
  if (focus) {
    const heading = view === "shelf"
      ? (book ? $("featureTitle") : $("empty").querySelector("h1"))
      : views[view].querySelector("h1");
    heading?.focus({ preventScroll: true });
  }
}

function showGenerationOptions() {
  showView("reader", false);
  $("generationOptions").open = true;
  $("prepare").scrollIntoView({ block: "center" });
  $("prepare").focus({ preventScroll: true });
}

function updateTrackAvailability() {
  const ready = Boolean(track);
  $("generationPlayer").hidden = !ready;
  $("featureProgressLine").hidden = !ready;
  set("featureLabel", ready ? "上次聽到" : "目前書籍");
  set("featureAction", ready ? "繼續播放" : "生成音檔");
  $("featureChapter").hidden = ready;
  if (!ready && book) set("featureChapter", chapterDisplayTitle(book, position.section));
  updateFeatureTrack();
  updateMiniPlayer();
}

function playSelectedTrack() {
  showView("player");
  if (audio.paused || audio.ended) $("trackPlay").click();
}

function showReadingText() {
  showView("reader", false);
  $("readingChapter").scrollIntoView({ block: "start" });
  $("readingChapter").focus({ preventScroll: true });
}

$("backToShelf").onclick = () => showView("shelf");
$("featureRead").onclick = showReadingText;
$("featureAction").onclick = () => {
  if (!track) {
    showGenerationOptions();
    return;
  }
  playSelectedTrack();
};
$("miniOpen").onclick = $("generationPlayer").onclick = () => showView("player");
$("playerRead").onclick = showReadingText;
$("bookGenerate").onclick = $("playerGenerate").onclick = showGenerationOptions;
$("bookFalVoice").onclick = () => {
  $("falOptions").open = true;
  $("falOptions").scrollIntoView({ block: "start" });
  $("falVoice").focus({ preventScroll: true });
};
$("miniBack").onclick = () => $("trackBack").click();
$("miniPlay").onclick = () => $("trackPlay").click();
$("miniForward").onclick = () => $("trackForward").click();
document.body.dataset.view = "shelf";

function library() {
  const entries = books.map(entry => {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    const thumbnail = document.createElement("span");
    thumbnail.className = "book-thumbnail";
    const art = document.createElement("img");
    art.src = "./listening-art.webp";
    art.alt = "";
    art.width = art.height = 64;
    art.loading = "lazy";
    thumbnail.append(art);

    const info = document.createElement("span");
    info.className = "book-meta";
    const title = document.createElement("strong");
    title.textContent = entry.title;
    info.append(title);
    if (entry.author) {
      const author = document.createElement("small");
      author.textContent = entry.author;
      info.append(author);
    }
    button.append(thumbnail, info);
    button.setAttribute("aria-current", String(entry.id === book?.id));
    button.onclick = () => {
      void openBook(entry);
      showView("reader");
    };
    li.append(button);
    return li;
  });
  $("books").replaceChildren(...entries);
}

function setParagraphTabStop(paragraph) {
  if (tabbableParagraph === paragraph) return;
  if (tabbableParagraph) tabbableParagraph.tabIndex = -1;
  if (paragraph) paragraph.tabIndex = 0;
  tabbableParagraph = paragraph;
}

function focusParagraph(paragraph) {
  if (!paragraph) return;
  setParagraphTabStop(paragraph);
  paragraph.scrollIntoView({ block: "nearest", inline: "nearest" });
  paragraph.focus({ preventScroll: true });
}

function display() {
  $("chapter").value = position.section;
  const section = book.sections[position.section];
  set("readingChapter", chapterDisplayTitle(book, position.section));
  if (!track) set("featureChapter", chapterDisplayTitle(book, position.section));
  const text = $("chapterText");
  const chapterChanged = shownSection !== section;
  const focusedInText = text.contains(document.activeElement);
  if (chapterChanged) {
    const content = document.createDocumentFragment();
    section.chunks.forEach((chunk, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.tabIndex = -1;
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
  if (!focusedInText || chapterChanged) setParagraphTabStop(current);
  if (focusedInText && chapterChanged) focusParagraph(current);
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
    if (manual) set("syncStatus", "閱讀進度已保存在這台裝置。若要跨裝置同步，請回書架開啟「同步設定」。");
    return Promise.resolve();
  }
  const credentials = config;
  const operation = async () => {
    if (credentials !== config) return;
    if (manual && book === entry) set("syncStatus", "正在同步閱讀進度…");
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
        if (book?.id === entry.id && (!audio.paused || generation)) {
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
      if (book?.id === entry.id) set("syncStatus", "閱讀進度已同步 " + new Date().toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" }));
    } catch (error) {
      if (credentials === config && book?.id === entry.id) set("syncStatus", "閱讀進度同步未完成。進度已保存在這台裝置，可點「同步這本書」重試。 " + error.message);
    }
  };
  syncQueue = syncQueue.then(operation, operation);
  return syncQueue;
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
  updateTrackAvailability();
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = undefined;
}

function trackLengthSeconds(prepared) {
  const lastCue = prepared.cues.at(-1);
  return lastCue.seconds + lastCue.duration;
}

function formatTrackDate(createdAt) {
  return createdAt ? new Date(createdAt).toLocaleString("zh-TW", {
    year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }) : "";
}

function chapterDisplayTitle(entry, index) {
  const title = entry.sections[index]?.title?.trim();
  if (!title) return "第 " + (index + 1) + " 章";
  return /^\d+$/.test(title) ? "第 " + title + " 章" : title;
}

function describeTrackRange(entry, prepared) {
  const first = prepared.cues[0];
  const last = prepared.falAudio?.last || prepared.cues.at(-1);
  const paragraph = cue => "第 " + (cue.chunk + 1) + " 段";
  const title = chapterDisplayTitle(entry, first.section);
  if (prepared.importedAudio && !prepared.falAudio) return title;
  const start = title + " · " + paragraph(first);
  if (first === last) return start;
  if (first.section === last.section) return start + " ～ " + paragraph(last);
  return start + " ～ " + chapterDisplayTitle(entry, last.section) + " · " + paragraph(last);
}

function updateFeatureTrack() {
  $("featureTrack").hidden = !track;
  if (!track) return;
  const first = track.cues[0];
  set("featureTrackName", track.importedAudio?.name || chapterDisplayTitle(book, first.section) + "音檔");
  set("featureTrackRange", describeTrackRange(book, track));
  set("featureTrackDate", formatTrackDate(track.createdAt) || "未記錄");
  set("featureTrackDuration", timeLabel(trackLengthSeconds(track)));
}

function describeTrack(prepared) {
  const range = describeTrackRange(book, prepared);
  const seconds = Math.floor(trackLengthSeconds(prepared));
  const duration = Math.floor(seconds / 60) + " 分 " + (seconds % 60) + " 秒";
  const voice = prepared.falAudio ? "fal · " + prepared.falAudio.voice : prepared.importedAudio
    ? prepared.importedAudio.name : prepared.voice ? "Google · " + prepared.voice : "裝置語音";
  const date = formatTrackDate(prepared.createdAt);
  return [range, duration, voice, date].filter(Boolean).join(" · ");
}

function attachTrack(prepared) {
  releaseTrack();
  track = prepared;
  if (nextPlayback?.prepared === prepared) nextPlayback = undefined;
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
  updateTrackAvailability();
  updateBookTrackSelection();
  updateNextTrackPrompt();
}

const bookTrackList = $("bookTracks");
let revealedBookTrack = null;
let bookTrackSwipe = null;
let ignoreBookTrackClick = null;

function revealBookTrack(row) {
  if (revealedBookTrack === row) return;
  if (revealedBookTrack) {
    const button = revealedBookTrack.querySelector(".book-track-delete");
    if (document.activeElement === button) revealedBookTrack.querySelector(".book-track-open").focus({ preventScroll: true });
    button.tabIndex = -1;
    button.setAttribute("aria-hidden", "true");
    revealedBookTrack.classList.remove("is-revealed");
  }
  revealedBookTrack = row;
  if (row) {
    const button = row.querySelector(".book-track-delete");
    button.tabIndex = 0;
    button.removeAttribute("aria-hidden");
    row.classList.add("is-revealed");
  }
}

function clearBookTrackSwipe() {
  if (!bookTrackSwipe) return;
  const { row } = bookTrackSwipe;
  row.classList.remove("is-swiping");
  row.style.removeProperty("--book-track-offset");
  bookTrackSwipe = null;
}

document.addEventListener("pointerdown", event => {
  if (!event.isPrimary) return;
  if (revealedBookTrack && !revealedBookTrack.contains(event.target)) revealBookTrack(null);
});
bookTrackList.addEventListener("pointerdown", event => {
  const play = event.target.closest(".book-track-open");
  if (!play || !event.isPrimary || event.button !== 0) return;
  const row = play.parentElement;
  const width = row.querySelector(".book-track-delete").offsetWidth;
  ignoreBookTrackClick = null;
  bookTrackSwipe = {
    row, play, width, id: event.pointerId, startX: event.clientX, startY: event.clientY,
    offset: row === revealedBookTrack ? -width : 0,
  };
});
document.addEventListener("pointermove", event => {
  const swipe = bookTrackSwipe;
  if (!swipe || event.pointerId !== swipe.id) return;
  const distance = event.clientX - swipe.startX;
  const vertical = event.clientY - swipe.startY;
  if (!swipe.row.classList.contains("is-swiping")) {
    if (Math.abs(vertical) > 9 && Math.abs(vertical) >= Math.abs(distance)) {
      clearBookTrackSwipe();
      return;
    }
    if (Math.abs(distance) <= 9 || Math.abs(distance) <= Math.abs(vertical)) return;
    swipe.row.classList.add("is-swiping");
    swipe.play.setPointerCapture(event.pointerId);
  }
  const offset = Math.min(0, Math.max(-swipe.width, swipe.offset + distance));
  swipe.row.style.setProperty("--book-track-offset", offset + "px");
});
document.addEventListener("pointerup", event => {
  const swipe = bookTrackSwipe;
  if (!swipe || event.pointerId !== swipe.id) return;
  if (swipe.row.classList.contains("is-swiping")) {
    const distance = event.clientX - swipe.startX;
    ignoreBookTrackClick = swipe.play;
    if (distance <= -32) revealBookTrack(swipe.row);
    if (distance >= 32 && revealedBookTrack === swipe.row) revealBookTrack(null);
  }
  clearBookTrackSwipe();
});
document.addEventListener("pointercancel", event => {
  if (bookTrackSwipe?.id === event.pointerId) clearBookTrackSwipe();
});
bookTrackList.addEventListener("keydown", event => {
  const row = event.target.closest("li");
  if (!row || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key === "ArrowLeft") {
    event.preventDefault();
    revealBookTrack(row);
    const button = row.querySelector(".book-track-delete");
    if (!button.disabled) button.focus({ preventScroll: true });
  } else if ((event.key === "ArrowRight" || event.key === "Escape") && row === revealedBookTrack) {
    event.preventDefault();
    revealBookTrack(null);
  }
});

function updateBookTrackSelection() {
  for (const button of $("bookTracks").querySelectorAll(".book-track-open")) {
    button.setAttribute("aria-current", String(button.dataset.trackId === track?.id));
  }
}

function updateBookTracksStatus() {
  const waiting = readingCachedTracks || Boolean(book && syncingAudioEntry === book);
  const state = waiting ? "正在讀取音檔…" : "這本書還沒有音檔。";
  const hasTracks = bookTrackList.children.length > 0;
  $("bookSwipeHelp").hidden = !hasTracks;
  set("bookTracksStatus", hasTracks ? "" : state);
}

function renderBookTracks(available) {
  const list = $("bookTracks");
  const active = document.activeElement;
  const focused = list.contains(active) ? active.dataset.trackId : null;
  const focusClass = active.classList.contains("book-track-delete") ? ".book-track-delete" : ".book-track-open";
  const revealedId = revealedBookTrack?.querySelector(".book-track-open").dataset.trackId;
  clearBookTrackSwipe();
  revealedBookTrack = null;
  list.replaceChildren(...available.map(prepared => {
    const row = document.createElement("li");
    const play = document.createElement("button");
    play.type = "button";
    play.className = "book-track-open";
    play.dataset.trackId = prepared.id;
    play.setAttribute("aria-keyshortcuts", "ArrowLeft");
    play.onclick = event => {
      if (event.detail && ignoreBookTrackClick === play) {
        ignoreBookTrackClick = null;
        return;
      }
      const selected = tracks.get(prepared.id);
      if (!selected) return;
      if (selected !== track) attachTrack(selected);
      playSelectedTrack();
    };

    const info = document.createElement("span");
    info.className = "book-track-info";
    const title = document.createElement("strong");
    title.textContent = prepared.importedAudio?.name || prepared.production?.title || chapterDisplayTitle(book, prepared.cues[0].section) + "音檔";
    const range = document.createElement("span");
    range.textContent = describeTrackRange(book, prepared);
    const details = document.createElement("span");
    const date = formatTrackDate(prepared.createdAt);
    details.textContent = "總長 " + timeLabel(trackLengthSeconds(prepared)) + " · " + (date || "生成時間未記錄");
    const action = document.createElement("span");
    action.className = "book-track-play";
    action.textContent = "播放";
    info.append(title, range, details);
    play.append(info, action);

    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "book-track-delete delete-track";
    remove.dataset.trackId = prepared.id;
    remove.textContent = "刪除";
    remove.setAttribute("aria-label", "刪除音檔：" + [range.textContent, date].filter(Boolean).join("，"));
    remove.disabled = deletingAudio;
    remove.tabIndex = -1;
    remove.setAttribute("aria-hidden", "true");
    remove.onclick = () => {
      if (revealedBookTrack === row) deleteAudioTrack(tracks.get(prepared.id));
    };
    row.append(play, remove);
    return row;
  }));
  updateBookTrackSelection();
  updateBookTracksStatus();
  if (revealedId) {
    const play = [...list.querySelectorAll(".book-track-open")].find(item => item.dataset.trackId === revealedId);
    if (play) revealBookTrack(play.parentElement);
  }
  if (focused) {
    const button = [...list.querySelectorAll(focusClass)].find(item => item.dataset.trackId === focused && !item.disabled);
    (button || $("bookTracksHeading")).focus({ preventScroll: true });
  }
}

function showTracks() {
  const available = [...tracks.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  renderBookTracks(available);
  $("savedTracks").replaceChildren(...available.map(prepared => {
    const first = prepared.cues[0];
    const duration = timeLabel(trackLengthSeconds(prepared));
    const primary = prepared.importedAudio ? prepared.importedAudio.name + " · " + duration : (prepared.production?.title ? prepared.production.title + " · " : "") + "第 " + (first.section + 1) + " 章 · 第 " + (first.chunk + 1) + " 段起 · " + duration;
    const date = formatTrackDate(prepared.createdAt);
    return new Option(date ? primary + " · " + date : primary, prepared.id);
  }));
  if (track) $("savedTracks").value = track.id;
  else if (available.length) {
    const selected = tracks.get(readLocal("selectedTrack:" + book.id, ""));
    attachTrack(selected || available[0]);
  }
  updateNextTrackPrompt();
}

$("savedTracks").onchange = () => attachTrack(tracks.get($("savedTracks").value));

const audioImportDialog = $("audioImportDialog");
$("bookImportAudio").onclick = () => {
  if (!book) return;
  $("audioImportChapter").replaceChildren(...book.sections.map((_, index) =>
    new Option(chapterDisplayTitle(book, index), index)));
  $("audioImportChapter").value = position.section;
  $("audioImportFile").value = "";
  set("audioImportStatus", "");
  audioImportDialog.showModal();
};
$("audioImportCancel").onclick = () => audioImportDialog.close();
audioImportDialog.addEventListener("cancel", event => {
  if ($("audioImportSave").disabled) event.preventDefault();
});

function measureImportedAudio(blob) {
  return new Promise((resolve, reject) => {
    const probe = new Audio();
    const url = URL.createObjectURL(blob);
    const finish = () => {
      clearTimeout(timer);
      const duration = probe.duration;
      probe.onloadedmetadata = probe.onerror = null;
      probe.removeAttribute("src");
      probe.load();
      URL.revokeObjectURL(url);
      if (Number.isFinite(duration) && duration > 0) resolve(duration);
      else reject(new Error("這個瀏覽器無法讀取音檔。請試用 MP3 或 WAV。"));
    };
    const timer = setTimeout(finish, 20000);
    probe.onloadedmetadata = probe.onerror = finish;
    probe.preload = "metadata";
    probe.src = url;
  });
}

$("audioImportForm").onsubmit = async event => {
  event.preventDefault();
  if ($("audioImportSave").disabled) return;
  const entry = book;
  const section = Number($("audioImportChapter").value);
  const [file] = $("audioImportFile").files;
  if (!file || !entry?.sections[section]?.chunks[0]) return;
  const type = importedAudioType(file.name);
  if (!type || !file.size || file.size > AUDIO_UPLOAD_LIMIT) {
    set("audioImportStatus", "請選擇瀏覽器支援且小於 512 MB 的音檔。");
    return;
  }
  $("audioImportSave").disabled = $("audioImportCancel").disabled = true;
  set("audioImportStatus", "正在讀取音檔…");
  try {
    const blob = file.slice(0, file.size, type);
    const duration = await measureImportedAudio(blob);
    const prepared = { id: crypto.randomUUID(), bookId: entry.id, version: trackVersion(), blob,
      createdAt: Date.now(), importedAudio: { name: file.name },
      cues: [{ section, chunk: 0, seconds: 0, duration }],
      next: { section, chunk: 0, fraction: 0 } };
    await storeRequest("audio", "put", prepared);
    audioImportDialog.close();
    if (book === entry) {
      tracks.set(prepared.id, prepared);
      showTracks();
      set("audioManagementStatus", "音檔已加入這本書。");
      void syncAudio(entry);
    }
  } catch (error) {
    set("audioImportStatus", "無法加入音檔。 " + error.message);
  } finally {
    $("audioImportSave").disabled = $("audioImportCancel").disabled = false;
  }
};

async function forgetTracks(entry, ids) {
  for (const id of ids) await storeRequest("audio", "delete", id);
  if (book === entry) {
    if (ids.has(track?.id)) releaseTrack();
    for (const id of ids) tracks.delete(id);
    if (ids.has(nextPlayback?.from.id) || ids.has(nextPlayback?.prepared?.id)) nextPlayback = undefined;
  }
  for (const id of ids) localStorage.removeItem("trackProgress:" + id);
  const selectedKey = "selectedTrack:" + entry.id;
  const positionKey = "cloudTrackPosition:" + entry.id;
  if (ids.has(readLocal(selectedKey, null))) localStorage.removeItem(selectedKey);
  if (ids.has(readLocal(positionKey, null)?.id)) localStorage.removeItem(positionKey);

  if (book === entry) {
    showTracks();
    if (currentView === "player" && !track) showView("reader");
  }
}

function setAudioDeletionPending(pending) {
  deletingAudio = pending;
  $("deleteTrack").disabled = pending;
  for (const button of $("bookTracks").querySelectorAll(".book-track-delete")) button.disabled = pending;
}

function deleteAudioTrack(selected) {
  const entry = book;
  if (!entry || !selected || deletingAudio) return;
  const credentials = config;
  const cloud = Boolean(selected.bookId && credentials.endpoint);
  const scope = cloud ? "這會從此裝置和 Google Drive 移除。其他裝置同步後也會移除此音檔。" : "這會移除此裝置上的音檔副本。";
  const name = [describeTrackRange(entry, selected), formatTrackDate(selected.createdAt)].filter(Boolean).join(" · ");
  if (!window.confirm("刪除這段音檔？\n" + name + "\n" + scope)) return;

  setAudioDeletionPending(true);
  set("audioManagementStatus", cloud ? "正在刪除雲端音檔…" : "正在刪除這台裝置的音檔…");
  const operation = async () => {
    try {
      if (cloud) {
        if (config !== credentials) throw new Error("同步設定已變更，請再試一次。");
        const result = await libraryRequest(credentials, "audioDelete", { bookId: entry.id, id: selected.id });
        if (result.deleted !== true) throw new Error("請更新 Apps Script 部署後再試。");
      }
      await forgetTracks(entry, new Set([selected.id]));
      if (book === entry) {
        showTrackSyncStatus("");
        set("audioManagementStatus", cloud ? "已刪除此裝置和雲端的音檔。" : "已刪除此裝置的音檔。");
      }
    } catch (error) {
      if (book === entry) set("audioManagementStatus", "音檔刪除未完成。請再試一次。 " + error.message);
    } finally {
      setAudioDeletionPending(false);
    }
  };
  audioSyncQueue = audioSyncQueue.then(operation, operation);
}

$("deleteTrack").onclick = () => deleteAudioTrack(track);

async function openBook(entry) {
  if (book?.id === entry.id) return;
  if (book) {
    void syncBook(book);
  }
  generation?.abort();
  releaseTrack();
  tracks = new Map();
  nextPlayback = undefined;
  dismissedNextTrack = undefined;
  book = entry;
  void openProduction(entry);
  readingCachedTracks = true;
  showTracks();
  position = validPosition(entry, positions[entry.id]) ? positions[entry.id] : newPosition();
  openFalBook(entry);
  localStorage.setItem("selected", entry.id);
  $("empty").hidden = true;
  $("bookFeature").hidden = false;
  $("generationOptions").open = false;
  updateTrackAvailability();
  set("title", entry.title);
  set("featureTitle", entry.title);
  set("playerTitle", entry.title);
  set("miniTitle", entry.title);
  set("author", entry.author);
  clearCloudVoices();
  for (const id of ["syncStatus", "audioStatus", "audioManagementStatus"]) set(id, "");
  showTrackSyncStatus("");
  $("chapter").replaceChildren(...entry.sections.map((_, index) => new Option(chapterDisplayTitle(entry, index), index)));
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
  } finally {
    if (book === entry) {
      readingCachedTracks = false;
      updateBookTracksStatus();
    }
  }
}

function jump(next, fromText = false) {
  if (!next) return;
  if (fromText && track?.importedAudio && !audio.paused && !audio.ended) {
    remember(next, true);
    return;
  }
  if (fromText && track && !audio.paused && !audio.ended) {
    const seconds = trackTime(track, next);
    if (seconds === null) {
      set("trackStatus", "目前播放的音檔未包含這一段。");
      return;
    }
    set("trackStatus", "");
    awaitingTrackResume = false;
    audio.currentTime = seconds;
    remember(next, true);
    updateTrackControls();
    publishTrackPosition(seconds, true);
    return;
  }
  pauseAudio();
  remember(next, true);
}

function saveAudio(force = false) {
  if (!track || track.importedAudio || !audioActive || audio.ended) return;
  if (!force && Math.abs(audio.currentTime - lastSavedSecond) < 3) return;
  lastSavedSecond = audio.currentTime;
  remember(trackPosition(track, audio.currentTime), force);
}

function syncLibrary(manual = false) {
  const credentials = config;
  if (!libraryReady || !credentials.endpoint) {
    if (manual) set("librarySyncStatus", "請先開啟「同步設定」。書籍仍可在這台裝置使用。");
    return;
  }
  const operation = async () => {
    if (credentials !== config) return;
    librarySyncing = true;
    $("syncLibrary").disabled = true;
    if (manual || !$("librarySyncStatus").textContent) set("librarySyncStatus", "正在同步雲端書架…");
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
          remote.add(id);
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
      if (failures) {
        set("librarySyncStatus", "有 " + failures + " 本書尚未完成雲端同步，可點「同步書架」重試。");
      } else if (!remote.size) {
        set("librarySyncStatus", books.length
          ? "已連上雲端，但雲端書架目前沒有書。舊版匯入的書，可用 10 MB 以內的原 EPUB 重新匯入一次。"
          : "已連上雲端，但雲端書架目前沒有書。請在原本有書的裝置使用同一組設定，再點「同步書架」。");
      } else {
        set("librarySyncStatus", added ? "雲端書架已同步，下載了 " + added + " 本書。" : "雲端書架已同步。");
      }
    } catch (error) {
      if (credentials === config) {
        set("librarySyncStatus", navigator.onLine
          ? "雲端書架同步未完成。可點「同步書架」重試。 " + error.message
          : "目前離線，仍可使用本機書籍。連線後會再嘗試同步。");
      }
    } finally {
      librarySyncing = false;
      $("syncLibrary").disabled = false;
    }
  };
  libraryQueue = libraryQueue.then(operation, operation);
  return libraryQueue;
}

function updateLibrarySyncButton() {
  set("syncLibrary", config.endpoint ? "同步書架" : "設定跨裝置同步");
}

$("syncLibrary").onclick = () => {
  if (!config.endpoint) {
    showSyncSettings();
    return;
  }
  void syncLibrary(true);
  void syncAudio(book);
};

function validCloudClip(entry, item) {
  return typeof item?.id === "string" && /^[a-f0-9-]{36}$/.test(item.id) &&
    Number.isInteger(item.parts) && item.parts > 0 && item.parts <= 64 &&
    item.metadata?.version === trackVersion() &&
    (!item.metadata.importedAudio || Boolean(importedAudioType(item.metadata.importedAudio.name))) &&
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
    updateBookTracksStatus();
    try {
      const { clips, deletedIds = [], position: remote } = await libraryRequest(credentials, "audioList", { bookId: entry.id });
      if (book !== entry || config !== credentials) return;
      if (!Array.isArray(clips) || !Array.isArray(deletedIds)) throw new Error("雲端音檔清單格式不正確。");
      const deleted = new Set(deletedIds.filter(id => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id)));
      const localBookmark = readLocal("cloudTrackPosition:" + entry.id, null);
      const localSelection = readLocal("selectedTrack:" + entry.id, null);
      const removed = new Set([...deleted].filter(id => tracks.has(id) || localBookmark?.id === id || localSelection === id));
      if (removed.size) await forgetTracks(entry, removed);
      if (book !== entry || config !== credentials) return;
      const remoteIds = new Set(clips.map(item => item?.id));
      const available = clips.filter(item => validCloudClip(entry, item) && !deleted.has(item.id));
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
        if (!prepared.bookId || remoteIds.has(prepared.id) || deleted.has(prepared.id)) continue;
        showTrackSyncStatus("正在上傳音檔。請保持網頁開啟，直到顯示「音檔已同步」。", true);
        await uploadAudio(credentials, prepared);
      }
      if (book === entry && config === credentials) showTrackSyncStatus(tracks.size ? "音檔已同步。" : "");
    } catch (error) {
      if (book === entry && config === credentials) showTrackSyncStatus("音檔同步未完成。 " + error.message);
    } finally {
      syncingAudioEntry = undefined;
      if (book === entry) updateBookTracksStatus();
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
  if (remote === null || !tracks.has(remote?.id) || !audio.paused ||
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

$("emptyImport").onclick = $("import").onclick = () => $("file").click();
$("file").onchange = async () => {
  const [file] = $("file").files;
  if (!file) return;
  $("emptyImport").disabled = $("import").disabled = true;
  set("libraryStatus", "正在讀取 EPUB…");
  try {
    const imported = await readEpub(file);
    await storeRequest("books", "put", imported);
    if (!books.some(entry => entry.id === imported.id)) books.unshift(imported);
    await openBook(books.find(entry => entry.id === imported.id));
    showView("reader");
    $("productionOptions").open = true;
    const localSuccess = "已匯入「" + imported.title + "」，可開始閱讀或生成音檔。";
    if (file.size > EPUB_SYNC_LIMIT) {
      set("libraryStatus", localSuccess + " 此 EPUB 超過 10 MB，僅儲存在這台裝置。");
    } else {
      set("libraryStatus", localSuccess);
      try {
        await storeRequest("pendingEpub", "put", { id: imported.id, file });
        if (config.endpoint) void syncLibrary(true);
      } catch {
        set("libraryStatus", localSuccess + " 無法保留上傳用的 EPUB。如需跨裝置同步，請重新匯入。");
      }
    }
  } catch (error) {
    set("libraryStatus", "匯入失敗。 " + (error.message || error));
  } finally {
    $("file").value = "";
    $("emptyImport").disabled = $("import").disabled = false;
  }
};
$("chapter").onchange = () => jump({ section: Number($("chapter").value), chunk: 0, fraction: 0 });
const chapterText = $("chapterText");
chapterText.addEventListener("focusin", event => {
  if (event.target instanceof HTMLButtonElement) setParagraphTabStop(event.target);
});
chapterText.addEventListener("focusout", event => {
  if (!chapterText.contains(event.relatedTarget)) setParagraphTabStop(highlightedText);
});
chapterText.onkeydown = event => {
  const paragraph = event.target;
  if (!(paragraph instanceof HTMLButtonElement) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

  let next;
  switch (event.key) {
    case "ArrowUp": next = paragraph.previousElementSibling; break;
    case "ArrowDown": next = paragraph.nextElementSibling; break;
    case "Home": next = chapterText.firstElementChild; break;
    case "End": next = chapterText.lastElementChild; break;
    default: return;
  }
  event.preventDefault();
  focusParagraph(next);
};
$("findPosition").onclick = () => focusParagraph(highlightedText);
$("previous").onclick = () => jump(neighbor(-1));
$("next").onclick = () => jump(neighbor(1));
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

function newestAudioTrack() {
  let newest;
  for (const candidate of tracks.values()) {
    if (candidate.importedAudio) continue;
    if (!newest || (candidate.createdAt || 0) >= (newest.createdAt || 0)) newest = candidate;
  }
  return newest;
}

function updateNextTrackPrompt() {
  const newest = newestAudioTrack();
  const queued = nextPlayback && (nextPlayback.from === newest || nextPlayback.prepared === newest)
    ? nextPlayback : undefined;
  const hasNext = Boolean(newest && !track?.importedAudio && !newest.production && book.sections[newest.next.section]?.chunks[newest.next.chunk]);
  const canOffer = hasNext && dismissedNextTrack !== newest;
  const preparing = Boolean(queued && !queued.failed);
  $("nextTrackPrompt").hidden = !canOffer && !preparing;
  $("queueNextTrack").hidden = !canOffer || preparing;
  $("dismissNextTrack").hidden = !canOffer || preparing;
  $("queueNextTrack").disabled = Boolean(generation);
  const ready = queued?.prepared && queued.from === track
    ? "下一段已就緒，這段播完後會接著播放。" : queued?.message;
  set("nextTrackStatus", ready || (canOffer ? "要從這本書最新生成的音檔結尾，接著準備約 10 分鐘嗎？" : ""));
}

$("cancelAudioStart").onclick = () => $("audioStartDialog").close();

function confirmAudioStart(entry, start, minutes, onConfirm) {
  const text = entry?.sections[start?.section]?.chunks[start?.chunk];
  if (!text) return;
  const excerpt = [...text.replace(/\s+/g, " ").trim()];
  set("audioStartLocation", chapterDisplayTitle(entry, start.section) + " · 第 " + (start.chunk + 1) + " 段");
  set("audioStartExcerpt", excerpt.slice(0, 160).join("") + (excerpt.length > 160 ? "…" : ""));
  set("confirmAudioStart", "確認生成約 " + minutes + " 分鐘");
  const dialog = $("audioStartDialog");
  $("audioStartForm").onsubmit = event => {
    event.preventDefault();
    dialog.close();
    if (book === entry && !generation) onConfirm();
  };
  dialog.showModal();
}

function playQueuedTrack() {
  const queued = nextPlayback;
  if (!queued?.prepared || queued.from !== track || !audio.ended || !tracks.has(queued.prepared.id)) return false;
  saveAudioPreference("trackProgress:" + queued.prepared.id, 0);
  attachTrack(tracks.get(queued.prepared.id));
  const selected = track;
  void audio.play().catch(error => {
    if (track === selected && error.name !== "AbortError") set("trackStatus", "下一段已就緒，請按播放繼續。");
  });
  return true;
}

$("dismissNextTrack").onclick = () => {
  dismissedNextTrack = newestAudioTrack();
  updateNextTrackPrompt();
};

function confirmNextTrack() {
  const from = newestAudioTrack();
  if (!from || from.production || track?.importedAudio || generation) return;
  const start = { ...from.next };
  confirmAudioStart(book, start, 10, () => {
    if (newestAudioTrack() !== from) {
      confirmNextTrack();
      return;
    }
    const queued = { from, message: "正在準備下一段，可繼續播放目前的音檔。" };
    nextPlayback = queued;
    const cached = [...tracks.values()].find(candidate => {
      if (candidate === from || candidate.voice !== from.voice) return false;
      const first = candidate.cues[0];
      return first.section === start.section && first.chunk === start.chunk;
    });
    if (cached) finishNextTrack(queued, cached);
    else void generateAudio(start, 10, queued);
  });
}

$("queueNextTrack").onclick = confirmNextTrack;

function finishNextTrack(queued, prepared) {
  if (nextPlayback !== queued) return;
  queued.prepared = prepared;
  queued.message = "下一段已就緒，可在「書籍音檔」開啟。";
  updateNextTrackPrompt();
  if (audio.ended) playQueuedTrack();
}

$("prepare").onclick = () => {
  if (generation) {
    generation.abort();
    void updateAudioWakeLock();
    set("audioStatus", "正在取消生成…");
    return;
  }
  const start = { ...position };
  const minutes = Number($("length").value);
  confirmAudioStart(book, start, minutes, () => {
    clearVoicePreview();
    pauseAudio();
    void generateAudio(start, minutes);
  });
};

const openProduction = setupProduction(() => config, (entry, part, voice) => {
  if (book !== entry) return;
  if (generation) { set("productionAudioStatus", "有音檔正在生成，請等它完成或先取消。"); return; }
  confirmAudioStart(entry, part.start, Math.max(1, Math.round(part.minutes)), () => {
    clearVoicePreview();
    pauseAudio();
    void generateAudio(part.start, part.minutes, undefined, { part, voice });
  });
}, () => {
  if (!activeProduction || activeProduction !== book || !generation) return false;
  generation.abort();
  set("productionAudioStatus", "正在取消生成…");
  return true;
});

async function generateAudio(start, minutes, queued, production) {
  const entry = book;
  const voiceName = production ? "" : queued ? queued.from.voice : $("audioVoice").value;
  const credentials = config;
  const completionSound = !queued && voiceName ? prepareCompletionSound() : undefined;
  const controller = new AbortController();
  generation = controller;
  const statusId = production ? "productionAudioStatus" : "audioStatus";
  if (production) {
    activeProduction = entry;
    set("productionGenerate", "取消生成");
    set(statusId, "正在準備 " + production.part.title + "…");
  }
  void updateAudioWakeLock();
  set("prepare", "取消生成");
  updateNextTrackPrompt();
  const progress = message => {
    if (entry !== book || controller.signal.aborted) return;
    if (!queued) set(statusId, message);
    else if (nextPlayback === queued) {
      queued.message = "下一段 · " + message;
      updateNextTrackPrompt();
    }
  };
  try {
    let voice = cloudVoices.find(item => item.name === voiceName);
    if (voiceName && !voice) {
      const available = await fetchCloudVoices(credentials, entry.language);
      controller.signal.throwIfAborted();
      voice = available.find(item => item.name === voiceName);
      if (!voice) throw new Error("目前無法使用這段音檔的 Google 聲音。");
    }
    const prepared = await renderTrack(entry, start, minutes, controller.signal, progress, production?.voice || (voice ? {
      name: voice.name,
      batch: (texts, signal) => synthesizeCloudBatch(credentials, voice, texts, signal),
    } : undefined), production?.part.end);
    controller.signal.throwIfAborted();
    prepared.bookId = entry.id;
    prepared.id = crypto.randomUUID();
    prepared.createdAt = Date.now();
    if (production) prepared.production = { title: production.part.title };
    if (entry === book) {
      tracks.set(prepared.id, prepared);
      const keepPlaying = !audio.paused;
      showTracks();
      if (queued) finishNextTrack(queued, prepared);
      else {
        if (!keepPlaying && track !== prepared) attachTrack(prepared);
        set(statusId, production ? production.part.title + " 已完成，可從「書籍音檔」播放。" : "音檔已就緒，可開啟播放器。");
        completionSound?.(true);
      }
    }
    await storeRequest("audio", "put", prepared).catch(() => {
      if (entry === book) set(statusId, "音檔可在這次工作階段播放。瀏覽器空間不足，無法保留快取。");
    });
    void syncAudio(entry);
  } catch (error) {
    completionSound?.(false);
    if (entry !== book) return;
    if (!queued) set(statusId, controller.signal.aborted ? "已取消生成。" : "無法生成音檔。 " + error.message);
    else if (nextPlayback === queued) {
      queued.failed = true;
      queued.message = controller.signal.aborted ? "已取消準備下一段。" : "下一段生成失敗，可再試一次。 " + error.message;
    }
  } finally {
    generation = undefined;
    if (production) {
      activeProduction = undefined;
      set("productionGenerate", "生成所選 Part");
    }
    void updateAudioWakeLock();
    set("prepare", "生成音檔");
    updateNextTrackPrompt();
  }
}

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
  const playing = Boolean(track) && !audio.paused && !audio.ended;
  for (const id of ["trackPlay", "miniPlay"]) {
    $(id).dataset.playing = String(playing);
    $(id).setAttribute("aria-label", playing ? "暫停" : "播放");
  }
  $("miniBack").disabled = $("miniForward").disabled = !duration;
  const progress = duration ? Math.floor(elapsed * 100 / duration) : 0;
  trackSeek.style.setProperty("--progress", progress + "%");
  $("featureProgress").value = $("miniProgress").value = progress;
  set("featurePercent", progress + "%");
  set("miniElapsed", timeLabel(elapsed));
  if (track && book) {
    const chapter = chapterDisplayTitle(book, trackPosition(track, elapsed).section);
    if ($("playerChapter").textContent !== chapter) set("playerChapter", chapter);

  }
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
  if (!track || !audio.ended) return;
  saveAudioPreference("trackProgress:" + track.id, 0);
  publishTrackPosition(0, true);
  audioActive = false;
  if (track.importedAudio) {
    set("trackStatus", "這個音檔已播完。");
    return;
  }
  if (track.next.section < book.sections.length) {
    const next = track.next;
    remember(next, true);
    if (playQueuedTrack()) return;
    set("audioStatus", nextPlayback?.from === track ? "" : track.production
      ? "這個 Part 已播完，可從「書籍音檔」選擇其他 Part。" : "這段音檔已播完，可準備下一段。");
  } else {
    const final = trackPosition(track, audio.duration);
    remember(final, true);
    set("audioStatus", "已播完這本書。");
  }
};
audio.onerror = () => { if (track) set("trackStatus", track.importedAudio
  ? "瀏覽器無法播放這個音檔。請試用 MP3 或 WAV。" : "瀏覽器無法開啟這段音檔，請重新生成。"); };

const openFalBook = setupFalVoice(() => config, () => position, chapterDisplayTitle, async (entry, clip) => {
  if (book !== entry) return;
  if (!validCloudClip(entry, clip)) throw new Error("音檔已存到 Drive，但書籍段落無法對應。");
  await syncAudio(entry);
  if (book === entry && !tracks.has(clip.id)) throw new Error("音檔已存到 Drive，可稍後繼續同步。");
});

function showSyncSettings() {
  $("endpoint").value = config.endpoint || "";
  $("secret").value = config.secret || "";
  set("configStatus", "");
  $("dialog").showModal();
}

$("settings").onclick = showSyncSettings;
updateLibrarySyncButton();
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
  updateLibrarySyncButton();
  showTrackSyncStatus("");
  clearCloudVoices();
  localStorage.setItem("sync", JSON.stringify(config));
  $("dialog").close();
  if (endpoint) void syncLibrary(true);
  else set("librarySyncStatus", "已停用雲端同步。書籍與進度仍保存在這台裝置。");
  if (book) {
    set("syncStatus", endpoint ? "正在同步閱讀進度…" : "雲端同步已停用。閱讀進度仍保存在這台裝置。");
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

try {
  books = await storeRequest("books", "getAll");
  library();
  const selected = books.find(entry => entry.id === localStorage.getItem("selected")) || books[0];
  if (selected) void openBook(selected);
  libraryReady = true;
  if (config.endpoint) void syncLibrary();
  else set("librarySyncStatus", localOnlyStatus);
} catch (error) {
  set("libraryStatus", "無法開啟本機書架。 " + error.message);
}
