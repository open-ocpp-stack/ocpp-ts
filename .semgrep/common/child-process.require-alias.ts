const { exec: run, spawn: start } = require("node:child_process");

// ruleid: child-process-exec
run(input);
// ruleid: child-process-shell
start(input, { shell: true });
