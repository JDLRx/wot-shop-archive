import { afterEach, describe, expect, it } from "vitest";
import { sanitizeHttpUrl } from "@/lib/normalize";
import { verifyAdminSecret } from "@/lib/security";

describe("security helpers", () => {
  const origSecret = process.env.ADMIN_SECRET;

  afterEach(() => {
    if (origSecret === undefined) delete process.env.ADMIN_SECRET;
    else process.env.ADMIN_SECRET = origSecret;
  });

  it("allows only http and https URLs and rejects javascript/data schemes", () => {
    expect(sanitizeHttpUrl("https://worldoftanks.eu/en/news/specials/test/")).toBe(
      "https://worldoftanks.eu/en/news/specials/test/"
    );
    expect(sanitizeHttpUrl("http://example.com/offer")).toBe(
      "http://example.com/offer"
    );
    expect(sanitizeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeHttpUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(sanitizeHttpUrl("not-a-url")).toBeNull();
    expect(sanitizeHttpUrl("")).toBeNull();
  });

  it("verifies admin secret safely including multi-byte UTF-8 inputs", () => {
    process.env.ADMIN_SECRET = "super-secret-123";

    const okReq = new Request("http://localhost/api/admin/verify", {
      headers: { "x-admin-secret": "super-secret-123" },
    });
    expect(verifyAdminSecret(okReq)).toBe(true);

    // Same UTF-16 length (16) but different UTF-8 byte length (previously threw RangeError)
    const utf8Req = new Request("http://localhost/api/admin/verify", {
      headers: { "x-admin-secret": "süper-sëcret-123" },
    });
    expect(verifyAdminSecret(utf8Req)).toBe(false);

    const wrongReq = new Request("http://localhost/api/admin/verify", {
      headers: { "x-admin-secret": "wrong" },
    });
    expect(verifyAdminSecret(wrongReq)).toBe(false);
  });
});
