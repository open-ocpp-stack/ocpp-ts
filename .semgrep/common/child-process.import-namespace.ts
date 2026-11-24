import * as cp from "node:child_process";

// ruleid: child-process-exec
cp.exec(input);
// ruleid: child-process-exec
cp.execSync(`git ${input}`);
// ruleid: child-process-shell
cp.spawnSync(input, { shell: true });
// ok: child-process-exec
cp.exec("git status", callback);
// ok: child-process-exec
cp.execFile(input);
// ok: child-process-shell
cp.spawnSync("git", [input]);
