import { test } from "node:test";
import * as assert from "node:assert/strict";
import { generateCode } from "../http/codegen";
import { PreparedRequest } from "../http/types";

const opts = { timeoutMs: 30000, followRedirects: true, insecureTls: false };
const jsonReq: PreparedRequest = {
  method: "POST",
  url: "https://api.example.com/users?a=1",
  headers: [
    ["Content-Type", "application/json"],
    ["Authorization", "Bearer abc"]
  ],
  body: { type: "text", text: '{"name":"Ann","tags":["a","b"],"ok":true,"n":null}' },
  options: opts
};
const lines = (...l: string[]): string => l.join("\n");

test("cURL golden output", () => {
  assert.equal(
    generateCode("curl", jsonReq),
    lines(
      "curl -X POST 'https://api.example.com/users?a=1' \\",
      "  -L \\",
      "  -H 'Content-Type: application/json' \\",
      "  -H 'Authorization: Bearer abc' \\",
      `  --data-raw '{"name":"Ann","tags":["a","b"],"ok":true,"n":null}'`
    )
  );
});

test("fetch golden output", () => {
  assert.equal(
    generateCode("fetch", jsonReq),
    lines(
      'const response = await fetch("https://api.example.com/users?a=1", {',
      '  method: "POST",',
      "  headers: {",
      '    "Content-Type": "application/json",',
      '    "Authorization": "Bearer abc"',
      "  },",
      "  body: JSON.stringify({",
      '    "name": "Ann",',
      '    "tags": [',
      '      "a",',
      '      "b"',
      "    ],",
      '    "ok": true,',
      '    "n": null',
      "  })",
      "});",
      "console.log(response.status);",
      "console.log(await response.text());"
    )
  );
});

test("axios golden output", () => {
  assert.equal(
    generateCode("axios", jsonReq),
    lines(
      'import axios from "axios";',
      "",
      "const response = await axios.request({",
      '  method: "post",',
      '  url: "https://api.example.com/users?a=1",',
      "  headers: {",
      '    "Content-Type": "application/json",',
      '    "Authorization": "Bearer abc"',
      "  },",
      "  data: {",
      '    "name": "Ann",',
      '    "tags": [',
      '      "a",',
      '      "b"',
      "    ],",
      '    "ok": true,',
      '    "n": null',
      "  }",
      "});",
      "console.log(response.status, response.data);"
    )
  );
});

test("Python requests golden output uses Python literals", () => {
  assert.equal(
    generateCode("python", jsonReq),
    lines(
      "import requests",
      "",
      "response = requests.post(",
      '    "https://api.example.com/users?a=1",',
      "    headers={",
      '        "Content-Type": "application/json",',
      '        "Authorization": "Bearer abc"',
      "    },",
      "    json={",
      '        "name": "Ann",',
      '        "tags": [',
      '            "a",',
      '            "b"',
      "        ],",
      '        "ok": True,',
      '        "n": None',
      "    },",
      ")",
      "print(response.status_code)",
      "print(response.text)"
    )
  );
});

test("PowerShell golden output moves Content-Type to -ContentType", () => {
  assert.equal(
    generateCode("powershell", jsonReq),
    lines(
      "$headers = @{",
      "    'Authorization' = 'Bearer abc'",
      "}",
      `$body = '{"name":"Ann","tags":["a","b"],"ok":true,"n":null}'`,
      "$response = Invoke-RestMethod -Uri 'https://api.example.com/users?a=1' -Method Post -Headers $headers -ContentType 'application/json' -Body $body",
      "$response"
    )
  );
});

test("C# HttpClient golden output", () => {
  assert.equal(
    generateCode("csharp", jsonReq),
    lines(
      "using var client = new HttpClient();",
      'using var request = new HttpRequestMessage(HttpMethod.Post, "https://api.example.com/users?a=1");',
      'request.Headers.TryAddWithoutValidation("Authorization", "Bearer abc");',
      'request.Content = new StringContent("{\\"name\\":\\"Ann\\",\\"tags\\":[\\"a\\",\\"b\\"],\\"ok\\":true,\\"n\\":null}", System.Text.Encoding.UTF8, "application/json");',
      "using var response = await client.SendAsync(request);",
      "Console.WriteLine((int)response.StatusCode);",
      "Console.WriteLine(await response.Content.ReadAsStringAsync());"
    )
  );
});

