import * as cp from "node:child_process";
import util from "node:util";

// ruleid: child-process-exec
const run = util.promisify(cp.exec);
