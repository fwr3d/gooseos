// Copies the built installer to release/GooseOS-Setup.exe, the name the download page links to.
import { readdirSync, mkdirSync, copyFileSync, statSync } from "node:fs";
import { join } from "node:path";

const dir = "src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis";
const exe = readdirSync(dir).filter(f => f.endsWith("-setup.exe"))
  .map(f => join(dir, f))
  .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
if (!exe) throw new Error("No installer found in " + dir);
mkdirSync("release", { recursive: true });
copyFileSync(exe, "release/GooseOS-Setup.exe");
const mb = (statSync("release/GooseOS-Setup.exe").size / 1048576).toFixed(1);
console.log(`release/GooseOS-Setup.exe (${mb} MB)`);
