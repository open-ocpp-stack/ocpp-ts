import cp from "child_process";

// ruleid: child-process-exec
cp.exec(input);
// ruleid: child-process-shell
cp.execFileSync(input, [], { shell: true });
