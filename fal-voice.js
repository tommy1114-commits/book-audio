import { libraryRequest } from "./library-sync.js?v=2026.12.12.4";
import { readLocal } from "./storage.js?v=2026.12.12.3";

const $ = id => document.getElementById(id);
const MAX_FAL_TEXT = 4500;
const FAL_JOB_WAIT_MS = 12 * 60 * 1000;
const FAL_POLL_MS = 2500;

function readingWeight(book, text) {
  const cjk = /^(zh|ja)(-|$)/i.test(book.language);
  return cjk
    ? Math.max(1, (text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length || 0) +
      (text.match(/[A-Za-z0-9]+/g)?.length || 0)) / 275
    : Math.max(1, text.trim().split(/\s+/).length) / 160;
}

export function planFalPassage(book, start, end, minutes) {
  if (!book.sections[start.section]?.chunks[start.chunk] ||
      (end && (!book.sections[end.section]?.chunks[end.chunk] ||
        end.section < start.section || (end.section === start.section && end.chunk < start.chunk))) ||
      (!end && (!Number.isFinite(minutes) || minutes <= 0))) return null;
  const clips = [];
  let total = 0;
  let text = "";
  let first;
  let last;
  const flush = () => {
    if (!text) return;
    clips.push({ start: first, last, text });
    text = "";
  };
  for (let section = start.section; section < book.sections.length; section++) {
    const chunks = book.sections[section].chunks;
    for (let chunk = section === start.section ? start.chunk : 0; chunk < chunks.length; chunk++) {
      const paragraph = chunks[chunk];
      if (paragraph.length > MAX_FAL_TEXT) throw new Error("原文單一段落超過 fal 的單檔上限。");
      if (text && text.length + 2 + paragraph.length > MAX_FAL_TEXT) flush();
      const place = { section, chunk };
      if (!text) first = place;
      text += (text ? "\n\n" : "") + paragraph;
      last = place;
      total += readingWeight(book, paragraph);
      if (end ? section === end.section && chunk === end.chunk : total >= minutes) {
        flush();
        return { start, last, minutes: total, clips };
      }
    }
  }
  flush();
  return { start, last, minutes: total, clips };
}

function clipText(entry, clip) {
  let text = "";
  for (let section = clip.start.section; section <= clip.last.section; section++) {
    const paragraphs = entry.sections[section].chunks.slice(section === clip.start.section ? clip.start.chunk : 0,
      section === clip.last.section ? clip.last.chunk + 1 : undefined);
    for (const paragraph of paragraphs) text += (text ? "\n\n" : "") + paragraph;
  }
  return text;
}

const jobKey = book => "falPassage:" + book.id;
const pause = () => new Promise(resolve => setTimeout(resolve, FAL_POLL_MS));

