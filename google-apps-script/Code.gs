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
}

function doPost(event) {
  try {
    const raw = event?.postData?.contents || "";
    if (!raw || raw.length > 8192) return answer({ ok: false, error: "請求格式錯誤。" });
    const request = JSON.parse(raw);
    const { secret, id, position } = request;
    const properties = PropertiesService.getScriptProperties();
    const key = properties.getProperty("SYNC_KEY");
    const spreadsheetId = properties.getProperty("SPREADSHEET_ID");
    if (!key || !sameKey(key, secret)) {
      return answer({ ok: false, error: "同步密鑰錯誤，或同步服務尚未設定。" });
    }
    if (request.action === "voices" || request.action === "synthesize") return handleCloudVoice(request, properties);
    if (request.action === "driveBooks" || request.action === "getDriveBook") return handleDrive(request, properties);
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

const FOLDER_NAME = "聽書架書籍";

function getOrCreateBooksFolder(properties) {
  let folderId = properties.getProperty("BOOKS_FOLDER_ID");
  if (folderId) {
    try {
      return DriveApp.getFolderById(folderId);
    } catch { /* If folder ID is invalid, recreate below */ }
  }
  const folders = DriveApp.getFoldersByName(FOLDER_NAME);
  if (folders.hasNext()) {
    const folder = folders.next();
    properties.setProperty("BOOKS_FOLDER_ID", folder.getId());
    return folder;
  }
  const folder = DriveApp.createFolder(FOLDER_NAME);
  properties.setProperty("BOOKS_FOLDER_ID", folder.getId());
  return folder;
}

function handleDrive(request, properties) {
  const { action, fileId } = request;
  try {
    const folder = getOrCreateBooksFolder(properties);
    if (action === "driveBooks") {
      const files = folder.getFiles();
      const books = [];
      while (files.hasNext()) {
        const file = files.next();
        const name = file.getName();
        if (/\.epub$/i.test(name) && !file.isTrashed()) {
          books.push({
            id: file.getId(),
            name,
            size: file.getSize(),
            updated: file.getLastUpdated().getTime(),
          });
        }
      }
      return answer({ ok: true, folderName: folder.getName(), folderId: folder.getId(), books });
    }
    if (action === "getDriveBook") {
      if (typeof fileId !== "string" || !fileId.trim()) {
        return answer({ ok: false, error: "缺少檔案 ID。" });
      }
      const file = DriveApp.getFileById(fileId);
      if (file.getSize() > 35 * 1024 * 1024) {
        return answer({ ok: false, error: "這本 EPUB 超過 35 MB，請使用本機直接匯入。" });
      }
      const bytes = file.getBlob().getBytes();
      const base64 = Utilities.base64Encode(bytes);
      return answer({ ok: true, name: file.getName(), content: base64 });
    }
    return answer({ ok: false, error: "未知的雲端硬碟指令。" });
  } catch (error) {
    return answer({ ok: false, error: "無法存取 Google 雲端硬碟：" + error.message });
  }
}

function authorizeDrive() {
  const properties = PropertiesService.getScriptProperties();
  const folder = getOrCreateBooksFolder(properties);
  console.log("Google 雲端硬碟已連線。書庫資料夾名稱：" + folder.getName() + "，資料夾 ID：" + folder.getId());
}
