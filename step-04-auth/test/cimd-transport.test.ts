import { describe, expect, it } from "vitest";

import {
  assertCimdResponseStatus,
  concatenateCimdResponseBody,
  isPublicCimdAddress,
} from "../src/cimd-transport";

describe("CIMD transport response handling", () => {
  it.each([301, 302, 303, 307, 308])("refuses HTTP %i redirects", (status) => {
    expect(() => assertCimdResponseStatus(status)).toThrow(`redirect (${status})`);
  });

  it("allows 304 Not Modified for conditional metadata revalidation", () => {
    expect(() => assertCimdResponseStatus(304)).not.toThrow();
  });

  it("concatenates CIMD response chunks without including buffer-pool offsets", () => {
    const body = concatenateCimdResponseBody([
      new Uint8Array([88, 65, 66, 89]).subarray(1, 3),
      new Uint8Array([67, 68]).subarray(0, 1),
    ]);

    expect([...new Uint8Array(body)]).toEqual([65, 66, 67]);
  });

  it("rejects special-use and non-public addresses before connecting", () => {
    for (const address of ["127.0.0.1", "169.254.169.254", "2001:db8::1", "::ffff:127.0.0.1"]) {
      expect(isPublicCimdAddress(address), address).toBe(false);
    }
    expect(isPublicCimdAddress("2606:4700:4700::1111")).toBe(true);
  });
});
