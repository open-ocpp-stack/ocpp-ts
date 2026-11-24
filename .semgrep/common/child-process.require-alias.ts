const { exec: run, spawn: start } = require("node:child_process");
let { exec: letRun, spawn: letStart } = require("node:child_process");
var { exec: varRun, spawn: varStart } = require("node:child_process");

// ruleid: child-process-exec
run(input);
// ruleid: child-process-shell
start(input, { shell: true });
// ruleid: child-process-exec
letRun(input);
// ruleid: child-process-shell
letStart(input, { shell: true });
// ruleid: child-process-exec
varRun(input);
// ruleid: child-process-shell
varStart(input, { shell: true });
