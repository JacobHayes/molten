// What can be got out of a file that a model does not take as it is: the words of a PDF, a Word document, a
// spreadsheet or a presentation, the pages of a scan as pictures, and what is in a zip.
//
// Everything here reads what somebody handed over, so each part that is unpacked has a most it may come to.
import { crc32, deflateSync, inflateRawSync } from "node:zlib";

/** The most bytes that one member of a zip may come to, unpacked, and the most characters of one document. */
const MEMBER_MOST = 64 * 1024 * 1024;
const WORDS_MOST = 4_000_000;
/** The most pages of a PDF that are read for their words, and of a scan that are drawn. */
const PAGES_MOST = 300;
const SCAN_MOST = 12;
/** The longest side of a drawn page, which is as much as most models see of one. */
const SIDE_MOST = 1568;

// ---- Zip

/**
 * The files in a zip, in its order: `{ path, size, locked, read(most?) }`. Null if it is none, or damaged.
 * `read` gives a member's bytes and throws where it cannot.
 */
export function unzip(bytes) {
  let end = -1;
  for (let at = bytes.length - 22; at >= 0 && at >= bytes.length - 22 - 65_535; at--) if (bytes.readUInt32LE(at) === 0x06054b50) { end = at; break; }
  if (end < 0) return null;
  const members = [];
  try {
    for (let n = bytes.readUInt16LE(end + 10), at = bytes.readUInt32LE(end + 16); n > 0; n--) {
      if (bytes.readUInt32LE(at) !== 0x02014b50) return null;
      const [flags, method, packed, size] = [bytes.readUInt16LE(at + 8), bytes.readUInt16LE(at + 10), bytes.readUInt32LE(at + 20), bytes.readUInt32LE(at + 24)];
      const [name, extra, note, local] = [bytes.readUInt16LE(at + 28), bytes.readUInt16LE(at + 30), bytes.readUInt16LE(at + 32), bytes.readUInt32LE(at + 42)];
      const path = bytes.toString(flags & 0x800 ? "utf8" : "latin1", at + 46, at + 46 + name);
      at += 46 + name + extra + note;
      if (path.endsWith("/")) continue;
      members.push({
        path, size, locked: (flags & 1) === 1,
        read(most = MEMBER_MOST) {
          if (flags & 1) throw new Error("it is locked with a password");
          const from = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
          const kept = bytes.subarray(from, from + packed);
          if (method === 0) return kept;
          if (method !== 8) throw new Error("it is packed in a way that is not known here");
          return inflateRawSync(kept, { maxOutputLength: most });
        },
      });
    }
  } catch {
    return null;
  }
  return members;
}

// ---- Office documents: zips of XML, read tag by tag

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const plain = (text) => text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, ten, name) => {
  if (name) return NAMED[name] ?? all;
  const code = hex ? parseInt(hex, 16) : Number(ten);
  return code <= 0x10ffff ? String.fromCodePoint(code) : "";
});
const attributesOf = (said) => Object.fromEntries([...said.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, name, a, b]) => [name, plain(a ?? b ?? "")]));

/** Go through XML: `open(name, attributes)`, `close(name)` and `text(words)`, with an empty tag as both. */
function walk(xml, { open = () => {}, close = () => {}, text = () => {} }) {
  for (const [, comment, closing, name, attributes, empty, words] of xml.matchAll(/<(?:([!?][^>]*)|(\/?)([\w:.-]+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?))>|([^<]+)/g)) {
    if (comment !== undefined) continue;
    if (words !== undefined) text(plain(words));
    else if (closing) close(name);
    else { open(name, attributesOf(attributes)); if (empty) close(name); }
  }
}

