const { exec, spawn } = require("child_process");

// ruleid: child-process-exec
exec(input);
// ruleid: child-process-shell
spawn(input, { shell: true });
