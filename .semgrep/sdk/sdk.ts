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

// ruleid: sdk-math-random
Math.random();
// ruleid: sdk-math-random
list.map(Math.random);
// ruleid: sdk-math-random
Math["random"]();
// ruleid: sdk-math-random
globalThis.Math.random();
// ruleid: sdk-math-random
const { random } = Math;
// ruleid: sdk-math-random
const { random: pick } = Math;
// ok: sdk-math-random
Math.floor(input);
// ok: sdk-math-random
globalThis.crypto.randomUUID();
// ok: sdk-math-random
const { floor } = Math;
