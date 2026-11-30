const EPUB_LIMIT = 60 * 1024 * 1024;
const ZIP_BASE = "https://epub.invalid/";

const find = (root, name) => [...root.getElementsByTagNameNS("*", name)];

function parseXml(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (find(doc, "parsererror").length) throw new Error("EPUB 包含無法解析的 XML。");
  return doc;
}

function resolvePath(href, from = "") {
  const url = new URL(href, new URL(from.replaceAll("%", "%25"), ZIP_BASE));
  if (url.origin !== new URL(ZIP_BASE).origin) return "";
  return decodeURIComponent(url.pathname.slice(1));
}

function splitText(text) {
  const parts = text.match(/[^。！？!?]+[。！？!?]*|[。！？!?]+/gu) || [text];
  const chunks = [];
  for (const part of parts) {
    let remainder = part.trim();
    while (remainder.length > 180) {
      const space = remainder.lastIndexOf(" ", 180);
      const tail = remainder.charCodeAt(179);
      const cut = space > 80 ? space : tail >= 0xd800 && tail <= 0xdbff ? 179 : 180;
      chunks.push(remainder.slice(0, cut));
      remainder = remainder.slice(cut).trim();
    }
    if (remainder) chunks.push(remainder);
  }
  return chunks;
}

function textBlocks(body) {
  const blocks = [];
  let text = "";
  const blockNames = new Set("p div section article aside chapter h1 h2 h3 h4 h5 h6 li dt dd blockquote pre br hr td".split(" "));
  const ignored = new Set("script style svg math img audio video noscript template rt rp nav iframe object".split(" "));
  const flush = () => {
    const cleaned = text.replace(/\s+/gu, " ").trim();
    if (cleaned) blocks.push(cleaned);
    text = "";
  };
  function visit(node) {
    if (node.nodeType === 3 || node.nodeType === 4) text += node.nodeValue;
    if (node.nodeType !== 1 && node.nodeType !== 11) return;
    const name = node.localName?.toLowerCase();
    if (ignored.has(name) || node.hasAttribute?.("hidden")) return;
    if (blockNames.has(name)) flush();
    for (const child of node.childNodes) visit(child);
    if (blockNames.has(name)) flush();
  }
  visit(body);
  flush();
  return blocks;
}

export async function readEpub(file) {
  if (!/\.epub$/i.test(file.name)) throw new Error("請選擇 .epub 檔案。");
  if (file.size > EPUB_LIMIT) throw new Error("這版支援 60 MB 以下的 EPUB。");
  const { unzipSync, strFromU8 } = await import("https://cdn.jsdelivr.net/npm/fflate@0.8.2/esm/browser.js");
  const buffer = await file.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  const id = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
  let expandedSize = 0;
  const archive = unzipSync(new Uint8Array(buffer), {
    filter(entry) {
      if (!/\.(xhtml|html?|xml|opf)$/i.test(entry.name)) return false;
      expandedSize += entry.originalSize;
      if (expandedSize > EPUB_LIMIT) throw new Error("EPUB 解壓後的文字內容過大。");
      return true;
    },
  });
  const load = path => Object.hasOwn(archive, path) ? strFromU8(archive[path]) : "";
  const container = parseXml(load("META-INF/container.xml"));
  const opfPath = find(container, "rootfile")[0]?.getAttribute("full-path");
  if (!opfPath) throw new Error("找不到 EPUB 的書籍清單。");
  const opf = parseXml(load(resolvePath(opfPath)));
  const metadata = find(opf, "metadata")[0];
  const metadataText = name => metadata && find(metadata, name)[0]?.textContent.trim();
  const title = metadataText("title") || file.name.replace(/\.epub$/i, "");
  const author = metadataText("creator") || "";
  let language = metadataText("language") || "zh-TW";
  try { [language] = Intl.getCanonicalLocales(language.replaceAll("_", "-")); }
  catch { language = "zh-TW"; }
  language ||= "zh-TW";

  const manifest = new Map(find(opf, "item").map(item => [item.getAttribute("id"), item]));
  const protectedPaths = new Set();
  const encryption = load("META-INF/encryption.xml");
  if (encryption) {
    for (const reference of find(parseXml(encryption), "CipherReference")) {
      const uri = reference.getAttribute("URI");
      if (uri) protectedPaths.add(resolvePath(uri));
    }
  }
  const sections = [];
  for (const ref of find(opf, "itemref")) {
    const item = manifest.get(ref.getAttribute("idref"));
    if (!item || item.getAttribute("properties")?.split(/\s+/).includes("nav") ||
        !/^(application\/xhtml\+xml|text\/html)$/.test(item.getAttribute("media-type"))) continue;
    const path = resolvePath(item.getAttribute("href"), opfPath);
    if (protectedPaths.has(path)) throw new Error("這本 EPUB 的正文受 DRM 保護。請匯入可讀取的 EPUB。");
    const source = load(path);
    if (!source) continue;
    let body;
    try { body = find(parseXml(source), "body")[0]; }
    catch {
      const template = document.createElement("template");
      template.innerHTML = source.replace(/^[\s\S]*?<body(?:\s[^>]*)?>/i, "").replace(/<\/body>[\s\S]*$/i, "");
      body = template.content;
    }
    if (!body) continue;
    const heading = body.querySelector("h1,h2,h3")?.textContent.trim().replace(/\s+/g, " ");
    const chunks = textBlocks(body).flatMap(splitText);
    if (chunks.length) sections.push({ title: heading || "章節 " + (sections.length + 1), chunks });
  }
  if (!sections.length) throw new Error("找不到可朗讀的正文。請使用含文字的 EPUB。");
  return { id, title, author, language, sections };
}
