import { describe, expect, it } from "vitest";
import { handOffBlockedClass } from "../index.ts";

describe("handOffBlockedClass", () => {
  it.each([
    ["127.0.0.1", "loopback"],
    ["::1", "loopback"],
    ["10.1.2.3", "private"],
    ["172.16.0.1", "private"],
    ["192.168.1.1", "private"],
    ["169.254.169.254", "link-local"],
    ["fe80::1", "link-local"],
    ["100.64.0.1", "shared"],
    ["224.0.0.1", "multicast"],
    ["ff02::1", "multicast"],
    ["0.0.0.0", "unspecified"],
    ["::", "unspecified"],
    ["fc00::1", "unique-local"],
    ["fd12:3456::1", "unique-local"],
    ["240.0.0.1", "reserved"],
    ["::ffff:169.254.169.254", "link-local"],
    ["::ffff:7f00:1", "loopback"],
    ["::ffff:10.0.0.1", "private"],
    ["::127.0.0.1", "reserved"],
    ["64:ff9b::a9fe:a9fe", "reserved"],
    ["2002:a9fe:a9fe::1", "link-local"],
    ["not an ip", "reserved"]
  ])("refuses %s as %s", (ip, expected) => {
    expect(handOffBlockedClass(ip)).toBe(expected);
  });

  it.each(["8.8.8.8", "1.1.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"])("lets the public %s through", (ip) => {
    expect(handOffBlockedClass(ip)).toBeUndefined();
  });
});
