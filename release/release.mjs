// Makes a release: one `molten` for each system, packed, with checksums, what changed and the line that installs it.
//
//   mise run release                          the whole of it, into .molten/release/v<version>/, and nothing is sent anywhere
//   mise run release -- --version 0.1.0       the version, if no tag on this commit says it
//   mise run release -- --only linux-x64      one system, while working on this
//   mise run release -- --publish             the same, and then a release on GitHub with a tag at this commit,
//                                             which has to be on main there already
//
// Both Linux kernels are built here, linked against an old C library (release/sysroot.txt). The one for macOS is built
// on a Mac over ssh, $MOLTEN_MAC (jrh-mini), which also signs and tries the binary: in a folder of its own that is taken away
// again, with a Blood of its own in it. The Mac needs ssh, mise and Xcode's command line tools.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { installer, packedName, REPOSITORY } from "../cli/offer.mjs";
import { KERNEL_PROGRAMS, kernelOf, moltenCommit, root } from "../cli/install.mjs";
import { buildBinary, got, kept, NODE, once, versionHere } from "./build.mjs";

const { values: said } = parseArgs({ options: { version: { type: "string" }, only: { type: "string" }, publish: { type: "boolean" } } });
const version = (said.version ?? versionHere()).replace(/^v/, "");
const tag = `v${version}`;
const MAC = process.env.MOLTEN_MAC ?? "jrh-mini";
const PLATFORMS = {
  "linux-x64": { triple: "x86_64-unknown-linux-gnu", lib: "x86_64-linux-gnu" },
  "linux-arm64": { triple: "aarch64-unknown-linux-gnu", lib: "aarch64-linux-gnu" },
  "darwin-arm64": { mac: true },
};
const PACKAGES = { "temper-blood": "pkg/serve", "temper-blood-gateway": "pkg/gateway", "unikon-mcp-blood": "apps/unikon-mcp" };
const out = join(kept, tag);
const blood = /^blood = "(.*)"$/m.exec(readFileSync(join(root, "mise.toml"), "utf8"))[1];
const kernelCommit = kernelOf().pinned;
const kernelRepo = process.env.MOLTEN_KERNEL_REPO ?? "https://github.com/JacobHayes/temper-blood.git";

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
  const work = mkdtempSync(join(tmpdir(), "molten-cc-"));
  const script = (name, text) => writeFileSync(join(work, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  try {
    // Blood goes by the name of the C compiler, so it has to be called `clang`. It asks that where the linker is, and
    // then calls the linker itself.
    const clang = `${sh("sh", ["-c", "command -v clang"]).trim()} --target=${triple} --sysroot='${system}' -B'${gcc}' -L'${gcc}'`;
    script("ld.lld", `exec "$(${clang} -print-prog-name="$(basename "$0")")" "$@" ${LINK}`);
    script("clang", `case "$*" in *-print-prog-name=ld.lld*) for one in "$@"; do case "$one" in -print-prog-name=*) name=\${one#*=}; ln -sf ld.lld "${work}/$name" 2>/dev/null; echo "${work}/$name"; exit ;; esac; done ;; esac\nexec ${clang} "$@"`);
    for (const name of KERNEL_PROGRAMS) sh("mise", ["exec", `blood@${blood}`, "--", "blood", "build", PACKAGES[name], "--release", "--target", triple, "-o", join(dir, name)], { cwd: source, env: { ...process.env, BLOOD_CC: join(work, "clang") } });
    // What a system has to have is said in the release's notes, so nothing newer may have crept in.
    for (const name of KERNEL_PROGRAMS) if (/GLIBC_(ABI|2\.(29|[3-9]\d))/.test(readFileSync(join(dir, name), "latin1"))) throw new Error(`${name} for ${platform} needs a newer glibc than 2.28`);
  } finally { rmSync(work, { recursive: true, force: true }); }
});

// ---- The Mac

let away = null; // our folder there
const there = (script, options = {}) => sh("ssh", [MAC, `bash -lc ${quote(`set -euo pipefail; ${script}`)}`], options);
const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;
const onMac = () => (away ??= there("mktemp -d \"$HOME/.molten-release.XXXXXX\"").trim());
const leaveMac = () => { if (away) { try { there(`rm -rf ${quote(away)}`); } finally { away = null; } } };

