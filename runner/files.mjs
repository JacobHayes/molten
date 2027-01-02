// The files of a run: what came with the question (`Run.files`), what came with the questions before it, and what
// the records of the forge's apps keep. The runner fetches their bytes, and `harness/files.mjs` says what a model is
// given of them.
//
// A file has a `ref`, which is how a model names it to its `read_file` tool: `attachment/<id>` for one that somebody
// attached to a message of this chat, and `<app>/<Record>/<id>` for the file of a record. The first is read
// as the runner, and only if this run's chat has it. The second is read as the agent of the run's user, so
// the node says whether they may.
import { atGateway, OWN_AT_GATEWAY } from "../system/address.mjs";
import { look, readOut } from "./harness/files.mjs";

/** The most bytes of all the files of one question together. */
export const TOGETHER_MOST = 24 * 1024 * 1024;

export const READ_FILE = {
  name: "read_file",
  description: "Read a file: one that the person attached in this chat, or one that a record of an app here keeps, such as a File of the Files app. Text, and what is written in a PDF, a Word document, a spreadsheet or a presentation, comes as text, a long one in parts. A picture comes as a picture, and so do the pages of a scanned PDF. A zip comes as the list of what is in it, and `inside` reads one of those.",
  inputSchema: {
    type: "object",
    properties: {
      ref: { type: "string", description: "`attachment/<id>` as you were told it, or `<app>/<Record>/<id>`, as in `files/File/3f2a`." },
      from: { type: "integer", description: "The character to start at, to go on in a long text, or the page in a scanned PDF. 0 if not given." },
      inside: { type: "string", description: "For a zip or an office document: the path of the file in it to read, as its list has it. For a zip in a zip, both paths with `!/` between them." },
    },
    required: ["ref"],
  },
};

const REF = /^([a-z][a-z0-9_-]{0,63})\/(?:([A-Z][A-Za-z0-9_]{0,63})\/)?([A-Za-z0-9_.~-]{1,96})$/;
export const refOf = (file) => (file.app ? `${file.app}/${file.thing}/${file.id}` : `attachment/${file.id}`);

/** What a model is told of the files that came with an earlier question, or "". */
export const mention = (files = []) => (files.length === 0 ? "" : `\n[Came with this, to be read with read_file: ${files.map((file) => `"${file.name.replace(/["\r\n]+/g, " ")}" (${refOf(file)})`).join(", ")}]`);

