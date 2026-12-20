import { test } from "node:test";
import * as assert from "node:assert/strict";
import { checkTarget, isBlockedAddress, isLocalHost, isPlainHttp, parseIPv6 } from "../http/safety";

test("metadata and link-local IPv4 are blocked", () => {
  for (const ip of ["169.254.169.254", "169.254.0.1", "169.254.170.2", "100.100.100.200"])
    assert.equal(isBlockedAddress(ip), true, ip);
  for (const ip of ["127.0.0.1", "10.0.0.5", "8.8.8.8", "169.253.1.1"]) assert.equal(isBlockedAddress(ip), false, ip);
});

test("IPv6 link-local, AWS metadata and mapped IPv4 are blocked", () => {
  for (const ip of ["fe80::1", "febf::1", "fd00:ec2::254", "::ffff:169.254.169.254", "::ffff:a9fe:a9fe"])
    assert.equal(isBlockedAddress(ip), true, ip);
  for (const ip of ["::1", "2001:db8::1", "::ffff:127.0.0.1"]) assert.equal(isBlockedAddress(ip), false, ip);
  assert.deepEqual(parseIPv6("::1"), [0, 0, 0, 0, 0, 0, 0, 1]);
  assert.equal(parseIPv6("1::2::3"), undefined);
});

test("checkTarget blocks encoded forms of the metadata address", () => {
  for (const url of [
    "http://169.254.169.254/latest/meta-data/",
    "http://2852039166/",
    "http://0xa9fea9fe/",
    "http://0251.0376.0251.0376/",
    "http://169.254.169.254.:80/",
    "http://[::ffff:169.254.169.254]/",
    "http://[fe80::1]/",
    "http://metadata.google.internal/computeMetadata/v1/",
    "http://METADATA.GOOGLE.INTERNAL./x"
  ]) {
    assert.equal(checkTarget(url, false).ok, false, url);
  }
});

test("the explicit setting allows them", () => {
  assert.equal(checkTarget("http://169.254.169.254/", true).ok, true);
});

test("normal and local targets are allowed", () => {
  for (const url of ["https://example.com/a", "http://localhost:3000", "http://127.0.0.1:8080/x", "http://10.1.2.3/"]) {
    assert.equal(checkTarget(url, false).ok, true, url);
  }
});

test("only http and https, and valid URLs", () => {
  assert.equal(checkTarget("file:///etc/passwd", false).ok, false);
  assert.equal(checkTarget("ftp://x.test/", false).ok, false);
  assert.equal(checkTarget("not a url", false).ok, false);
  assert.match(checkTarget("http://169.254.169.254/", false).reason ?? "", /allowMetadataAddresses/);
});

test("plain http detection skips local hosts", () => {
  assert.equal(isPlainHttp("http://x.test"), true);
  assert.equal(isPlainHttp("https://x.test"), false);
  assert.equal(isLocalHost("http://localhost:3000/a"), true);
  assert.equal(isLocalHost("http://127.0.0.1/"), true);
  assert.equal(isLocalHost("http://api.test/"), false);
});
