import { storeRequest } from "./storage.js?v=2026.12.12.3";
import { analyzeProductionBatch, synthesizeProductionBatch } from "./cloud-voice.js?v=2026.12.12.3";

const $ = id => document.getElementById(id);
const VOICES = [
  "Charon", "Kore", "Puck", "Aoede", "Fenrir", "Leda", "Orus", "Zephyr",
  "Achernar", "Achird", "Algenib", "Algieba", "Alnilam", "Autonoe", "Callirrhoe", "Despina",
  "Enceladus", "Erinome", "Gacrux", "Iapetus", "Laomedeia", "Pulcherrima", "Rasalgethi",
  "Sadachbia", "Sadaltager", "Schedar", "Sulafat", "Umbriel", "Vindemiatrix", "Zubenelgenubi",
];
const GENRES = ["novel", "reflection", "reference"];
const SCAN_SCOPES = { first: "第一個 Part", quarter: "前四分之一", half: "前半本", full: "全書" };
const SCAN_BATCH = 36;
const ROLES = { maleLead: "男主角", femaleLead: "女主角", supporting: "配角" };
const QUOTES = { "「": "」", "『": "』", "“": "”", '"': '"' };
const NARRATOR = { id: "narrator", name: "旁白", voice: "Charon" };
const EMOTIONS = new Set(["neutral", "warm", "joyful", "tense", "sad", "angry", "surprised", "reflective", "clear"]);

export function productionOutline(book) {
  const paragraphs = [];
  const chapters = [];
  const cjk = /^(zh|ja)(-|$)/i.test(book.language);
  const units = [];
  let minutes = 0;
  let length = 0;
  for (const [section, chapter] of book.sections.entries()) {
    let quote = "";
    const start = minutes;
    for (const [chunk, text] of chapter.chunks.entries()) {
      const amount = cjk
        ? (text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length || 0) +
          (text.match(/[a-z0-9]+/gi)?.length || 0)
        : (text.trim().split(/\s+/).length || 0);
      const weight = Math.max(amount, 1) / (cjk ? 275 : 160);
      const from = units.length;
      let buffer = "";
      const append = () => {
        if (buffer.trim()) units.push({ text: buffer.trim(), dialogue: Boolean(quote) });
        buffer = "";
      };
      for (const character of text) {
        const closing = QUOTES[character];
        if (character === quote) {
          buffer += character;
          append();
          quote = "";
        } else if (!quote && closing) {
          append();
          quote = closing;
          buffer = character;
        } else buffer += character;
      }
      append();
      if (from === units.length) units.push({ text, dialogue: false });
      paragraphs.push({ section, chunk, from, to: units.length, weight });
      length += amount;
      minutes += weight;
    }
    chapters.push({ title: chapter.title || "第 " + (section + 1) + " 章", minutes: minutes - start });
  }
  return { paragraphs, chapters, units, minutes, length, measure: cjk ? "字" : "詞" };
}

export function planParts(outline, count) {
  const { paragraphs, chapters } = outline;
  if (!Number.isInteger(count) || count < 1 || count > paragraphs.length) return [];
  const edges = [0];
  const prefix = [0];
  for (const { weight } of paragraphs) prefix.push(prefix.at(-1) + weight);
  for (let part = 1, cut = 1; part < count; part++) {
    const minimum = edges.at(-1) + 1;
    const maximum = paragraphs.length - (count - part);
    const target = prefix.at(-1) * part / count;
    cut = Math.min(maximum, Math.max(minimum, cut));
    while (cut < maximum && prefix[cut + 1] - target < target - prefix[cut]) cut++;
    let boundary = cut;
    let boundaryDistance = prefix.at(-1) / count * .12;
    for (let i = Math.max(minimum, cut - 30); i <= Math.min(maximum, cut + 30); i++) {
      const distance = Math.abs(prefix[i] - target);
      if (paragraphs[i].chunk === 0 && distance <= boundaryDistance) {
        boundary = i;
        boundaryDistance = distance;
      }
    }
    edges.push(boundary);
  }
  edges.push(paragraphs.length);
  return edges.slice(0, -1).map((first, index) => {
    const after = edges[index + 1];
    const start = paragraphs[first];
    const last = paragraphs[after - 1];
    const next = paragraphs[after];
    return { start, end: next || { section: chapters.length, chunk: 0 }, last, first, after,
      title: "Part " + (index + 1) + " / " + count, minutes: prefix[after] - prefix[first] };
  });
}