/** The text of paragraphs and tables, by what the format calls them. `into` is where it goes on from, for a mark at its start. */
function prose(xml, { word, paragraph, cell, row, tab, line, skip = [], more = {} }) {
  let out = "";
  let inside = 0;
  let cells = 0;
  let skipped = 0;
  walk(xml, {
    open(name, attributes) {
      if (skip.includes(name)) skipped++;
      if (skipped) return;
      if (name === word) inside++;
      else if (name === cell) cells++;
      else if (tab.includes(name)) out += name === "text:s" ? " ".repeat(Math.min(Number(attributes["text:c"] ?? 1), 100)) : "\t";
      else if (line.includes(name)) out += "\n";
      more[name]?.(attributes, (words) => { out += words; });
    },
    close(name) {
      if (skip.includes(name)) { skipped--; return; }
      if (skipped) return;
      if (name === word) inside--;
      // A cell's own paragraphs stay on the line of its row.
      if (paragraph.includes(name)) out += cells > 0 ? " " : "\n";
      else if (name === cell) { cells--; out = `${out.trimEnd()}\t`; }
      else if (name === row) out = `${out.trimEnd()}\n`;
    },
    text(words) { if (inside > 0 && !skipped && out.length < WORDS_MOST) out += words; },
  });
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

const WORD = { word: "w:t", paragraph: ["w:p"], cell: "w:tc", row: "w:tr", tab: ["w:tab"], line: ["w:br", "w:cr"], skip: ["mc:Fallback", "w:pPr"] };
const SLIDE = { word: "a:t", paragraph: ["a:p"], cell: "a:tc", row: "a:tr", tab: [], line: ["a:br"], skip: ["mc:Fallback"] };

/** What a document's part refers to, by the ids it uses: `rId3` -> `xl/worksheets/sheet1.xml`. */
function relations(xmlOf, part) {
  const [folder, name] = [part.slice(0, part.lastIndexOf("/") + 1), part.slice(part.lastIndexOf("/") + 1)];
  const found = new Map();
  walk(xmlOf(`${folder}_rels/${name}.rels`), {
    open(tag, { Id, Target = "", Type = "" }) {
      if (tag !== "Relationship") return;
      const path = Target.startsWith("/") ? Target.slice(1) : new URL(Target, `http://x/${folder}`).pathname.slice(1);
      found.set(Id, { path: decodeURIComponent(path), type: Type.slice(Type.lastIndexOf("/") + 1) });
    },
  });
  return found;
}

function wordText(xmlOf) {
  const notes = ["footnotes", "endnotes", "comments"].map((part) => [part, prose(xmlOf(`word/${part}.xml`), WORD)]).filter(([, words]) => words);
  return [prose(xmlOf("word/document.xml"), WORD), ...notes.map(([part, words]) => `[${part[0].toUpperCase()}${part.slice(1)}]\n${words}`)].join("\n\n");
}

function slidesText(xmlOf) {
  const parts = relations(xmlOf, "ppt/presentation.xml");
  const slides = [];
  walk(xmlOf("ppt/presentation.xml"), { open(name, attributes) { if (name === "p:sldId") slides.push(parts.get(attributes["r:id"])?.path); } });
  return slides.filter(Boolean).map((path, i) => {
    const note = [...relations(xmlOf, path).values()].find((one) => one.type === "notesSlide");
    const said = note ? prose(xmlOf(note.path), SLIDE) : "";
    return `[Slide ${i + 1} of ${slides.length}]\n${prose(xmlOf(path), SLIDE)}${said ? `\n[Notes: ${said}]` : ""}`;
  }).join("\n\n");
}

/** Whether a number format of a spreadsheet shows a date, a time, or both: "" for neither. */
function dated(id, code = "") {
  if ((id >= 14 && id <= 17) || (id >= 27 && id <= 36)) return "date";
  if ((id >= 18 && id <= 21) || (id >= 45 && id <= 47)) return "time";
  if (id === 22) return "both";
  const bare = code.replace(/"[^"]*"|\\.|\[(?!h|m|s)[^\]]*\]/gi, "").toLowerCase();
  const [day, clock] = [/[dy]|mmm/.test(bare), /[hs]/.test(bare)];
  return day && clock ? "both" : day ? "date" : clock ? "time" : "";
}

function sheetsText(xmlOf) {
  const parts = relations(xmlOf, "xl/workbook.xml");
  const shared = [];
  let reading = false;
  let ruby = false;
  walk(xmlOf("xl/sharedStrings.xml"), {
    open(name) { if (name === "si") shared.push(""); else if (name === "t") reading = true; else if (name === "rPh") ruby = true; },
    close(name) { if (name === "t") reading = false; else if (name === "rPh") ruby = false; },
    text(words) { if (reading && !ruby && shared.length > 0) shared[shared.length - 1] += words; },
  });
  const codes = new Map();
  const styles = [];
  let cells = false;
  walk(xmlOf("xl/styles.xml"), {
    open(name, a) {
      if (name === "numFmt") codes.set(Number(a.numFmtId), a.formatCode);
      else if (name === "cellXfs") cells = true;
      else if (name === "xf" && cells) styles.push(dated(Number(a.numFmtId ?? 0), codes.get(Number(a.numFmtId))));
    },
    close(name) { if (name === "cellXfs") cells = false; },
  });
  const sheets = [];
  let since = Date.UTC(1899, 11, 30);
  walk(xmlOf("xl/workbook.xml"), {
    open(name, a) {
      if (name === "workbookPr" && ["1", "true"].includes(a.date1904)) since = Date.UTC(1904, 0, 1);
      else if (name === "sheet") sheets.push({ title: a.name, path: parts.get(a["r:id"])?.path });
    },
  });
  const shown = (cell, value) => {
    if (cell.t === "s") return shared[Number(value)] ?? "";
    if (cell.t === "b") return value === "1" ? "TRUE" : "FALSE";
    const as = cell.t === undefined || cell.t === "n" ? styles[Number(cell.s ?? 0)] : "";
    const when = as && value !== "" ? new Date(since + Math.round(Number(value) * 86_400) * 1000) : null;
    if (!when || Number.isNaN(when.getTime())) return value;
    const said = when.toISOString();
    return as === "date" ? said.slice(0, 10) : as === "time" ? said.slice(11, 19) : said.slice(0, 19).replace("T", " ");
  };
  const place = (ref) => [...(/^[A-Z]+/.exec(ref ?? "")?.[0] ?? "")].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0) - 1;
  let room = WORDS_MOST;
  return sheets.filter((sheet) => sheet.path).map(({ title, path }) => {
    const lines = [];
    let [row, cell, value, taking, number] = [[], null, "", false, 0];
    walk(xmlOf(path), {
      open(name, a) {
        if (name === "row") [row, number] = [[], Number(a.r) || number + 1];
        else if (name === "c") [cell, value] = [a, ""];
        else if ((name === "v" || name === "t") && cell) taking = true;
      },
      close(name) {
        if (name === "v" || name === "t") taking = false;
        else if (name === "c" && cell) {
          const at = place(cell.r);
          if (at < 16_384) row[at >= 0 ? at : row.length] = shown(cell, value).replace(/[\t\r\n]+/g, " ");
          cell = null;
        } else if (name === "row" && room > 0) {
          while (row.length > 0 && !row.at(-1)) row.pop();
          if (row.length === 0) return;
          const line = `${number}\t${Array.from(row, (one) => one ?? "").join("\t")}`;
          room -= line.length;
          lines.push(line);
        }
      },
      text(words) { if (taking) value += words; },
    });
    return `[Sheet "${title}": the number of each row, and then its cells from column A on]\n${lines.join("\n")}`;
  }).join("\n\n") + (room <= 0 ? "\n\n[The rest was not read.]" : "");
}

