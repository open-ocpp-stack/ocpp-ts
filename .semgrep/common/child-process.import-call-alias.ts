const { exec: run, spawn: start } = await import("node:child_process");

// ruleid: child-process-exec
run(input);
// ruleid: child-process-shell
start(input, { shell: true });
