const { execSync, spawn } = await import("child_process");
let { exec, execFile } = await import("child_process");

// ruleid: child-process-exec
execSync(input);
// ruleid: child-process-shell
spawn(input, { shell: true });
// ruleid: child-process-exec
exec(input);
// ruleid: child-process-shell
execFile(input, { shell: true });
