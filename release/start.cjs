// Runs a file that is on the disk. The code inside a binary can only `require` what Node has built in, so the first
// step out of it is this one (`release/launch.cjs`).
const { pathToFileURL } = require("node:url");
module.exports = (file) => import(pathToFileURL(file).href).catch((error) => { console.error(error); process.exit(1); });