test("GET without a body is minimal in every language", () => {
  const get: PreparedRequest = {
    method: "GET",
    url: "https://x.test/",
    headers: [],
    body: { type: "none" },
    options: opts
  };
  assert.equal(generateCode("curl", get), "curl 'https://x.test/' \\\n  -L");
  assert.equal(
    generateCode("fetch", get),
    lines(
      'const response = await fetch("https://x.test/");',
      "console.log(response.status);",
      "console.log(await response.text());"
    )
  );
  assert.equal(
    generateCode("powershell", get),
    lines("$response = Invoke-RestMethod -Uri 'https://x.test/' -Method Get", "$response")
  );
});

test("quotes in values are escaped for each language", () => {
  const r: PreparedRequest = {
    method: "POST",
    url: "https://x.test/",
    headers: [["X-Note", 'it\'s "odd"']],
    body: { type: "text", text: "it's" },
    options: opts
  };
  assert.match(generateCode("curl", r), /-H 'X-Note: it'\\''s "odd"'/);
  assert.match(generateCode("powershell", r), /'X-Note' = 'it''s "odd"'/);
  assert.match(generateCode("fetch", r), /"X-Note": "it's \\"odd\\""/);
});

test("insecure TLS and no-redirect settings are carried into the code", () => {
  const r: PreparedRequest = {
    method: "GET",
    url: "https://x.test/",
    headers: [],
    body: { type: "none" },
    options: { timeoutMs: 1000, followRedirects: false, insecureTls: true }
  };
  assert.match(generateCode("curl", r), /-k/);
  assert.doesNotMatch(generateCode("curl", r), /-L/);
  assert.match(generateCode("python", r), /verify=False/);
  assert.match(generateCode("python", r), /allow_redirects=False/);
  assert.match(generateCode("powershell", r), /-SkipCertificateCheck/);
  assert.match(generateCode("powershell", r), /-MaximumRedirection 0/);
  assert.match(generateCode("csharp", r), /DangerousAcceptAnyServerCertificateValidator/);
  assert.match(generateCode("axios", r), /rejectUnauthorized: false/);
  assert.match(generateCode("fetch", r), /redirect: "manual"/);
});

test("form, multipart and file bodies", () => {
  const base = { method: "POST", url: "https://x.test/", headers: [] as [string, string][], options: opts };
  const form: PreparedRequest = {
    ...base,
    body: {
      type: "form",
      fields: [
        ["a", "1 2"],
        ["b", "x"]
      ]
    }
  };
  assert.match(generateCode("curl", form), /--data-urlencode 'a=1 2'/);
  assert.match(generateCode("python", form), /data=\{\n {8}"a": "1 2",\n {8}"b": "x"\n {4}\}/);
  const multi: PreparedRequest = {
    ...base,
    body: {
      type: "multipart",
      fields: [
        { name: "f", value: "/tmp/a.txt", isFile: true },
        { name: "t", value: "v", isFile: false }
      ]
    }
  };
  assert.match(generateCode("curl", multi), /-F 'f=@\/tmp\/a.txt'/);
  assert.match(generateCode("curl", multi), /-F 't=v'/);
  assert.match(generateCode("csharp", multi), /MultipartFormDataContent/);
  assert.match(generateCode("powershell", multi), /'f' = Get-Item -Path '\/tmp\/a.txt'/);
  const file: PreparedRequest = { ...base, body: { type: "file", path: "/tmp/b.bin" } };
  assert.match(generateCode("curl", file), /--data-binary '@\/tmp\/b.bin'/);
  assert.match(generateCode("powershell", file), /-InFile '\/tmp\/b.bin'/);
});
