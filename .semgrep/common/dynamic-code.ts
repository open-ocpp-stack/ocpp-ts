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
window.eval(input);
// ruleid: dynamic-code-eval
self.eval(input);
// ruleid: dynamic-code-eval
global.eval(input);
// ruleid: dynamic-code-eval
const alias = eval;
// ok: dynamic-code-eval
evaluate(input);
// ok: dynamic-code-eval
const options = { eval: true };
// ok: dynamic-code-eval
this.eval("a");
// ok: dynamic-code-eval
this["eval"]("a");
// ok: dynamic-code-eval
calculator.eval(input);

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
// ok: dynamic-code-function
new library.Function(input);
// ok: dynamic-code-function
library.Function(input);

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
setTimeout("run(" + input, 10);
// ruleid: dynamic-code-timer
setTimeout("run(" + input + other, 10);
// ruleid: dynamic-code-timer
setTimeout(input + "()", 10);
// ruleid: dynamic-code-timer
setTimeout(input + "(" + other, 10);
// ruleid: dynamic-code-timer
setTimeout(`run${input}` + other, 10);
// ruleid: dynamic-code-timer
setTimeout(input + `(${other})`, 10);
// ruleid: dynamic-code-timer
setTimeout(input + `(${other}` + end, 10);
// ruleid: dynamic-code-timer
setTimeout(code + input, 10);
// ruleid: dynamic-code-timer
setInterval(String(input), 10);
// ruleid: dynamic-code-timer
globalThis.setTimeout("run()", 10);
// ruleid: dynamic-code-timer
globalThis.setInterval(`run(${input})`, 10);
// ruleid: dynamic-code-timer
globalThis.setTimeout(code, 10);
// ruleid: dynamic-code-timer
window.setTimeout("run(" + input, 10);
// ruleid: dynamic-code-timer
self.setInterval(code, 10);
// ruleid: dynamic-code-timer
global.setTimeout("run()", 10);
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
// ok: dynamic-code-timer
setInterval(session?.tick, 10);
// ok: dynamic-code-timer
setInterval(options.onTick ?? noop, 10);
// ok: dynamic-code-timer
setInterval(createTick(session), 10);
// ok: dynamic-code-timer
setInterval(createTick("heartbeat"), 10);
// ok: dynamic-code-timer
setInterval(list[0], 10);
// ok: dynamic-code-timer
setInterval(handlers["tick"], 10);
// ok: dynamic-code-timer
setTimeout(handler!, 10);
// ok: dynamic-code-timer
setTimeout(handler as Handler, 10);
// ok: dynamic-code-timer
await setTimeout(delay * 2);
// ok: dynamic-code-timer
await setTimeout(delay + margin);
// ok: dynamic-code-timer
await setTimeout(parse("5") + 1);
// ok: dynamic-code-timer
socket.setTimeout(ms * 2);
// ok: dynamic-code-timer
socket.setTimeout(30 * 1000, callback);
// ok: dynamic-code-timer
request.setTimeout(options.timeout ?? 1000, callback);
// ok: dynamic-code-timer
session.setTimeout("5s", callback);
class Session {
  #tick() {}
  start() {
    // ok: dynamic-code-timer
    setInterval(this.#tick, 10);
  }
}
