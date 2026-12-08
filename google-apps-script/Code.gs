const EPUB_SYNC_LIMIT = 10 * 1024 * 1024;
const EPUB_ID = /^[a-f0-9]{64}$/;
const TAB = "播放進度";
const HEADER = ["檔案識別碼", "章節", "段落", "段內進度", "更新時間戳"];

// Run once from the spreadsheet-bound Apps Script editor.
function setup() {
  const properties = PropertiesService.getScriptProperties();
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!spreadsheet) throw new Error("請從試算表的擴充功能選單開啟 Apps Script。");
  if (!properties.getProperty("SYNC_KEY")) {
    const seeds = Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid();
    const key = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, seeds)
      .map(byte => (byte & 255).toString(16).padStart(2, "0")).join("");
    properties.setProperty("SYNC_KEY", key);
  }
  properties.setProperty("SPREADSHEET_ID", spreadsheet.getId());
  const tab = spreadsheet.getSheetByName(TAB) || spreadsheet.insertSheet(TAB);
  if (!tab.getLastRow()) {
    tab.appendRow(HEADER);
  }
  const existing = tab.getRange(1, 1, 1, HEADER.length).getValues()[0];
  if (HEADER.some((heading, index) => existing[index] !== heading)) {
    throw new Error("「播放進度」分頁的欄位與應用程式不符。");
  }
  tab.setFrozenRows(1);
  tab.getRange("A:A").setNumberFormat("@");
  if (!properties.getProperty("EPUB_FOLDER_ID")) {
    const folder = DriveApp.createFolder("聽書架 EPUB 同步");
    properties.setProperty("EPUB_FOLDER_ID", folder.getId());
  }
}

function doPost(event) {
  try {
    const raw = event?.postData?.contents || "";
    if (!raw || raw.length > Math.ceil(EPUB_SYNC_LIMIT / 3) * 4 + 8192) return answer({ ok: false, error: "請求格式錯誤。" });
    const request = JSON.parse(raw);
    const { secret, id, position } = request;
    const properties = PropertiesService.getScriptProperties();
    const key = properties.getProperty("SYNC_KEY");
    const spreadsheetId = properties.getProperty("SPREADSHEET_ID");
    if (!key || !sameKey(key, secret)) {
      return answer({ ok: false, error: "同步密鑰錯誤，或同步服務尚未設定。" });
    }
    if (["listEpubs", "getEpub", "putEpub"].includes(request.action)) {
      return handleEpubSync(request, properties);
    }
    if (["audioList", "audioBookmark", "audioPut", "audioCommit", "audioGet", "audioPosition", "audioDelete"].includes(request.action)) {
      return handleAudioSync(request, properties);
    }
    if (raw.length > 8192) return answer({ ok: false, error: "請求格式錯誤。" });
    if (request.action === "voices" || request.action === "synthesize") return handleCloudVoice(request, properties);
    if (!spreadsheetId) return answer({ ok: false, error: "同步服務尚未設定。" });
    if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id) || (position && !valid(position))) {
      return answer({ ok: false, error: "進度格式或裝置時間有誤。" });
    }
    const lock = LockService.getScriptLock();
    lock.waitLock(5000);
    try {
      const tab = SpreadsheetApp.openById(spreadsheetId).getSheetByName(TAB);
      const rowCount = tab.getLastRow();
      const cell = rowCount > 1 && tab.getRange(2, 1, rowCount - 1, 1).createTextFinder(id).matchEntireCell(true).findNext();
      const row = cell ? cell.getRow() : rowCount + 1;
      let latest = null;
      if (cell) {
        const [section, chunk, fraction, updatedAt] = tab.getRange(row, 2, 1, 4).getValues()[0];
        latest = { section, chunk, fraction, updatedAt };
      }
      if (position && (!latest || position.updatedAt > latest.updatedAt)) {
        const { section, chunk, fraction, updatedAt } = position;
        tab.getRange(row, 1, 1, 5).setValues([[id, section, chunk, fraction, updatedAt]]);
        SpreadsheetApp.flush();
        latest = { section, chunk, fraction, updatedAt };
      }
      return answer({ ok: true, position: latest });
    } finally {
      lock.releaseLock();
    }
  } catch (error) {
    return answer({ ok: false, error: "無法讀寫試算表。請檢查部署設定後再試。" });
  }
}

