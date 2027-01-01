// Makes a release: one `quicksilver` for each system, packed, with checksums, what changed and the line that installs
// it.
//
//   mise run release                          what this machine can build, into .quicksilver/release/v<version>/, and nothing is sent
//   mise run release -- --version 0.1.0       the version, if no tag on this commit says it
//   mise run release -- --only linux-x64      one system
//   mise run release -- --together            builds nothing: checksums, install.sh and what changed, for what is in that folder
//   mise run release -- --publish             the same, and then a release on GitHub with a tag at this commit,
//                                             which has to be on main there already
//
// `.github/workflows/release.yml` does it for a tag that is pushed: each system on a runner of its own, where
// `e2e/binary.mjs` tries the binary, and then `--publish`.
//
// The app for a Mac (`client/`) comes from that workflow too, which puts its .dmg into the folder before `--together`.
//
// A Linux builds for both kinds of it, linked against an old C library (release/sysroot.txt), and needs clang and lld.
// A Mac builds for itself, and needs Xcode's command line tools, and Homebrew's llvm and lld for WebAssembly.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { installer, packedName, REPOSITORY } from "../cli/offer.mjs";
import { KERNEL_PROGRAMS, kernelOf, quicksilverCommit, root } from "../cli/install.mjs";
import { buildBinary, got, kept, NODE, once, versionHere } from "./build.mjs";

const { values: said } = parseArgs({ options: { version: { type: "string" }, only: { type: "string" }, together: { type: "boolean" }, publish: { type: "boolean" } } });
const version = (said.version ?? versionHere()).replace(/^v/, "");
const tag = `v${version}`;
const PLATFORMS = {
  "linux-x64": { triple: "x86_64-unknown-linux-gnu", lib: "x86_64-linux-gnu" },
  "linux-arm64": { triple: "aarch64-unknown-linux-gnu", lib: "aarch64-linux-gnu" },
  "darwin-arm64": {},
};
const PACKAGES = { "temper-blood": "pkg/serve", "temper-blood-gateway": "pkg/gateway", "unikon-mcp-blood": "apps/unikon-mcp" };
const out = join(kept, tag);
const blood = /^blood = "(.*)"$/m.exec(readFileSync(join(root, "mise.toml"), "utf8"))[1];
const kernelCommit = kernelOf().pinned;
const kernelRepo = process.env.QUICKSILVER_KERNEL_REPO ?? "https://github.com/JacobHayes/temper-blood.git";

const say = (line) => console.log(`release: ${line}`);
const stop = (why) => { console.error(`release: ${why}`); process.exit(1); };
const sh = (command, args, options = {}) => execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 1 << 30, ...options });
const git = (...args) => sh("git", ["-C", root, ...args]).trim();
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

const sysroot = (arch) => once(join(kept, "sysroot", `${arch}-${sha256(readFileSync(join(root, "release/sysroot.txt"))).slice(0, 12)}`), async (dir) => {
  for (const [hash, of, path] of readFileSync(join(root, "release/sysroot.txt"), "utf8").split("\n").filter((line) => line && !line.startsWith("#")).map((line) => line.split("  "))) {
    if (of !== arch) continue;
    sh("dpkg-deb", ["-x", await got(`https://archive.debian.org/debian/${path}`, hash, join(kept, "fetched", path.split("/").at(-1))), dir]);
  }
  // A link from the root of that system leads out of this folder until it is made one from where it is.
  for (const name of readdirSync(dir, { recursive: true })) {
    const path = join(dir, name);
    if (!lstatSync(path).isSymbolicLink() || !readlinkSync(path).startsWith("/")) continue;
    const to = relative(dirname(path), join(dir, readlinkSync(path)));
    rmSync(path);
    symlinkSync(to, path);
  }
});

// The program itself. `mise exec` in the kernel's source would also fetch what only the kernel's own tests need.
const bloodProgram = () => sh("mise", ["which", "blood", "--tool", `blood@${blood}`]).trim();

const kernelSource = () => once(join(kept, "kernel", kernelCommit, "src"), (dir) => {
  sh("git", ["-C", dir, "init", "-q"]);
  sh("git", ["-C", dir, "fetch", "-q", "--depth", "1", kernelRepo, kernelCommit]);
  sh("git", ["-C", dir, "checkout", "-q", "FETCH_HEAD"]);
});

/** What the linker is told besides: relocations packed the newer way need glibc 2.36, whatever library was linked against. */
const LINK = "-z nopack-relative-relocs";

