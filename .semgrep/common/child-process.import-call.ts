const cp = await import("node:child_process");

// ruleid: child-process-exec
cp.exec(input);
// ruleid: child-process-shell
cp.execFile(input, { shell: true });
