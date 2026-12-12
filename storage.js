const database = new Promise((resolve, reject) => {
  const request = indexedDB.open("listening-shelf", 4);
  request.onupgradeneeded = event => {
    if (event.oldVersion < 1) {
      request.result.createObjectStore("books", { keyPath: "id" });
      request.result.createObjectStore("audio", { keyPath: "id" });
    }
    if (event.oldVersion < 2) request.transaction.objectStore("audio").createIndex("bookId", "bookId");
    if (event.oldVersion < 3) request.result.createObjectStore("pendingEpub", { keyPath: "id" });
    if (event.oldVersion < 4) request.result.createObjectStore("productions", { keyPath: "id" });
  };
  request.onsuccess = () => {
    request.result.onversionchange = () => request.result.close();
    resolve(request.result);
  };
  request.onerror = () => reject(request.error);
});

export async function storeRequest(store, method, ...args) {
  const db = await database;
  const writing = method === "put" || method === "delete";
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, writing ? "readwrite" : "readonly");
    const records = transaction.objectStore(store);
    const request = method === "getBookAudio"
      ? records.index("bookId").getAll(...args)
      : records[method](...args);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error || new Error("瀏覽器儲存操作中斷。"));
  });
}

export function readLocal(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}