/** The kernel's programs for one Linux, built here. */
const linuxKernel = (platform) => once(join(kept, "kernel", kernelCommit, `${platform}-${sha256(LINK).slice(0, 8)}`), async (dir) => {
  const { triple, lib } = PLATFORMS[platform];
  const [source, system] = [await kernelSource(), await sysroot(platform.split("-")[1])];
  const gcc = join(system, "usr/lib/gcc", lib, "10");
  const work = mkdtempSync(join(tmpdir(), "quicksilver-cc-"));
  const script = (name, text) => writeFileSync(join(work, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  try {
    // Blood goes by the name of the C compiler, so it has to be called `clang`. It asks that where the linker is, and
    // then calls the linker itself.
    const clang = `${sh("sh", ["-c", "command -v clang"]).trim()} --target=${triple} --sysroot='${system}' -B'${gcc}' -L'${gcc}'`;
    script("ld.lld", `exec "$(${clang} -print-prog-name="$(basename "$0")")" "$@" ${LINK}`);
    script("clang", `case "$*" in *-print-prog-name=ld.lld*) for one in "$@"; do case "$one" in -print-prog-name=*) name=\${one#*=}; ln -sf ld.lld "${work}/$name" 2>/dev/null; echo "${work}/$name"; exit ;; esac; done ;; esac\nexec ${clang} "$@"`);
    for (const name of KERNEL_PROGRAMS) sh(bloodProgram(), ["build", PACKAGES[name], "--release", "--target", triple, "-o", join(dir, name)], { cwd: source, env: { ...process.env, BLOOD_CC: join(work, "clang") } });
    // What a system has to have is said in the release's notes, so nothing newer may have crept in.
    for (const name of KERNEL_PROGRAMS) if (/GLIBC_(ABI|2\.(29|[3-9]\d))/.test(readFileSync(join(dir, name), "latin1"))) throw new Error(`${name} for ${platform} needs a newer glibc than 2.28`);
    cpSync(join(source, "tools/wasm_runner.mjs"), join(dir, "wasm_runner.mjs"));
  } finally { rmSync(work, { recursive: true, force: true }); }
});

/** The kernel's programs for the Mac this is. */
const macKernel = () => once(join(kept, "kernel", kernelCommit, "darwin-arm64"), async (dir) => {
  const source = await kernelSource();
  for (const name of KERNEL_PROGRAMS) sh(bloodProgram(), ["build", PACKAGES[name], "--release", "-o", join(dir, name)], { cwd: source });
  cpSync(join(source, "tools/wasm_runner.mjs"), join(dir, "wasm_runner.mjs"));
});

/** What Quicksilver comes with to check webhooks, built from system/webhooks. It is the same for every system. */
const webhooks = () => {
  const from = join(root, "system/webhooks");
  const sources = readdirSync(from).filter((name) => name.endsWith(".blood")).sort();
  return once(join(kept, "webhooks", `${kernelCommit}-${sha256(sources.map((name) => readFileSync(join(from, name))).join("")).slice(0, 12)}`), async (dir) => {
    const mac = process.platform === "darwin";
    const kernel = await (mac ? macKernel() : linuxKernel(`${process.platform}-${process.arch}`));
    // Apple's own clang builds no WebAssembly.
    const brew = (name, program) => join(sh("brew", ["--prefix", name]).trim(), "bin", program);
    const tools = mac ? { BLOOD_CC: brew("llvm", "clang"), BLOOD_WASM_LD: brew("lld", "wasm-ld") } : {};
    sh(join(kernel, "temper-blood"), ["build-modules", join(from, "webhooks.blood"), "--out", dir], { env: { ...process.env, ...tools, BLOOD_BIN: bloodProgram() } });
  });
};

// ---- What changed

/** The app for a Mac, which a release has one of. Its name says it if nobody signed it, so that no link to the signed one gives it. */
const macApp = () => (existsSync(out) ? readdirSync(out) : []).filter((name) => /^Quicksilver-macos-[\w-]+\.dmg$/.test(name));
const aboutMacApp = (name) => `The app for a Mac, which shows the servers you use, is \`${name}\`, for macOS 14 or newer on Apple silicon.${name.includes("unsigned")
  ? " It is not signed with Apple, so macOS refuses it at first: open it once, then press Open Anyway in System Settings under Privacy & Security." : ""}`;

/** What the release says of itself: for the first what there is, and after that what each change since the last one says. */
function notes() {
  const before = git("tag", "--list", "v*", "--merged", "HEAD", "--sort=-v:refname").split("\n").filter((one) => one && one !== tag)[0];
  const apps = readdirSync(join(root, "apps")).filter((name) => existsSync(join(root, "apps", name, "app.json"))).map((name) => JSON.parse(readFileSync(join(root, "apps", name, "app.json"), "utf8")));
  const lines = before
    ? git("log", "--no-merges", "--reverse", "--format=%s", `${before}..HEAD`).split("\n")
      .filter((line) => line && !/^(merge\b|(test|docs|build|chore|ci)[(:,])/i.test(line))
      .map((line) => line.replace(/^(feat|fix)(\(([^)]+)\))?: /, (_, _kind, _of, area) => (area ? `${area}: ` : ""))).map((line) => `- ${line[0].toUpperCase()}${line.slice(1)}`)
    : ["The first release. Small apps that people and agents build, change and use together, while they run. In the catalog of every new forge:", "", ...apps.map(({ title, summary }) => `- **${title}**: ${summary}`)];
  return [
    `# Quicksilver ${version}`, "", ...lines, "", "## Install", "",
    "```sh", `curl -fsSL ${REPOSITORY}/releases/download/${tag}/install.sh | sh`, "quicksilver serve", "```", "",
    "One file is the server, its commands and a machine: `quicksilver help`. Linux (x64 and arm64, glibc 2.28 or newer) and macOS 15 or newer on Apple silicon.",
    ...macApp().flatMap((name) => ["", aboutMacApp(name), ""]),
    before ? "To upgrade, run that line again, `quicksilver rehearse` to try the new version on a copy of your records, and start Quicksilver again." : "", "",
    `Quicksilver ${quicksilverCommit().slice(0, 12)}, kernel ${kernelCommit.slice(0, 12)}, Node ${NODE.slice(1)}.`, "",
  ].join("\n");
}

// ---- The whole of it

if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) stop(`${version} is no version`);
if (said.only && !PLATFORMS[said.only]) stop(`--only takes one of ${Object.keys(PLATFORMS).join(", ")}`);
const HERE = `${process.platform}-${process.arch}`;
const built = Object.keys(PLATFORMS).filter((one) => (process.platform === "darwin" ? one === HERE : one.startsWith(process.platform)));
if (said.only && !built.includes(said.only)) stop(`${said.only} is not built on ${HERE}. Here it is ${built.join(" and ") || "none"}`);

if (!said.together && !said.publish) {
  if (!said.only) rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const platform of said.only ? [said.only] : built) {
    say(`${platform}: the kernel`);
    const kernel = await (platform.startsWith("darwin") ? macKernel() : linuxKernel(platform));
    const file = join(out, `quicksilver-${platform}`);
    say(`${platform}: the binary`);
    const strip = platform.startsWith("darwin") ? undefined : sh("sh", ["-c", "command -v llvm-strip || ls /usr/bin/llvm-strip-* | tail -n 1"]).trim();
    let is = await buildBinary({ out: file, version, platform, kernel, webhooks: await webhooks(), strip });
    if (platform === HERE) {
      const cache = mkdtempSync(join(tmpdir(), "quicksilver-try-"));
      try { is = JSON.parse(sh(file, ["version", "--json"], { env: { HOME: cache, PATH: "/usr/bin:/bin" } })); } finally { rmSync(cache, { recursive: true, force: true }); }
    }
    if (is.version !== version || is.kernel !== kernelCommit || is.platform !== platform) stop(`the binary for ${platform} says it is ${JSON.stringify(is)}`);
    const packed = gzipSync(readFileSync(file), { level: 9 });
    // What the gateway sends in one piece (64 MiB). Over that a server could not give its binary to a machine.
    if (packed.length > 64 * 1024 * 1024) stop(`${packedName(platform)} is ${packed.length} bytes, which is more than the gateway sends`);
    writeFileSync(join(out, packedName(platform)), packed);
    say(`${platform}: ${Math.round(statSync(file).size / 1e6)} MB, ${Math.round(packed.length / 1e6)} MB packed`);
    rmSync(file);
  }
}
if (said.only) process.exit(0);