const letters = (n) => (n > 1 ? "s" : "");
function openText(xmlOf) {
  let slide = 0;
  return prose(xmlOf("content.xml"), {
    word: "office:body", paragraph: ["text:p", "text:h"], cell: "table:table-cell", row: "table:table-row", tab: ["text:tab", "text:s"], line: ["text:line-break"],
    skip: ["text:tracked-changes", "office:annotation"],
    more: {
      "table:table": (a, say) => say(`\n[Table "${a["table:name"] ?? ""}"]\n`),
      "draw:page": (a, say) => say(`\n[Slide ${++slide}]\n`),
      // Empty cells before a full one keep the columns apart.
      "table:table-cell": (a, say) => { const empty = Number(a["table:number-columns-repeated"] ?? 1) - 1; if (empty > 0 && empty < 64 && !a["office:value-type"]) say("\t".repeat(empty)); },
    },
  });
}

const OFFICE = [
  { has: "word/document.xml", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", text: wordText, pictures: "word/media/" },
  { has: "xl/workbook.xml", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", text: sheetsText, pictures: "xl/media/" },
  { has: "ppt/presentation.xml", type: "application/vnd.openxmlformats-officedocument.presentationml.presentation", text: slidesText, pictures: "ppt/media/" },
];

/** What an office document says, from the members of its zip: `{ type, text }`, or null if the zip is none. */
export function officeOf(members) {
  const by = new Map(members.map((member) => [member.path, member]));
  const xmlOf = (path) => (by.has(path) ? by.get(path).read().toString("utf8") : "");
  const open = by.has("mimetype") && by.has("content.xml") ? xmlOf("mimetype").trim() : "";
  const kind = /^application\/vnd\.oasis\.opendocument\.(text|spreadsheet|presentation)/.test(open) ? { type: open, text: openText, pictures: "Pictures/" } : OFFICE.find((one) => by.has(one.has));
  if (!kind) return null;
  const pictures = members.filter((member) => member.path.startsWith(kind.pictures)).map((member) => member.path);
  const text = kind.text(xmlOf);
  return { type: kind.type, text: pictures.length === 0 ? text : `${text}\n\n[${pictures.length} picture${letters(pictures.length)} in it, to be seen with read_file and \`inside\`: ${pictures.slice(0, 50).join(", ")}]` };
}

/** The words of a Rich Text file, without what sets them. */
export function richText(bytes) {
  let out = "";
  let skip = 0; // the depth of a group that is about the document and is none of its words
  let depth = 0;
  let after = 0;
  const pattern = /\\([a-z]+)(-?\d+)? ?|\\'([0-9a-f]{2})|\\([^a-z])|([{}])|[\r\n]+|([^\\{}\r\n]+)/gi;
  for (const [, word, number, hex, sign, brace, words] of bytes.toString("latin1").matchAll(pattern)) {
    if (brace === "{") depth++;
    else if (brace === "}") { if (skip === depth) skip = 0; depth--; }
    else if (skip) continue;
    else if (sign === "*" || /^(fonttbl|colortbl|stylesheet|info|pict|object|header|footer|themedata|listtable)$/.test(word ?? "")) skip = depth;
    else if (word === "par" || word === "line" || word === "row") out += "\n";
    else if (word === "tab" || word === "cell") out += "\t";
    else if (word === "u") { out += String.fromCharCode(Number(number) & 0xffff); after = 1; }
    else if (hex) { if (after > 0) after--; else out += new TextDecoder("windows-1252").decode(Buffer.from(hex, "hex")); }
    else if (sign && /[\\{}]/.test(sign)) out += sign;
    else if (sign === "~") out += " ";
    else if (words) { out += words.slice(after); after = 0; }
  }
  return out.trim();
}

// ---- PDF

/** The same pixels turned clockwise by `turn` degrees, for a page that is shown that way. */
function turned({ data, width, height }, turn) {
  const quarter = ((Math.round(turn / 90) % 4) + 4) % 4;
  if (quarter === 0) return { data, width, height };
  const [from, w, h] = [new Uint32Array(data.slice().buffer), ...(quarter === 2 ? [width, height] : [height, width])];
  const to = new Uint32Array(from.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = quarter === 1 ? x * w + (w - 1 - y) : quarter === 2 ? (h - 1 - y) * w + (w - 1 - x) : (h - 1 - x) * w + y;
    to[at] = from[y * width + x];
  }
  return { data: new Uint8Array(to.buffer), width: w, height: h };
}

/** A picture of RGBA pixels as a PNG on white paper, made smaller until its longest side is what a model sees of it. */
function drawn({ data, width, height }, side = SIDE_MOST) {
  const by = Math.max(1, Math.max(width, height) / side);
  const [w, h] = [Math.max(1, Math.floor(width / by)), Math.max(1, Math.floor(height / by))];
  const lines = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const [top, bottom] = [Math.floor(y * by), Math.max(Math.floor(y * by) + 1, Math.floor((y + 1) * by))];
    for (let x = 0; x < w; x++) {
      const [left, right] = [Math.floor(x * by), Math.max(Math.floor(x * by) + 1, Math.floor((x + 1) * by))];
      const sum = [0, 0, 0];
      let n = 0;
      for (let j = top; j < bottom && j < height; j++) for (let i = left; i < right && i < width; i++, n++) {
        const at = (j * width + i) * 4;
        // What the picture leaves clear is the paper.
        for (let c = 0; c < 3; c++) sum[c] += 255 + (data[at + c] - 255) * data[at + 3] / 255;
      }
      for (let c = 0; c < 3; c++) lines[y * (w * 3 + 1) + 1 + x * 3 + c] = n > 0 ? sum[c] / n : 255;
    }
  }
  const chunk = (type, body) => {
    const said = Buffer.concat([Buffer.from(type, "latin1"), body]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(body.length);
    sum.writeUInt32BE(crc32(said));
    return Buffer.concat([length, said, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(lines)), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * What is in a PDF: `{ text, pages, scans }`. `text` is its words page by page, and "" for one whose pages are
 * pictures. `scans` are those pictures then, `{ page, bytes }` as PNG, one a page, each of up to `most` bytes.
 */
export async function pdfOf(bytes, most) {
  // Loaded when the first PDF comes: it is large, and most runs have none.
  const { extractImages, getDocumentProxy } = await import("unpdf");
  const document = await getDocumentProxy(new Uint8Array(bytes));
  try {
    const words = [];
    for (let n = 1; n <= Math.min(document.numPages, PAGES_MOST); n++) {
      const { items } = await (await document.getPage(n)).getTextContent();
      words.push(items.map((item) => `${item.str ?? ""}${item.hasEOL ? "\n" : ""}`).join("").trim());
    }
    const pages = document.numPages;
    if (words.some(Boolean)) {
      const left = pages - words.length;
      return { pages, scans: [], text: words.map((page, i) => `[Page ${i + 1} of ${pages}]\n${page}`).join("\n\n") + (left > 0 ? `\n\n[The ${left} pages after these were not read.]` : "") };
    }
    const scans = [];
    for (let page = 1; page <= Math.min(pages, SCAN_MOST); page++) {
      const found = (await extractImages(document, page).catch(() => [])).sort((a, b) => b.width * b.height - a.width * a.height)[0];
      if (!found || found.width * found.height < 40_000) continue;
      const upright = turned(found, (await document.getPage(page)).rotate);
      let picture = drawn(upright);
      for (let side = SIDE_MOST * 0.7; picture.length > most && side > 400; side *= 0.7) picture = drawn(upright, side);
      scans.push({ page, bytes: picture });
    }
    return { pages, scans, text: "" };
  } finally {
    await document.loadingTask?.destroy?.();
  }
}
