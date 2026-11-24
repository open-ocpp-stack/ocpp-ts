const cp = require("node:child_process");

// ruleid: child-process-exec
cp.execSync(input);
// ruleid: child-process-shell
cp.spawn(input, { shell: true });
