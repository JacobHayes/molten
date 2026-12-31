// A live channel between two programs that have the same record open, over the gateway's `STREAM`: what one sends the
// other has at once and in order, and nothing of it is kept anywhere. The record says what the channel is for and who
// may read along, and both follow it on the same socket.
//
//   const socket = joinRecord({ address, token, onShown, onRecord, onStream })
//   socket.send("output", { text })                                       to whoever has the record open just now
//
//   const talk = openTalk({ address, token, from, onMessage, onLost })    with one other program, and nothing is missed
//   talk.send({ any: "JSON" })
//
// `address` is the socket's, `ws://…/ws/<Record>/<id>`, and `token()` gives a token of now. It goes in a header, since
// whatever passes a request on may write its address into a log.
//
// A talk goes on over connections that break: each side numbers what it sends, says how far it has heard the other, and
// sends again what the other has not. It is lost once the other has said nothing for `lostAfter`, or is another program
// than the one that it began with. Messages are of any size, sent in pieces, and no more is on the way at once than
// the gateway holds for a slow reader.
//
// It runs in Node.js 22 or newer.

/** The bytes of a message in one frame, which has 64 KiB with everything in it, once they are written as base64. */
const PIECE = 45_000;
/** How many pieces are on the way at once. The gateway closes a reader that is a megabyte behind. */
const AHEAD = 8;
const CHANNEL = "talk";
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * Have a record open for as long as `close` is not called, over as many connections as that takes. `onShown` hears that
 * the gateway has shown it, from which on frames go both ways, `onRecord` its row now and with each change, and
 * `onStream` and `onSignal` what others with it open send: `(channel, data, from)`.
 */
export function joinRecord({ address, token, onShown = () => {}, onRecord = () => {}, onStream = () => {}, onSignal = () => {} }) {
  let socket = null;
  let open = false;
  let over = false;
  let failures = 0;
  function connect() {
    if (over) return;
    let sent;
    try { sent = token(); } catch { return again(); }
    const mine = (socket = new WebSocket(address, { headers: { Authorization: `Bearer ${sent}` } }));
    mine.onmessage = ({ data }) => {
      const said = JSON.parse(data);
      if (said.type === "STREAM") return onStream(said.channel, said.data, said.from);
      if (said.type === "EPHEMERAL") return onSignal(said.channel, said.data, said.from);
      // Each change of the record comes as a snapshot too. One without fields says that it is there no more.
      if (said.type === "SNAPSHOT" && said.data?.fields) {
        onRecord(said.data);
        if (!open) { open = true; failures = 0; onShown(); }
      }
      // The record is not there to be read, or no longer.
      if (said.type === "ERROR" && (said.commandId ?? null) === null && [401, 403, 404].includes(said.status)) mine.close();
    };
    mine.onerror = () => {};
    mine.onclose = () => { open = false; again(); };
  }
  function again() {
    if (!over) setTimeout(connect, Math.min(250 * 2 ** failures++, 10_000));
  }
  function put(type, channel, data) {
    if (!open || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ type, channel, data }));
    return true;
  }
  connect();
  return {
    /** Whether it went out: what is sent while nothing is connected goes nowhere. */
    send: (channel, data) => put("STREAM", channel, data),
    /** A word of which only the last counts, as pages send each other (`quicksilver.signal`). */
    signal: (channel, data = {}) => put("EPHEMERAL", channel, data),
    close() {
      over = true;
      socket?.close();
    },
  };
}

/**
 * Talk with the one other program that has the record open as `from`, the subject of its token. `onMessage` hears each
 * message once and in order. `onLost(why)` hears once that nothing more will come. `met` resolves when the other was
 * first heard, to true, or to false when the talk ended before that.
 */
export function openTalk({ address, token, from, onMessage, onRecord, onLost = () => {}, lostAfter = 60_000, beat = 10_000 }) {
  const me = crypto.randomUUID();
  let them = null;
  let heardAt = Date.now();
  let out = []; // the pieces that the other has not said it has: { seq, more, data }
  let last = 0; // the number of the last piece that was made
  let sent = 0; // and of the last that went out on this connection
  let have = 0; // the last piece of theirs that was heard
  let told = 0; // and how far they were told so
  let parts = [];
  let over = false;
  let meet;
  const met = new Promise((done) => { meet = done; });

  const socket = joinRecord({
    address, token, onRecord,
    onShown: () => { sent = Number.MAX_SAFE_INTEGER; socket.send(CHANNEL, { hello: true, me, have }); },
    onStream: (channel, said, who) => { if (channel === CHANNEL && who === from && said?.me !== me && !over) hear(said); },
  });

  function flush() {
    for (const piece of out.slice(0, AHEAD)) {
      if (piece.seq <= sent) continue;
      if (!socket.send(CHANNEL, { me, ...piece })) return;
      sent = piece.seq;
    }
  }
  const tell = (more = {}) => { told = have; socket.send(CHANNEL, { me, have, ...more }); };

  function hear(said) {
    if (them === null) { them = said.me; meet(true); }
    if (said.me !== them) return end("the program at the other end was started again");
    heardAt = Date.now();
    if (typeof said.have === "number") {
      out = out.filter((piece) => piece.seq > said.have);
      // The other has just connected, or this one has: what it did not hear goes again.
      if (said.hello || said.again) sent = said.have;
      if (said.hello) tell({ again: true });
      return flush();
    }
    if (said.seq !== have + 1) return; // heard before, or after a gap that a new connection fills
    have = said.seq;
    parts.push(said.data);
    if (!said.more) {
      const text = new TextDecoder().decode(joined(parts));
      parts = [];
      tell();
      onMessage(JSON.parse(text));
    } else if (have - told >= AHEAD / 2) tell();
  }

  const beating = setInterval(() => {
    if (Date.now() - heardAt > lostAfter) end("nothing was heard from the other end");
    else tell();
  }, beat);
  beating.unref?.();

  function end(why) {
    if (over) return;
    close();
    onLost(why);
  }
  function close() {
    over = true;
    clearInterval(beating);
    socket.close();
    meet(false);
  }

  return {
    met,
    send(message) {
      if (over) return;
      const bytes = new TextEncoder().encode(JSON.stringify(message));
      for (let at = 0; at < bytes.length; at += PIECE) out.push({ seq: ++last, more: at + PIECE < bytes.length, data: base64(bytes.subarray(at, at + PIECE)) });
      flush();
    },
    /** Resolves when the other has all that was sent, or after `most` milliseconds. */
    async sent(most = 5000) {
      for (const until = Date.now() + most; out.length > 0 && !over && Date.now() < until;) await wait(20);
    },
    close,
  };
}

const base64 = (bytes) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");
const joined = (parts) => Buffer.concat(parts.map((part) => Buffer.from(part, "base64")));
