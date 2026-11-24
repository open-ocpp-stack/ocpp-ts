const source = "^a+$";
// ruleid: sdk-regexp-from-value
new RegExp(input);
// ruleid: sdk-regexp-from-value
new RegExp(input, "u");
// ruleid: sdk-regexp-from-value
RegExp(input);
// ruleid: sdk-regexp-from-value
new RegExp(`^${input}$`);
// ruleid: sdk-regexp-from-value
new RegExp("^" + input);
// ruleid: sdk-regexp-from-value
new globalThis.RegExp(input);
// ruleid: sdk-regexp-from-value
globalThis.RegExp(input);
// ok: sdk-regexp-from-value
const literal = /^a+$/u;
// ok: sdk-regexp-from-value
new RegExp("^a+$", "u");
// ok: sdk-regexp-from-value
new RegExp(source);
// ok: sdk-regexp-from-value
RegExp(`^a+$`);
// ok: sdk-regexp-from-value
new RegExp(/^a+$/, "g");
// ok: sdk-regexp-from-value
RegExp(/^a+$/, "g");
// ok: sdk-regexp-from-value
new library.RegExp(input);
// ok: sdk-regexp-from-value
library.RegExp(input);

// ruleid: sdk-math-random
Math.random();
// ruleid: sdk-math-random
list.map(Math.random);
// ruleid: sdk-math-random
Math["random"]();
// ruleid: sdk-math-random
globalThis.Math.random();
// ruleid: sdk-math-random
window.Math.random();
// ruleid: sdk-math-random
self.Math.random();
// ruleid: sdk-math-random
global.Math.random();
// ruleid: sdk-math-random
const { random } = Math;
// ruleid: sdk-math-random
const { random: pick } = Math;
// ruleid: sdk-math-random
let { random: first, floor: round } = Math;
// ruleid: sdk-math-random
var { random: second } = Math;
// ok: sdk-math-random
Math.floor(input);
// ok: sdk-math-random
globalThis.crypto.randomUUID();
// ok: sdk-math-random
const { floor } = Math;
// ok: sdk-math-random
let { ceil } = Math;
// ok: sdk-math-random
library.Math.random();
