// ruleid: dynamic-code-eval
eval(input);
// ruleid: dynamic-code-eval
eval("1 + 1");
// ruleid: dynamic-code-eval
(0, eval)(input);
// ruleid: dynamic-code-eval
globalThis.eval(input);
// ruleid: dynamic-code-eval
globalThis["eval"](input);
// ruleid: dynamic-code-eval
const alias = eval;
// ok: dynamic-code-eval
evaluate(input);
// ok: dynamic-code-eval
const options = { eval: true };

// ruleid: dynamic-code-function
new Function(input);
// ruleid: dynamic-code-function
new Function("a", "return a");
// ruleid: dynamic-code-function
Function(input);
// ruleid: dynamic-code-function
new globalThis.Function(input);
// ruleid: dynamic-code-function
globalThis.Function(input);
// ok: dynamic-code-function
value instanceof Function;
// ok: dynamic-code-function
new FunctionTable(input);

const code = "run()";
// ruleid: dynamic-code-timer
setTimeout("run()", 10);
// ruleid: dynamic-code-timer
setTimeout(code, 10);
// ruleid: dynamic-code-timer
setTimeout(`run(${input})`, 10);
// ruleid: dynamic-code-timer
setInterval("run(" + input + ")", 10);
// ruleid: dynamic-code-timer
setInterval(String(input), 10);
// ruleid: dynamic-code-timer
globalThis.setTimeout("run()", 10);
// ruleid: dynamic-code-timer
globalThis.setInterval(`run(${input})`, 10);
// ruleid: dynamic-code-timer
globalThis.setTimeout(code, 10);
// ok: dynamic-code-timer
setTimeout(() => run(input), 10);
// ok: dynamic-code-timer
setTimeout(async () => { await run(input); }, 10);
// ok: dynamic-code-timer
setInterval(function () { run(input); }, 10);
// ok: dynamic-code-timer
setInterval(async function named() { await run(input); }, 10);
// ok: dynamic-code-timer
setTimeout(resolve, 10);
// ok: dynamic-code-timer
setInterval(session.tick, 10);
// ok: dynamic-code-timer
setTimeout(session.tick.bind(session), 10);
// ok: dynamic-code-timer
globalThis.setTimeout(() => run(input), 10);
// ok: dynamic-code-timer
globalThis.setTimeout(function () { run(input); }, 10);
// ok: dynamic-code-timer
globalThis.setTimeout(session.tick.bind(session), 10);
// ok: dynamic-code-timer
globalThis.setTimeout(resolve, 10);
class Session {
  #tick() {}
  start() {
    // ok: dynamic-code-timer
    setInterval(this.#tick, 10);
  }
}