/** `quicksilver` makes one request about Quicksilver's own records as the runner, `tokens.own()` is its token, and `agentToken(ctx)` the agent's. */
export function fileReader({ gateway, quicksilver, tokens, agentToken }) {
  const plain = (words) => Object.assign(new Error(words), { told: true });

  async function bytesAt(where, path, token, signal) {
    const answer = await fetch(`${gateway}${where}/tdata/${path}/$value`, { headers: { Authorization: `Bearer ${token}` }, signal });
    if (!answer.ok) throw Object.assign(new Error(`the file answered ${answer.status}`), { status: answer.status });
    return Buffer.from(await answer.arrayBuffer());
  }

  async function attachment(id, signal) {
    const path = `Attachment('${encodeURIComponent(id)}')`;
    const { fields } = await quicksilver("GET", path);
    if (fields.status === "Gone") throw Object.assign(new Error("gone"), { status: 404 });
    return look(await bytesAt(OWN_AT_GATEWAY, path, tokens.own(), signal), { name: fields.name, type: fields.kind, ref: `attachment/${id}` });
  }

  /** The file of a record, as the agent of the run's user reads it. A small text file of Files is in the record itself. */
  async function ofRecord(ctx, { app, thing, id }, signal) {
    const where = atGateway(ctx.forge.id, app);
    const path = `${thing}('${encodeURIComponent(id)}')`;
    const token = await agentToken(ctx);
    const answer = await fetch(`${gateway}${where}/tdata/${path}`, { headers: { Authorization: `Bearer ${token}` }, signal });
    if (!answer.ok) throw Object.assign(new Error(`the record answered ${answer.status}`), { status: answer.status });
    const { fields } = await answer.json();
    const about = { name: String(fields.name || fields.title || id).slice(0, 120), type: String(fields.kind || fields.type || ""), ref: refOf({ app, thing, id }) };
    const kept = Object.values(fields).some((value) => typeof value?.hash === "string" && Number.isFinite(value.size));
    if (kept) return look(await bytesAt(where, path, token, signal), about);
    if (typeof fields.text === "string" && fields.status !== "Gone") return { ...about, type: about.type || "text/plain", size: Buffer.byteLength(fields.text), sort: "text", bytes: Buffer.from(fields.text), text: fields.text };
    throw plain(`"${about.name}" has no file.`);
  }

  /** A file by its ref for a run, looked into once however often it is asked for. */
  function fetched(ctx, ref) {
    const [, app, thing, id] = REF.exec(ref) ?? [];
    if (!id || (!thing && app !== "attachment")) throw plain(`"${String(ref).slice(0, 80)}" names no file. A ref is attachment/<id>, or <app>/<Record>/<id>.`);
    if (!thing && !ctx.attached.has(id)) throw plain("No such file was attached in this chat.");
    if (thing && !ctx.apps.has(app)) throw plain(`This agent does not reach an app \`${app}\` here.`);
    const had = ctx.looked.get(ref);
    if (had) return had;
    const looking = thing ? ofRecord(ctx, { app, thing, id }, ctx.signal) : attachment(id, ctx.signal);
    ctx.looked.set(ref, looking);
    // One that did not come is asked for again the next time.
    looking.catch(() => ctx.looked.delete(ref));
    return looking;
  }

  const why = (error, name) => (error.told ? error.message : error.status === 404 || error.status === 410 ? `${name} is not there any more.` : error.status === 403 ? `The person you work for may not read ${name}.` : `${name} could not be read just now.`);

  return {
    /**
     * A run's user hands over what is theirs. Each attachment of it stays from now on, and is for whoever reads `chat`, the
     * kept chat it was sent in, if it was one.
     */
    async keep(row, chat) {
      for (const file of (row.fields.files ?? []).filter((one) => !one.app)) {
        const path = `Attachment('${encodeURIComponent(file.id)}')`;
        const held = await quicksilver("GET", path).catch((error) => { if (error.status === 404) return null; throw error; });
        const { user, forge, app, thread } = row.fields;
        if (!held || held.fields.status === "Gone") throw Object.assign(new Error(`"${file.name}" is not there any more. Attach it again.`), { status: 404 });
        if (held.fields.owner !== user || held.fields.forge !== forge || held.fields.app !== app) throw Object.assign(new Error(`"${file.name}" was not attached here by you. Attach it again.`), { status: 403 });
        await quicksilver("POST", `${path}/App.keep`, { thread, chat });
      }
    },

    /** What came with a run's question, each file looked into. Throws in words for a person. */
    async handed(ctx, files) {
      const all = await Promise.all(files.map(async (file) => {
        try { return await fetched(ctx, refOf(file)); } catch (error) { throw new Error(why(error, `"${file.name}"`)); }
      }));
      if (all.reduce((sum, file) => sum + file.size, 0) > TOGETHER_MOST) throw new Error(`Up to ${TOGETHER_MOST / 1024 / 1024} MB of files go with one message, and these are more. Send fewer.`);
      return all;
    },

    /** What `read_file` answers: the result of an MCP tool, and what the step of the run says. */
    async read(ctx, { ref = "", from = 0, inside = "" } = {}) {
      try {
        const file = await fetched(ctx, String(ref).trim());
        return { result: await readOut(file, { from, inside: String(inside) }), said: inside ? `${String(inside).slice(0, 200)} in ${file.name}` : file.name };
      } catch (error) {
        const words = why(error, "This file");
        return { result: { content: [{ type: "text", text: words }], isError: true }, said: words };
      }
    },
  };
}
