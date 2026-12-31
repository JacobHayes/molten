// Reads a code off another screen with the phone's camera: a sign-in link, an invite, or any other address of a server.
// The picture stays in this page, which is the client's own. No server's page gets the camera (`on_permission_request`
// in `frame.rs`).
import jsQR from "jsqr";
import { h } from "../../shell/js/parts.js";

export const canScan = () => !!navigator.mediaDevices?.getUserMedia;

/** What the camera sees is looked at in this many pixels a side, which has a few for each part of the largest code. */
const SIDE = 640;

const why = ({ name }) => new Error(name === "NotAllowedError" ? "Quicksilver may not use the camera. Let it in this phone's settings, or paste the link."
  : name === "NotFoundError" || name === "OverconstrainedError" ? "This phone has no camera that Quicksilver can use. Paste the link."
    : "The camera did not start. Another app may be using it. Try again, or paste the link.");

/** Show what the camera sees until there is a code in it. Answers with what that says, or null if somebody put it away. */
export async function scan() {
  if (!canScan()) throw why({ name: "NotFoundError" });
  const camera = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 1280 } } }).catch((error) => { throw why(error); });
  const video = h("video", { autoplay: true, playsinline: true });
  video.muted = true;
  video.srcObject = camera;
  const canvas = Object.assign(document.createElement("canvas"), { width: SIDE, height: SIDE });
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const box = h("dialog", { class: "scan", "aria-label": "Scan a code" },
    h("p", null, "Point the camera at the code. On your other device it is behind your name, under “Sign in another device”."),
    video, h("button", { type: "button", onclick: () => box.close() }, "Cancel"));
  document.body.append(box);
  box.showModal();
  try {
    return await new Promise((done) => {
      box.onclose = () => done(null);
      // Out of sight the system takes the camera away, and the picture would stand still.
      document.addEventListener("visibilitychange", () => box.close(), { once: true });
      const look = () => {
        if (!box.open) return;
        const { videoWidth: width, videoHeight: height } = video;
        const side = Math.min(width, height);
        if (side > 0) {
          context.drawImage(video, (width - side) / 2, (height - side) / 2, side, side, 0, 0, SIDE, SIDE);
          const code = jsQR(context.getImageData(0, 0, SIDE, SIDE).data, SIDE, SIDE, { inversionAttempts: "dontInvert" });
          if (code?.data) return done(code.data);
        }
        setTimeout(look, 120);
      };
      look();
    });
  } finally {
    box.onclose = null;
    box.remove();
    for (const track of camera.getTracks()) track.stop();
  }
}
