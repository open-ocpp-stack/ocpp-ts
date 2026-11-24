import cp, { exec as run } from "node:child_process";
import util, { promisify } from "node:util";

// ruleid: child-process-exec
const named = util.promisify(run);
// ruleid: child-process-exec
const member = promisify(cp.exec);