function duration(minutes) {
  const rounded = Math.max(1, Math.round(minutes));
  const remainder = rounded % 60;
  return rounded < 60 ? rounded + " 分鐘" : Math.floor(rounded / 60) + " 小時" + (remainder ? " " + remainder + " 分鐘" : "");
}

export function analysisLimit(outline, scope, parts) {
  if (!outline.paragraphs.length) return 0;
  if (scope === "full") return outline.units.length;
  const first = scope === "first" ? parts?.[0] :
    planParts(outline, Math.min(outline.paragraphs.length, scope === "half" ? 2 : 4))[0];
  return first ? outline.paragraphs[first.after - 1].to : 0;
}

function freshPlan(id) {
  return { id, genre: "novel", count: null, scope: "quarter", casts: [{ ...NARRATOR }], labels: [], scene: "" };
}

function defaultVoice(role, casts) {
  const candidates = role === "maleLead" ? ["Puck", "Fenrir", "Orus"]
    : role === "femaleLead" ? ["Kore", "Aoede", "Leda", "Zephyr"] : VOICES;
  return candidates.find(name => !casts.some(cast => cast.voice === name)) || candidates[0];
}

export function applyAnalysis(state, result, size) {
  if (!Array.isArray(result?.roles) || !Array.isArray(result.labels) || result.labels.length !== size ||
      result.labels.some((label, index) => label?.index !== index || typeof label.role !== "string" || !EMOTIONS.has(label.emotion))) {
    throw new Error("角色標註不完整，請重試這批。");
  }
  for (const role of state.genre === "novel" ? result.roles : []) {
    if (!Object.hasOwn(ROLES, role?.kind) || typeof role.name !== "string" || !role.name.trim() ||
        !/^r(?:[1-9]|1[0-9]|20)$/.test(role.id)) continue;
    const existing = state.casts.find(cast => cast.id === role.id);
    if (existing) {
      if (existing.name === role.name.trim() && existing.kind === "supporting") existing.kind = role.kind;
    } else state.casts.push({ id: role.id, name: role.name.trim().slice(0, 44), kind: role.kind,
      voice: defaultVoice(role.kind, state.casts) });
  }
  state.labels.push(...result.labels.map(({ role, emotion }) =>
    [state.genre === "novel" && state.casts.some(cast => cast.id === role) ? role : "narrator", emotion]));
  state.scene = typeof result.scene === "string" ? result.scene.slice(0, 300) : "";
}