function handleEpubSync(request, properties) {
  const folderId = properties.getProperty("EPUB_FOLDER_ID");
  if (!folderId) return answer({ ok: false, error: "請先在 Apps Script 執行 setup，啟用 EPUB 同步。" });
  try {
    const folder = DriveApp.getFolderById(folderId);
    if (request.action === "listEpubs") {
      const files = folder.getFiles();
      const ids = new Set();
      while (files.hasNext()) {
        const file = files.next();
        const id = file.getName().replace(/\.epub$/, "");
        if (EPUB_ID.test(id) && file.getSize() <= EPUB_SYNC_LIMIT) ids.add(id);
      }
      return answer({ ok: true, ids: [...ids] });
    }
    const { id } = request;
    if (typeof id !== "string" || !EPUB_ID.test(id)) return answer({ ok: false, error: "EPUB 識別碼不正確。" });
    const name = id + ".epub";
    if (request.action === "getEpub") {
      const files = folder.getFilesByName(name);
      if (!files.hasNext()) return answer({ ok: false, error: "雲端找不到這本 EPUB。" });
      const file = files.next();
      if (file.getSize() > EPUB_SYNC_LIMIT) return answer({ ok: false, error: "EPUB 超過 10 MB 同步上限。" });
      return answer({ ok: true, content: Utilities.base64Encode(file.getBlob().getBytes()) });
    }
    if (typeof request.content !== "string" || request.content.length > Math.ceil(EPUB_SYNC_LIMIT / 3) * 4) {
      return answer({ ok: false, error: "EPUB 格式錯誤或超過 10 MB 同步上限。" });
    }
    const bytes = Utilities.base64Decode(request.content);
    if (!bytes.length || bytes.length > EPUB_SYNC_LIMIT) return answer({ ok: false, error: "EPUB 檔案大小不符。" });
    const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes)
      .map(byte => (byte & 255).toString(16).padStart(2, "0")).join("");
    if (digest !== id) return answer({ ok: false, error: "EPUB 內容驗證失敗。" });
    const lock = LockService.getScriptLock();
    lock.waitLock(5000);
    try {
      if (!folder.getFilesByName(name).hasNext()) folder.createFile(Utilities.newBlob(bytes, "application/epub+zip", name));
    } finally {
      lock.releaseLock();
    }
    return answer({ ok: true });
  } catch {
    return answer({ ok: false, error: "無法讀寫 EPUB 同步資料夾。請確認 Apps Script 的 Drive 授權。" });
  }
}

function audioFile(folder, name) {
  const files = folder.getFilesByName(name);
  while (files.hasNext()) {
    const file = files.next();
    if (!file.isTrashed()) return file;
  }
  return null;
}

function readAudioJson(folder, name) {
  const file = audioFile(folder, name);
  return file ? JSON.parse(file.getBlob().getDataAsString()) : null;
}

function readAudioBookmark(folder) {
  if (!folder) return null;
  const bookmark = readAudioJson(folder, "position.json");
  return bookmark && !audioFile(folder, bookmark.id + ".deleted") ? bookmark : null;
}

function trashAudioClip(folder, id) {
  const marker = id + ".deleted";
  if (!audioFile(folder, marker)) folder.createFile(marker, "deleted", MimeType.PLAIN_TEXT);

  const prefix = id + ".";
  const bookmarkFile = audioFile(folder, "position.json");
  const bookmark = bookmarkFile && JSON.parse(bookmarkFile.getBlob().getDataAsString());
  const targets = [];
  const files = folder.getFiles();
  while (files.hasNext()) {
    const file = files.next();
    if (file.isTrashed()) continue;
    const name = file.getName();
    if (name === id + ".json" || (name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length)))) {
      targets.push(file);
    }
  }
  for (const file of targets) file.setTrashed(true);
  if (bookmark?.id === id) bookmarkFile.setTrashed(true);
}