const macKernel = () => once(join(kept, "kernel", kernelCommit, "darwin-arm64"), async (dir) => {
  const [source, at] = [await kernelSource(), onMac()];
  there(`mkdir -p ${at}/src && tar -xf - -C ${at}/src`, { input: sh("git", ["-C", source, "archive", "FETCH_HEAD"], { encoding: "buffer" }), stdio: ["pipe", "pipe", "inherit"] });
  const builds = KERNEL_PROGRAMS.map((name) => `mise exec github:anomalyco/blood@${blood} -- blood build ${PACKAGES[name]} --release -o ../kernel/${name} >&2`).join("; ");
  // Everything mise and Blood fetch and keep goes into that folder too.
  there(`cd ${at}/src; mkdir -p ../kernel; export MISE_DATA_DIR=${at}/mise MISE_CACHE_DIR=${at}/mise-cache XDG_CACHE_HOME=${at}/cache MISE_QUIET=1; ${builds}`);
  for (const name of KERNEL_PROGRAMS) { writeFileSync(join(dir, name), there(`cat ${at}/kernel/${name}`, { encoding: "buffer" })); chmodSync(join(dir, name), 0o755); }
});

/** Sign a binary for macOS, which runs none without, and see that it does run there. */
function signed(file) {
  const at = onMac();
  there(`cat > ${at}/molten; cd ${at}; chmod +x molten; codesign --force --sign - molten`, { input: readFileSync(file), stdio: ["pipe", "pipe", "inherit"] });
  const is = JSON.parse(there(`MOLTEN_CACHE=${at}/unpacked ${at}/molten version --json; codesign --verify --strict ${at}/molten`));
  writeFileSync(file, there(`cat ${at}/molten`, { encoding: "buffer" }));
  return is;
}

// ---- What changed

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
    `# Molten ${version}`, "", ...lines, "", "## Install", "",
    "```sh", `curl -fsSL ${REPOSITORY}/releases/download/${tag}/install.sh | sh`, "molten serve", "```", "",
    "One file is the server, its commands and a machine: `molten help`. Linux (x64 and arm64, glibc 2.28 or newer) and macOS 15 or newer on Apple silicon.",
    before ? "To upgrade, run that line again, `molten rehearse` to try the new version on a copy of your records, and start Molten again." : "", "",
    `Molten ${moltenCommit().slice(0, 12)}, kernel ${kernelCommit.slice(0, 12)}, Node ${NODE.slice(1)}.`, "",
  ].join("\n");
}

// ---- The whole of it

if (!/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) stop(`${version} is no version`);
if (said.only && !PLATFORMS[said.only]) stop(`--only takes one of ${Object.keys(PLATFORMS).join(", ")}`);
if (process.platform !== "linux") stop("releases are made on Linux, which builds for both kinds of it and asks a Mac for the third");
if (said.publish) {
  if (said.only) stop("a release has every system in it");
  if (moltenCommit().endsWith("+")) stop("files are changed that no commit has");
  git("fetch", "-q", "origin", "main");
  if (spawnSync("git", ["-C", root, "merge-base", "--is-ancestor", "HEAD", "FETCH_HEAD"]).status !== 0) stop("this commit is not on main at GitHub yet");
  if (git("ls-remote", "--tags", "origin", tag)) stop(`${tag} is there already`);
}
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
try {
  for (const platform of said.only ? [said.only] : Object.keys(PLATFORMS)) {
    say(`${platform}: the kernel`);
    const kernel = await (PLATFORMS[platform].mac ? macKernel() : linuxKernel(platform));
    const file = join(out, `molten-${platform}`);
    say(`${platform}: the binary`);
    let is = await buildBinary({ out: file, version, platform, kernel, strip: sh("sh", ["-c", "command -v llvm-strip || ls /usr/bin/llvm-strip-* | tail -n 1"]).trim() });
    if (PLATFORMS[platform].mac) is = signed(file);
    else if (platform === `linux-${process.arch}`) {
      const cache = mkdtempSync(join(tmpdir(), "molten-try-"));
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
} finally { leaveMac(); }
writeFileSync(join(out, "install.sh"), installer({ version }), { mode: 0o755 });
const assets = readdirSync(out).sort();
writeFileSync(join(out, "SHA256SUMS"), assets.map((name) => `${sha256(readFileSync(join(out, name)))}  ${name}\n`).join(""));
writeFileSync(join(kept, `${tag}.md`), notes());
say(`${tag} is in ${out}: ${[...assets, "SHA256SUMS"].join(", ")}`);
say(`what it says of itself is in ${join(kept, `${tag}.md`)}`);
if (said.publish) {
  sh("gh", ["release", "create", tag, "--repo", REPOSITORY.replace("https://github.com/", ""), "--target", git("rev-parse", "HEAD"), "--title", `Molten ${version}`, "--notes-file", join(kept, `${tag}.md`), ...readdirSync(out).map((name) => join(out, name))], { stdio: "inherit" });
} else say("nothing was published. `--publish` does");