const packed = Object.keys(PLATFORMS).map(packedName).filter((name) => existsSync(join(out, name)));
if (said.publish || said.together) {
  const missing = Object.keys(PLATFORMS).map(packedName).filter((name) => !packed.includes(name));
  if (macApp().length !== 1) missing.push("the app for a Mac (Quicksilver-macos-*.dmg)");
  if (missing.length) stop(`a release has every system in it, and ${missing.join(", ")} is not in ${out}`);
}
if (said.publish) {
  if (quicksilverCommit().endsWith("+")) stop("files are changed that no commit has");
  git("fetch", "-q", "origin", "main");
  if (spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", "HEAD", "FETCH_HEAD"]).status !== 0) stop("this commit is not on main at GitHub yet");
  const tagged = git("ls-remote", "origin", `refs/tags/${tag}`, `refs/tags/${tag}^{}`).split("\n").at(-1).split("\t")[0];
  if (tagged && tagged !== git("rev-parse", "HEAD")) stop(`${tag} is on another commit already`);
}
writeFileSync(join(out, "install.sh"), installer({ version }), { mode: 0o755 });
const assets = [...packed, ...macApp(), "install.sh"].sort();
writeFileSync(join(out, "SHA256SUMS"), assets.map((name) => `${sha256(readFileSync(join(out, name)))}  ${name}\n`).join(""));
writeFileSync(join(kept, `${tag}.md`), notes());
say(`${tag} is in ${out}: ${[...assets, "SHA256SUMS"].join(", ")}`);
say(`what it says of itself is in ${join(kept, `${tag}.md`)}`);
if (said.publish) {
  sh("gh", ["release", "create", tag, "--repo", REPOSITORY.replace("https://github.com/", ""), "--verify-tag", "--title", `Quicksilver ${version}`, "--notes-file", join(kept, `${tag}.md`), ...(version.includes("-") ? ["--prerelease"] : []), ...[...assets, "SHA256SUMS"].map((name) => join(out, name))], { stdio: "inherit" });
} else say("nothing was published. `--publish` does");
