import { describe, expect, test } from "bun:test";
import { parseJsonRpcLines } from "../service/main";

describe("parseJsonRpcLines", () => {
  test("parses complete lines and keeps partial tail", () => {
    const first = parseJsonRpcLines('banner line\n{"id":1,"result":{}}\n{"id":2,"res', "");
    expect(first.messages).toHaveLength(1);
    expect(first.rest).toBe('{"id":2,"res');
    const second = parseJsonRpcLines('ult":{}}\n', first.rest);
    expect(second.messages[0]?.id).toBe(2);
  });
});
