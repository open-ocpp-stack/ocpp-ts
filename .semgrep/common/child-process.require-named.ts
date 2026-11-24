const { exec, spawn } = require("child_process");
let { execSync, execFile } = require("child_process");

// ruleid: child-process-exec
exec(input);
// ruleid: child-process-shell
spawn(input, { shell: true });
// ruleid: child-process-exec
execSync(input);
// ruleid: child-process-shell
execFile(input, { shell: true });
