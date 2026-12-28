import assert from "node:assert/strict";
import { sliceSsePayload, paceSseBlock } from "../lib/sse-pace.js";
import { createInflightSplit } from "../lib/inflight-split.js";
import { usageFromSseText } from "../lib/pass-bridge.js";

const tool = {
  choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: "{\"q\":" } }] } }],
};
assert.equal(sliceSsePayload(tool).length, 1);
assert.deepEqual(sliceSsePayload(tool)[0].choices[0].delta.tool_calls, tool.choices[0].delta.tool_calls);

const reasoning = { choices: [{ delta: { reasoning_content: "think ".repeat(20) } }] };
assert.equal(sliceSsePayload(reasoning, { maxChars: 8 }).length, 1);

const jsonPayload = { choices: [{ delta: { content: "{\"a\":\"" + "x".repeat(40) + "\"}" } }] };
assert.equal(sliceSsePayload(jsonPayload, { jsonObject: true, maxChars: 8 }).length, 1);

const text = { choices: [{ delta: { content: "abcdefghijklmnop" }, finish_reason: "stop" }] };
const slices = sliceSsePayload(text, { maxChars: 4 });
assert.ok(slices.length > 1);
assert.equal(slices.map((s) => s.choices[0].delta.content).join(""), "abcdefghijklmnop");
assert.equal(slices[0].choices[0].finish_reason, null);
assert.equal(slices.at(-1).choices[0].finish_reason, "stop");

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

const reserved = createInflightSplit({ max: 4, reserved: 2, waitMs: 200, queueMax: 4 });
const a = await reserved.acquire("pass");
const b = await reserved.acquire("pass");
const queued = reserved.acquire("pass");
const paygSlot = await reserved.acquire("payg");
assert.equal(paygSlot.ok, true);
paygSlot.release();
assert.equal(reserved.snapshot().pass, 2);
a.release();
const granted = await queued;
assert.equal(granted.ok, true);
assert.equal(reserved.snapshot().pass, 2);
granted.release();
b.release();
assert.equal(reserved.snapshot().total, 0);

const forwarded = [
  `data: ${JSON.stringify({ choices: [{ delta: { content: "hello world", reasoning_content: "plan" } }] })}`,
  `data: ${JSON.stringify({ usage: { prompt_tokens: 12, completion_tokens: 3, prompt_tokens_details: { cached_tokens: 2 } } })}`,
  "data: [DONE]",
].join("\n");
const billed = usageFromSseText(forwarded);
assert.equal(billed.prompt_tokens, 12);
assert.equal(billed.completion_tokens, 3);
assert.equal(billed.cache_tokens, 2);
assert.equal(billed.estimated, false);
assert.equal(usageFromSseText("").completion_tokens, 0);
const jsonBill = usageFromSseText(JSON.stringify({ usage: { input_tokens: 8, output_tokens: 2 } }));
assert.equal(jsonBill.prompt_tokens, 8);
assert.equal(jsonBill.completion_tokens, 2);

const abortSplit = createInflightSplit({ max: 2, reserved: 0, waitMs: 20, queueMax: 2 });
const abortSlot = await abortSplit.acquire("pass");
assert.equal(abortSlot.ok, true);
abortSlot.release();
abortSlot.release();
assert.equal(abortSplit.snapshot().total, 0);
const afterAbort = await abortSplit.acquire("pass");
assert.equal(afterAbort.ok, true);
afterAbort.release();

// A runtime change applies at once: a raised max serves waiters, a lowered one waits for slots to drain.
const live = createInflightSplit({ max: 1, reserved: 0, waitMs: 1000, queueMax: 4 });
const first = await live.acquire("payg");
const second = live.acquire("payg");
live.configure({ max: 2, waitMs: 1000, queueMax: 4 });
assert.equal((await second).ok, true);
live.configure({ max: 1, waitMs: 1000, queueMax: 4 });
const third = live.acquire("payg");
first.release();
assert.deepEqual([live.snapshot().total, live.snapshot().waiting], [1, 1]);
(await second).release();
(await third).release();
assert.equal(live.snapshot().total, 0);

// A client that leaves the queue frees its place, and a max of 0 is uncapped.
const one = await live.acquire("payg");
const ac = new AbortController();
const left = live.acquire("payg", ac.signal);
ac.abort();
assert.equal((await left).reason, "client_closed");
assert.equal(live.snapshot().waiting, 0);
one.release();
live.configure({ max: 0, waitMs: 1, queueMax: 0 });
for (let i = 0; i < 5; i++) assert.equal((await live.acquire("pass")).ok, true);

console.log("pass-pace ok");