export function setupProduction(getConfig, generate, cancel) {
  let book;
  let outline;
  let state;
  let job;
  let parts;
  function save(snapshot = state) {
    if (!snapshot) return Promise.resolve();
    return storeRequest("productions", "put", snapshot).catch(() => {
      if (state === snapshot) $("productionStatus").textContent = "這台裝置的儲存空間不足，製作設定可能無法保留。";
    });
  }

  function showParts() {
    parts = planParts(outline, state.count);
    const select = $("productionPart");
    const selected = select.selectedIndex;
    select.replaceChildren(...parts.map(part => {
      const from = outline.chapters[part.start.section].title;
      const to = outline.chapters[part.last.section].title;
      const range = from === to ? from : from + " ～ " + to;
      return new Option(part.title + " · " + range + " · 約 " + duration(part.minutes));
    }));
    if (parts[selected]) select.selectedIndex = selected;
    showPartRange();
    showScanPlan();
  }

  function showPartRange() {
    const part = parts?.[$("productionPart").selectedIndex];
    const ready = part && outline.paragraphs[part.after - 1].to <= state.labels.length;
    $("productionGenerate").disabled = !ready || Boolean(job);
    $("productionRange").textContent = part
      ? "第 " + (part.start.section + 1) + " 章第 " + (part.start.chunk + 1) + " 段 ～ 第 " +
        (part.last.section + 1) + " 章第 " + (part.last.chunk + 1) + " 段" +
        (ready ? "" : "。完成這個 Part 的分析後即可生成。") : "";
  }

  function showCast() {
    $("productionCast").replaceChildren(...state.casts.map(cast => {
      const label = document.createElement("label");
      label.textContent = cast.name + (cast.kind ? " · " + ROLES[cast.kind] : "");
      const choice = document.createElement("select");
      choice.replaceChildren(...VOICES.map(voice => new Option(voice, voice)));
      choice.value = cast.voice;
      choice.disabled = Boolean(job);
      choice.onchange = () => { cast.voice = choice.value; void save(); };
      label.append(choice);
      return label;
    }));
  }

  function showScanPlan() {
    const target = analysisLimit(outline, state.scope, parts);
    const pending = Math.max(0, target - state.labels.length);
    const batches = Math.ceil(pending / SCAN_BATCH);
    const count = parts.filter(part => outline.paragraphs[part.after - 1].to <= state.labels.length).length;
    const seconds = state.analysisBatchMs > 0 ? state.analysisBatchMs / 1000 * batches : 0;
    const format = seconds => seconds < 60 ? Math.max(1, Math.ceil(seconds)) + " 秒" : duration(Math.ceil(seconds / 60));
    const eta = !batches ? "選定範圍已完成" : seconds
      ? "預估剩餘約 " + format(seconds) + "（依實際速度更新）"
      : "預估剩餘 " + format(batches * 8) + " ～ " + format(batches * 25) + "（第一批完成後會更新）";
    $("productionScanEstimate").textContent = eta + " · 這次範圍 " + target.toLocaleString("zh-TW") +
      " 個朗讀段落 · 已可生成 " + count + " / " + parts.length + " 個 Part";
    $("productionScan").disabled = !job && !pending;
    $("productionRescan").hidden = Boolean(job) || !target || Boolean(pending);
    return target;
  }

  function refresh() {
    $("productionGenre").disabled = $("productionScope").disabled = $("productionCount").disabled = Boolean(job);
    $("productionScan").textContent = job ? "停止分析" : state.labels.length ? "繼續分析" : "開始分析";
    showScanPlan();
    showCast();
    showPartRange();
  }

  $("productionGenre").onchange = () => {
    if (!state || job) return;
    const { count, scope, analysisBatchMs } = state;
    state = { ...freshPlan(book.id), genre: $("productionGenre").value, count, scope, analysisBatchMs };
    $("productionStatus").textContent = "已變更類型，可開始分析。";
    refresh();
    void save();
  };

  $("productionScope").onchange = () => {
    if (!state || job || !Object.hasOwn(SCAN_SCOPES, $("productionScope").value)) return;
    state.scope = $("productionScope").value;
    $("productionStatus").textContent = "";
    refresh();
    void save();
  };

  $("productionCount").oninput = () => {
    if (!state) return;
    const count = $("productionCount").valueAsNumber;
    if (!Number.isInteger(count) || count < 1 || count > outline.paragraphs.length) return;
    state.count = count;
    showParts();
    void save();
  };
  $("productionCount").onchange = () => { if (state) $("productionCount").value = state.count; };
  $("productionPart").onchange = showPartRange;

  $("productionScan").onclick = () => job ? job.abort() : runAnalysis(false);
  $("productionRescan").onclick = () => runAnalysis(true);

  async function runAnalysis(restart) {
    if (!state || job) return;
    const target = analysisLimit(outline, state.scope, parts);
    if (!target || (!restart && state.labels.length >= target)) return;
    const config = getConfig();
    if (!config.endpoint) {
      $("productionStatus").textContent = "請先設定 Apps Script 同步並啟用 Vertex AI。";
      return;
    }
    const repeat = restart ? "重新分析會替換這本書之前的分析結果。" : "";
    if (!window.confirm(repeat + "將分批把「" + SCAN_SCOPES[state.scope] +
        "」尚未分析的段落送給 Gemini 判讀語氣與角色，可能計費。要開始嗎？")) return;
    if (restart) {
      const { genre, count, scope, analysisBatchMs } = state;
      state = { ...freshPlan(book.id), genre, count, scope, analysisBatchMs };
    }
    const current = state;
    const content = outline.units;
    const controller = new AbortController();
    job = controller;
    $("productionStatus").textContent = "正在送出第一批分析請求…";
    refresh();
    try {
      while (current.labels.length < target) {
        const offset = current.labels.length;
        const batch = content.slice(offset, Math.min(offset + SCAN_BATCH, target));
        const started = performance.now();
        const result = await analyzeProductionBatch(config, current.genre, batch,
          current.casts.filter(cast => cast.kind).map(({ id, name, kind }) => ({ id, name, kind })),
          current.scene, controller.signal);
        controller.signal.throwIfAborted();
        applyAnalysis(current, result, batch.length);
        const elapsed = performance.now() - started;
        current.analysisBatchMs = current.analysisBatchMs > 0 ? current.analysisBatchMs * .72 + elapsed * .28 : elapsed;
        if (state === current) {
          $("productionStatus").textContent = "已分析 " + current.labels.length + " / " + target + " 個朗讀段落";
          showScanPlan();
        }
        if (!offset || Math.floor(offset / 360) !== Math.floor(current.labels.length / 360)) await save(current);
      }
      if (state === current) $("productionStatus").textContent = "「" + SCAN_SCOPES[current.scope] +
        "」分析完成。可以生成已涵蓋的 Part。";
    } catch (error) {
      if (state === current) $("productionStatus").textContent = controller.signal.aborted
        ? "已暫停分析。可從上次進度繼續。" : "分析暫停，可續跑。 " + error.message;
    } finally {
      await save(current);
      if (job === controller) {
        job = undefined;
        refresh();
      }
    }
  }

  $("productionGenerate").onclick = () => {
    if (cancel()) return;
    const config = getConfig();
    const part = parts?.[$("productionPart").selectedIndex];
    if (!part || !state || outline.paragraphs[part.after - 1].to > state.labels.length) return;
    if (!config.endpoint) {
      $("productionStatus").textContent = "請先設定 Apps Script 同步並啟用 Gemini 語音合成。";
      return;
    }
    const entry = book;
    const project = state;
    const content = outline;
    const voices = new Map(project.casts.map(cast => [cast.id, cast.voice]));
    const batch = async (_texts, signal, cues) => {
      const clips = [];
      const units = [];
      for (const cue of cues) {
        const paragraph = content.paragraphs[offset++];
        if (paragraph.section !== cue.section || paragraph.chunk !== cue.chunk) throw new Error("分集段落位置不一致。");
        const group = [];
        clips.push(group);
        for (let index = paragraph.from; index < paragraph.to; index++) {
          const [role, emotion] = project.labels[index];
          units.push({ group, line: { text: content.units[index].text, voice: voices.get(role) || voices.get("narrator"), emotion } });
        }
      }
      for (let i = 0; i < units.length; i += 4) {
        const group = units.slice(i, i + 4);
        const waves = await synthesizeProductionBatch(config, entry.language, project.genre,
          group.map(unit => unit.line), signal);
        group.forEach((unit, index) => unit.group.push(waves[index]));
      }
      return clips;
    };
    let offset = part.first;
    generate(entry, part, { batch });
  };

  return async entry => {
    job?.abort();
    job = undefined;
    book = entry;
    state = undefined;
    outline = productionOutline(entry);
    parts = [];
    $("productionScan").disabled = true;
    $("productionGenre").disabled = $("productionScope").disabled = $("productionCount").disabled = true;
    $("productionRescan").hidden = true;
    $("productionScanEstimate").textContent = "";
    $("productionGenerate").disabled = true;
    $("productionStatus").textContent = "";
    $("productionAudioStatus").textContent = "";
    const recommended = Math.min(outline.paragraphs.length, Math.max(1, Math.round(outline.minutes / 25)));
    $("productionOverview").textContent = outline.chapters.length + " 章 · 約 " + outline.length.toLocaleString("zh-TW") +
      " " + outline.measure + " · 估計 " + duration(outline.minutes) + " · 建議分成 " + recommended + " 個 Part";
    $("productionChapters").replaceChildren(...outline.chapters.map((chapter, i) => {
      const item = document.createElement("li");
      item.textContent = "第 " + (i + 1) + " 章 · " + chapter.title + " · 約 " + duration(chapter.minutes);
      return item;
    }));
    const snapshot = await storeRequest("productions", "get", entry.id).catch(() => undefined);
    if (book !== entry) return;
    state = snapshot && GENRES.includes(snapshot.genre) && snapshot.labels?.length <= outline.units.length
      ? snapshot : freshPlan(entry.id);
    if (!Number.isInteger(state.count) || state.count < 1 || state.count > outline.paragraphs.length) state.count = recommended;
    if (!Object.hasOwn(SCAN_SCOPES, state.scope)) state.scope = "full";
    $("productionGenre").value = state.genre;
    $("productionScope").value = state.scope;
    $("productionCount").value = state.count;
    $("productionCount").max = outline.paragraphs.length;
    $("productionScan").disabled = !outline.units.length;
    showParts();
    refresh();
  };
}

