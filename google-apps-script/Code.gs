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
    if (!raw || raw.length > 1024) return answer({ ok: false, error: "請求格式錯誤。" });
    const { secret, id, position } = JSON.parse(raw);
    const properties = PropertiesService.getScriptProperties();
    const key = properties.getProperty("SYNC_KEY");
    const spreadsheetId = properties.getProperty("SPREADSHEET_ID");
    if (!key || !spreadsheetId || !sameKey(key, secret)) {
      return answer({ ok: false, error: "同步密鑰錯誤，或同步服務尚未設定。" });
    }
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
