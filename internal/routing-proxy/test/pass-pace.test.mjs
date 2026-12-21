import assert from "node:assert/strict";
import { sliceSsePayload, paceSseBlock } from "../lib/sse-pace.js";
import { createInflightSplit } from "../lib/inflight-split.js";

const tool = {
  choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "{\"q\":" } }] } }],
};
assert.equal(sliceSsePayload(tool).length, 1);
assert.deepEqual(sliceSsePayload(tool)[0].choices[0].delta.tool_calls, tool.choices[0].delta.tool_calls);

const reasoning = { choices: [{ delta: { reasoning_content: "think ".repeat(20) } }] };
assert.equal(sliceSsePayload(reasoning, { maxChars: 8 }).length, 1);

const jsonPayload = { choices: [{ delta: { content: "{\"a\":\"" + "x".repeat(40) + "\"}" } }] };
assert.equal(sliceSsePayload(jsonPayload, { jsonObject: true, maxChars: 8 }).length, 1);

const text = { choices: [{ delta: { content: "abcdefghijklmnop" } }] };
const slices = sliceSsePayload(text, { maxChars: 4 });
assert.ok(slices.length > 1);
assert.equal(slices.map((s) => s.choices[0].delta.content).join(""), "abcdefghijklmnop");

const kept = paceSseBlock(": ping\n\n");
assert.equal(kept[0], ": ping\n\n");

const split = createInflightSplit({ max: 4, reserved: 2, waitMs: 20, queueMax: 4 });
const p1 = await split.acquire("pass");
const p2 = await split.acquire("pass");
assert.equal(p1.ok && p2.ok, true);
const p3 = await split.acquire("pass");
assert.equal(p3.ok, false);
const payg = await split.acquire("payg");
assert.equal(payg.ok, true);
p1.release();
assert.equal(split.snapshot().pass, 1);
p2.release();
payg.release();
assert.equal(split.snapshot().total, 0);

const held = await split.acquire("pass");
held.release();
assert.equal(split.snapshot().total, 0);

console.log("pass-pace ok");
