// Transforms of the Color and Data Lab, appended to the Toolbox list. The tools that take options
// (palette purpose, converter formats, type target) get them through runToolbox; run() here uses the
// defaults so every tool also works without a view.

import type { Transform, TransformResult } from "../workbench/transforms";
import { convertData, Format } from "./data";
import { runLabTool } from "./views";

const fixed =
  (from: Format, to: Format) =>
  (input: string): TransformResult => {
    const r = convertData(input, from, to);
    return r.ok ? { ok: true, text: r.text } : r;
  };

const lab =
  (id: string) =>
  (input: string, extra = ""): TransformResult =>
    runLabTool(id, input, extra) ?? { ok: false, message: "Unknown tool." };

export const LAB_TRANSFORMS: readonly Transform[] = [
  {
    id: "color",
    label: "Color tool",
    group: "Color",
    hint: "A colour: #1f6feb, rgb(31 111 235), hsl(), oklch() or a name",
    extra: "Background to test against (optional)",
    run: lab("color")
  },
  {
    id: "palette",
    label: "Palette lab",
    group: "Color",
    hint: "Colours, one per line or comma separated",
    extra: "Surface colour (optional)",
    run: lab("palette")
  },
  {
    id: "tokens",
    label: "Token contrast pairs",
    group: "Color",
    hint: "Design tokens, one per line: --text: #111111",
    run: lab("tokens")
  },
  {
    id: "table",
    label: "Table viewer",
    group: "Data",
    hint: "A JSON array of objects, NDJSON or CSV",
    run: lab("table")
  },
  {
    id: "data-convert",
    label: "Data converter",
    group: "Convert",
    hint: "JSON, YAML, TOML, XML, CSV or NDJSON",
    run: lab("data-convert")
  },
  { id: "json-to-types", label: "JSON to types", group: "Convert", hint: "A JSON sample", run: lab("json-to-types") },
  { id: "json-to-yaml", label: "JSON to YAML", group: "Convert", run: fixed("json", "yaml") },
  { id: "yaml-to-json", label: "YAML to JSON", group: "Convert", run: fixed("yaml", "json") },
  { id: "json-to-toml", label: "JSON to TOML", group: "Convert", run: fixed("json", "toml") },
  { id: "toml-to-json", label: "TOML to JSON", group: "Convert", run: fixed("toml", "json") },
  { id: "json-to-xml", label: "JSON to XML", group: "Convert", run: fixed("json", "xml") },
  { id: "xml-to-json", label: "XML to JSON", group: "Convert", run: fixed("xml", "json") },
  { id: "json-to-ndjson", label: "JSON to NDJSON", group: "Convert", run: fixed("json", "ndjson") },
  { id: "ndjson-to-json", label: "NDJSON to JSON", group: "Convert", run: fixed("ndjson", "json") }
];
