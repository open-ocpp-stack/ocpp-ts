import { exec as run, execFileSync as file, execSync as runSync } from "child_process";

// ruleid: child-process-exec
run(input);
// ruleid: child-process-exec
runSync(input);
// ruleid: child-process-shell
file(input, { shell: true });
// ok: child-process-exec
run("git status");
// ok: child-process-exec
file(input);