export function setupFalVoice(getConfig, getPosition, getChapterTitle, finishAudio) {
  let book;
  let plan;
  let active;
  const status = message => { $("falStatus").textContent = message; };

  function location(place) {
    return getChapterTitle(book, place.section) + " · 第 " + (place.chunk + 1) + " 段";
  }

  function readPlace(prefix) {
    return { section: Number($(prefix + "Chapter").value), chunk: Number($(prefix + "Paragraph").value) };
  }

  function fillParagraphs(prefix, chunk = 0) {
    const section = Number($(prefix + "Chapter").value);
    const list = $(prefix + "Paragraph");
    list.replaceChildren(...book.sections[section].chunks.map((text, index) =>
      new Option("第 " + (index + 1) + " 段 · " + [...text].slice(0, 24).join(""), index)));
    list.value = chunk;
  }

  function refresh() {
    if (!book) return;
    const running = active?.book === book;
    const pending = readLocal(jobKey(book), null);
    const byDuration = $("falMode").value === "duration";
    $("falEndFields").hidden = byDuration;
    $("falMinutesLabel").hidden = !byDuration;
    for (const id of ["falVoice", "falMode", "falMinutes", "falStartChapter", "falStartParagraph", "falEndChapter", "falEndParagraph", "falUsePosition"]) {
      $(id).disabled = running || Boolean(pending);
    }
    $("falForget").hidden = !pending || running;
    $("falPrepare").textContent = running ? "暫停等待" : pending ? "繼續查詢與生成" : "確認並生成";
    $("falPrepare").disabled = false;
    if (pending) {
      $("falSummary").textContent = "已存排程 · 完成 " + pending.index + " / " + pending.clips.length + " 個音檔";
      return;
    }
    try {
      plan = planFalPassage(book, readPlace("falStart"), byDuration ? null : readPlace("falEnd"),
        Number($("falMinutes").value));
      $("falPrepare").disabled = !plan;
      $("falSummary").textContent = plan
        ? location(plan.start) + " ～ " + location(plan.last) + " · 約 " + Math.max(1, Math.round(plan.minutes)) +
          " 分鐘 · " + plan.clips.length + " 個 MP3"
        : "結束段落要在起始段落之後。";
    } catch (error) {
      plan = undefined;
      $("falPrepare").disabled = true;
      $("falSummary").textContent = error.message;
    }
  }

  function setPlaces(place) {
    for (const prefix of ["falStart", "falEnd"]) {
      $(prefix + "Chapter").value = place.section;
      fillParagraphs(prefix, place.chunk);
    }
    refresh();
  }

  for (const prefix of ["falStart", "falEnd"]) {
    $(prefix + "Chapter").onchange = () => { fillParagraphs(prefix); refresh(); };
    $(prefix + "Paragraph").onchange = refresh;
  }
  $("falMode").onchange = $("falMinutes").onchange = refresh;
  $("falUsePosition").onclick = () => setPlaces(getPosition());
  $("falCancelConfirm").onclick = () => $("falDialog").close();
  $("falForget").onclick = () => {
    if (!book || active?.book === book) return;
    if (!window.confirm("清除這台裝置上的排程？已送出的任務可能仍在處理，已存到 Drive 的音檔會保留。")) return;
    localStorage.removeItem(jobKey(book));
    status("");
    refresh();
  };

  $("falPrepare").onclick = () => {
    if (!book) return;
    if (active?.book === book) {
      active.stopped = true;
      status("已要求暫停等待，原本送出的任務仍會處理。");
      return;
    }
    const config = getConfig();
    if (!config.endpoint) {
      status("請先設定 Apps Script 同步。");
      return;
    }
    const pending = readLocal(jobKey(book), null);
    if (pending) {
      if (pending.endpoint !== config.endpoint) {
        status("這個排程使用的是原本的 Apps Script 網址。請切回原設定後繼續。");
        return;
      }
      void run(book, config, pending);
      return;
    }
    if (!plan) return;
    const passage = plan;
    const entry = book;
    const voice = $("falVoice").value;
    $("falConfirmRange").textContent = $("falSummary").textContent + " · " + voice;
    $("falStartText").textContent = [...book.sections[passage.start.section].chunks[passage.start.chunk]].slice(0, 140).join("");
    $("falEndText").textContent = [...book.sections[passage.last.section].chunks[passage.last.chunk]].slice(-140).join("");
    $("falConfirmForm").onsubmit = event => {
      event.preventDefault();
      $("falDialog").close();
      if (entry !== book || getConfig() !== config || active?.book === entry) return;
      const job = { endpoint: config.endpoint, voice, index: 0,
        clips: passage.clips.map(({ start, last }) => ({ start, last, id: crypto.randomUUID() })) };
      try { localStorage.setItem(jobKey(entry), JSON.stringify(job)); }
      catch { status("無法儲存排程，請檢查瀏覽器儲存空間。"); return; }
      void run(entry, config, job);
    };
    $("falDialog").showModal();
  };

  async function run(entry, config, job) {
    const task = { book: entry, stopped: false };
    active = task;
    refresh();
    const ready = () => !task.stopped && book === entry && getConfig() === config;
    try {
      while (ready() && job.index < job.clips.length) {
        const clip = job.clips[job.index];
        const payload = { bookId: entry.id, id: clip.id };
        const current = job.index + 1;
        status("正在查詢第 " + current + " / " + job.clips.length + " 個 MP3…");
        let result = await libraryRequest(config, "falStatus", payload);
        if (!ready()) break;
        if (result.state === "missing" || result.state === "rejected") {
          await libraryRequest(config, "falSubmit", { ...payload, voice: job.voice, start: clip.start,
            last: clip.last, language: entry.language, text: clipText(entry, clip) });
          if (!ready()) break;
          result = { state: "queued" };
        }
        const deadline = Date.now() + FAL_JOB_WAIT_MS;
        while (ready() && ["queued", "starting"].includes(result.state) && Date.now() < deadline) {
          await pause();
          if (!ready()) break;
          result = await libraryRequest(config, "falStatus", payload);
        }
        if (!ready()) break;
        if (result.state === "failed") throw new Error("fal 回報這個音檔未能生成。可清除排程後重新選擇範圍。");
        if (result.state !== "complete") throw new Error("目前還無法確認結果。可繼續查詢這筆排程。");
        if (typeof result.driveUrl === "string" && /^https:\/\/drive\.google\.com\//.test(result.driveUrl)) {
          $("falDriveFile").href = result.driveUrl;
          $("falDriveFile").hidden = false;
        }
        status("第 " + current + " 個 MP3 已存到雲端，正在更新書籍音檔…");
        await finishAudio(entry, result.clip);
        job.index++;
        localStorage.setItem(jobKey(entry), JSON.stringify(job));
        if (ready()) refresh();
      }
      if (job.index === job.clips.length) {
        localStorage.removeItem(jobKey(entry));
        if (book === entry) status(job.clips.length + " 個 MP3 已存到 Google Drive，可在書籍音檔播放。");
      } else if (book === entry) status("已暫停等待。回來可繼續查詢。");
    } catch (error) {
      if (book === entry) status(error.message);
    } finally {
      if (active === task) {
        active = undefined;
        if (book === entry) refresh();
      }
    }
  }

  return entry => {
    if (active) active.stopped = true;
    book = entry;
    $("falDriveFile").hidden = true;
    status("");
    for (const prefix of ["falStart", "falEnd"]) {
      $(prefix + "Chapter").replaceChildren(...entry.sections.map((_, index) => new Option(getChapterTitle(entry, index), index)));
    }
    setPlaces(getPosition() || { section: 0, chunk: 0 });
  };
}