function handleAudioSync(request, properties) {
  const { action, bookId, id, index, parts, position } = request;
  const clipId = /^[a-f0-9-]{36}$/;
  const folderId = properties.getProperty("EPUB_FOLDER_ID");
  if (!folderId) return answer({ ok: false, error: "請先執行 setup，啟用 Drive 同步。" });
  if (!EPUB_ID.test(bookId || "") || (!["audioList", "audioBookmark"].includes(action) && !clipId.test(id || ""))) {
    return answer({ ok: false, error: "音檔識別碼不正確。" });
  }
  const root = DriveApp.getFolderById(folderId);
  const folderName = "audio-" + bookId;
  const lock = LockService.getScriptLock();
  const writing = ["audioPut", "audioCommit", "audioPosition", "audioDelete"].includes(action);
  if (writing) lock.waitLock(5000);
  try {
    const matches = root.getFoldersByName(folderName);
    const folder = matches.hasNext() ? matches.next() : writing ? root.createFolder(folderName) : null;
    if (action === "audioDelete") {
      trashAudioClip(folder, id);
      return answer({ ok: true, deleted: true });
    }
    if (action === "audioBookmark") {
      return answer({ ok: true, position: readAudioBookmark(folder) });
    }
    if (action === "audioList") {
      const clips = [];
      const deletedIds = new Set();
      if (folder) {
        const manifests = [];
        const files = folder.getFiles();
        while (files.hasNext()) {
          const file = files.next();
          if (file.isTrashed()) continue;
          const name = file.getName();
          if (/^[a-f0-9-]{36}\.deleted$/.test(name)) deletedIds.add(name.slice(0, 36));
          else if (/^[a-f0-9-]{36}\.json$/.test(name)) manifests.push(file);
        }
        for (const file of manifests) {
          if (!deletedIds.has(file.getName().slice(0, 36))) clips.push(JSON.parse(file.getBlob().getDataAsString()));
        }
      }
      return answer({ ok: true, clips, deletedIds: [...deletedIds], position: readAudioBookmark(folder) });
    }
    if (folder && audioFile(folder, id + ".deleted")) {
      return answer({ ok: false, error: "此音檔已從雲端刪除。" });
    }
    if (action === "audioPosition") {
      if (!Number.isFinite(position?.seconds) || position.seconds < 0 || position.seconds > 7200 ||
          !Number.isSafeInteger(position.updatedAt) || position.updatedAt <= 0 || position.updatedAt > Date.now() + 300000) {
        return answer({ ok: false, error: "音檔進度格式或裝置時間有誤。" });
      }
      const previous = readAudioBookmark(folder);
      if (!previous || position.updatedAt > previous.updatedAt) {
        const text = JSON.stringify({ id, seconds: position.seconds, updatedAt: position.updatedAt });
        const existing = audioFile(folder, "position.json");
        if (existing) existing.setContent(text);
        else folder.createFile("position.json", text, MimeType.PLAIN_TEXT);
      }
      return answer({ ok: true });
    }
    const manifest = folder && readAudioJson(folder, id + ".json");
    if (action === "audioGet" || action === "audioPut") {
      if (!Number.isInteger(index) || index < 0 || index >= 64) return answer({ ok: false, error: "音檔分段編號錯誤。" });
      const name = id + "." + index;
      if (action === "audioGet") {
        const file = manifest && index < manifest.parts && audioFile(folder, name);
        if (!file) return answer({ ok: false, error: "找不到雲端音檔分段。" });
        return answer({ ok: true, content: Utilities.base64Encode(file.getBlob().getBytes()) });
      }
      const { content } = request;
      if (typeof content !== "string" || content.length > Math.ceil(8 * 1024 * 1024 / 3) * 4) {
        return answer({ ok: false, error: "音檔分段過大。" });
      }
      if (!manifest && !audioFile(folder, name)) {
        folder.createFile(Utilities.newBlob(Utilities.base64Decode(content), "application/octet-stream", name));
      }
      return answer({ ok: true });
    }
    const { metadata } = request;
    if (!Number.isInteger(parts) || parts < 1 || parts > 64 ||
        typeof metadata !== "object" || metadata === null || !Array.isArray(metadata.cues) || JSON.stringify(metadata).length > 1000000) {
      return answer({ ok: false, error: "音檔資料格式錯誤。" });
    }
    if (!manifest) {
      for (let part = 0; part < parts; part++) {
        if (!audioFile(folder, id + "." + part)) return answer({ ok: false, error: "音檔尚未完整上傳。" });
      }
      folder.createFile(id + ".json", JSON.stringify({ id, parts, metadata }), MimeType.PLAIN_TEXT);
    }
    return answer({ ok: true });
  } finally {
    if (writing) lock.releaseLock();
  }
}

