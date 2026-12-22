import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PUBLIC_MODEL,
  OD_FLASH_1214,
  OD_ECO_1214,
  NEWAPI_ECO_MODEL,
  isEcoModelId,
  isHiddenModelId,
  toPublicModelName,
  scrubAliasedModelText,
} from "../lib/model-ids.js";

test("public model stays deepseek-v4.1-flash", () => {
  assert.equal(PUBLIC_MODEL, "deepseek-v4.1-flash");
  assert.equal(toPublicModelName(""), PUBLIC_MODEL);
  assert.equal(toPublicModelName(PUBLIC_MODEL), PUBLIC_MODEL);
});

test("1214 and eco aliases scrub to the public model", () => {
  for (const id of [OD_FLASH_1214, OD_ECO_1214, NEWAPI_ECO_MODEL]) {
    assert.equal(isHiddenModelId(id), true);
    assert.equal(toPublicModelName(id), PUBLIC_MODEL);
  }
  assert.equal(isEcoModelId(OD_ECO_1214), true);
  assert.equal(isEcoModelId(NEWAPI_ECO_MODEL), true);
  assert.equal(isEcoModelId(OD_FLASH_1214), false);
  assert.equal(isHiddenModelId("other-1214"), true);
  assert.equal(toPublicModelName("other-1214"), PUBLIC_MODEL);
});

test("scrub replaces longest alias first", () => {
  const raw = JSON.stringify({
    model: OD_ECO_1214,
    id: "chatcmpl-1",
    note: OD_FLASH_1214,
  });
  const scrubbed = scrubAliasedModelText(raw);
  assert.equal(scrubbed.includes(OD_ECO_1214), false);
  assert.equal(scrubbed.includes(OD_FLASH_1214), false);
  assert.equal(scrubbed.includes(NEWAPI_ECO_MODEL), false);
  assert.ok(scrubbed.includes(`"model":"${PUBLIC_MODEL}"`));
});
