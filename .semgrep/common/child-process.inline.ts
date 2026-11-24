// The module is used without a name.

// ruleid: child-process-exec
require("node:child_process").exec(input);
// ruleid: child-process-exec
(await import("child_process")).execSync(input);
// ruleid: child-process-shell
require("child_process").spawn(input, { shell: true });
// ruleid: child-process-shell
(await import("node:child_process")).spawn(input, { shell: true });
