import { exec, execFile, execSync, spawn, spawnSync } from "node:child_process";
import { exec as remote } from "./remote.js";

const fixed = "git status";
let changed = "git status";
if (input) changed = input;
const shell = true;
const withShell = { shell: true };

// ruleid: child-process-exec
exec(input);
// ruleid: child-process-exec
exec(`git ${input}`, callback);
// ruleid: child-process-exec
exec("git " + input);
// ruleid: child-process-exec
exec(changed);
// ruleid: child-process-exec
execSync(input, { encoding: "utf8" });
// ruleid: child-process-exec
const nested = () => exec(input);
// ruleid: child-process-shell
spawn(input, { shell: true });
// ruleid: child-process-shell
spawn(input, [], { stdio: "inherit", shell: true });
// ruleid: child-process-shell
spawn("git", [input], { shell: true });
// ruleid: child-process-shell
spawnSync(`git ${input}`, { shell: "/bin/sh" });
// ruleid: child-process-shell
spawnSync(input, { shell });
// ruleid: child-process-shell
spawn(input, withShell);
// ruleid: child-process-shell
execFile(input, [], { shell: useShell }, callback);
// ok: child-process-exec
exec("git status");
// ok: child-process-exec
execSync(fixed, { encoding: "utf8" });
// ok: child-process-exec
exec(`git status`, callback);
// ok: child-process-exec
/a/.exec(input);
// ok: child-process-exec
remote(input);
// ok: child-process-exec
execFile("git", [input]);
// ok: child-process-shell
spawn("git status", { shell: true });
// ok: child-process-shell
spawn("git status", [], { shell: "/bin/sh" });
// ok: child-process-shell
spawn(input, [input], { shell: false });
// ok: child-process-shell
execFile("git", [input], { encoding: "utf8" });
// ok: child-process-shell
template.render(input, { shell: true });
