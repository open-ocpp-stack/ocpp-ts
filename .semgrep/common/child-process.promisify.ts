import { exec } from "node:child_process";
import { promisify } from "node:util";

// ruleid: child-process-exec
const run = promisify(exec);
