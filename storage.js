const database = new Promise((resolve, reject) => {
  const request = indexedDB.open("listening-shelf", 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore("books", { keyPath: "id" });
    request.result.createObjectStore("audio", { keyPath: "id" });
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

export async function storeRequest(store, method, ...args) {
  const db = await database;
  const writing = method === "put";
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, writing ? "readwrite" : "readonly");
    const request = transaction.objectStore(store)[method](...args);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error || new Error("瀏覽器儲存操作中斷。"));
  });
}

export function readLocal(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}