function sameKey(expected, actual) {
  if (typeof actual !== "string" || expected.length !== actual.length) return false;
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ actual.charCodeAt(i);
  return difference === 0;
}

function valid(position) {
  return Number.isSafeInteger(position.section) && position.section >= 0 &&
    Number.isSafeInteger(position.chunk) && position.chunk >= 0 &&
    Number.isFinite(position.fraction) && position.fraction >= 0 && position.fraction < 1 &&
    Number.isSafeInteger(position.updatedAt) && position.updatedAt > 0 &&
    position.updatedAt <= Date.now() + 5 * 60 * 1000;
}

function answer(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

function cloudVoiceHeaders(project) {
  return { Authorization: "Bearer " + ScriptApp.getOAuthToken(), "x-goog-user-project": project };
}

function checkCloudVoiceResponse(response) {
  const status = response.getResponseCode();
  if (status === 401 || status === 403) throw new Error("Google 語音授權失敗。請確認 API、計費、專案 ID 與 Apps Script 授權。");
  if (status === 429) throw new Error("已達 Google 語音配額，請稍後再試。");
  if (status === 400) throw new Error("Google 無法使用這個聲音合成音檔。請選擇其他聲音。");
  if (status < 200 || status >= 300) throw new Error("Google 語音暫時無法使用。");
  return JSON.parse(response.getContentText());
}

function languageVoices(language, headers) {
  const url = "https://texttospeech.googleapis.com/v1/voices?languageCode=" + encodeURIComponent(language);
  const { voices = [] } = checkCloudVoiceResponse(UrlFetchApp.fetch(url, { headers, muteHttpExceptions: true }));
  return voices.filter(voice => voice.name && voice.languageCodes?.length).map(voice => ({
    name: voice.name,
    language: voice.languageCodes.find(code => code.toLowerCase() === language.toLowerCase()) || voice.languageCodes[0],
    gender: voice.ssmlGender,
  }));
}

// Run from the bound editor to grant the additional scopes and check setup.
function authorizeCloudVoice() {
  const project = PropertiesService.getScriptProperties().getProperty("TTS_PROJECT_ID");
  if (!project) throw new Error("請設定指令碼屬性 TTS_PROJECT_ID。");
  const voices = languageVoices("cmn-TW", cloudVoiceHeaders(project));
  console.log("Google 語音已連線。取得 " + voices.length + " 種台灣華語語音。");
}

function handleCloudVoice(request, properties) {
  const project = properties.getProperty("TTS_PROJECT_ID");
  if (!project) return answer({ ok: false, error: "Apps Script 尚未啟用 Google 語音。" });
  const { language, voice, texts, action } = request;
  if (typeof language !== "string" || !/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8}){0,5}$/.test(language)) {
    return answer({ ok: false, error: "書籍的語言代碼無法用於 Google 語音。" });
  }
  if (action === "synthesize" && (typeof voice !== "string" || !/^[A-Za-z0-9-]{1,100}$/.test(voice) ||
      !Array.isArray(texts) || !texts.length || texts.length > 4 ||
      texts.some(text => typeof text !== "string" || text.length > 180 || !text.trim()))) {
    return answer({ ok: false, error: "Google 語音的文字或聲音格式錯誤。" });
  }
  try {
    const headers = cloudVoiceHeaders(project);
    if (action === "voices") return answer({ ok: true, result: languageVoices(language, headers) });
    const requests = texts.map(text => ({
      url: "https://texttospeech.googleapis.com/v1/text:synthesize",
      method: "post",
      headers,
      contentType: "application/json",
      muteHttpExceptions: true,
      payload: JSON.stringify({
        input: { text },
        voice: { languageCode: language, name: voice },
        audioConfig: { audioEncoding: "LINEAR16" },
      }),
    }));
    const result = UrlFetchApp.fetchAll(requests).map(response => {
      const { audioContent } = checkCloudVoiceResponse(response);
      if (!audioContent) throw new Error("Google 沒有傳回可用音訊。");
      return audioContent;
    });
    return answer({ ok: true, result });
  } catch (error) {
    const message = error.message.startsWith("Google") || error.message.startsWith("已達") ?
      error.message : "無法呼叫 Google 語音。請執行 authorizeCloudVoice 並重新部署。";
    return answer({ ok: false, error: message });
  }
}
