// Toolbox view declarations for the Color and Data Lab tools: the kind of result each produces and the
// options it offers. The workbench registry merges these into TOOL_VIEWS.

import type { ViewSpec } from "../workbench/registry";
import { FORMATS, FORMAT_LABEL } from "./data";
import { TARGETS } from "./types";

const formatChoices = FORMATS.map((f) => ({ value: f, label: FORMAT_LABEL[f] }));

export const LAB_VIEWS: Readonly<Record<string, ViewSpec>> = {
  color: { result: "color" },
  palette: {
    result: "palette",
    options: [
      {
        id: "purpose",
        label: "Purpose",
        type: "choice",
        choices: [
          { value: "categorical", label: "Categorical" },
          { value: "sequential", label: "Sequential" },
          { value: "diverging", label: "Diverging" }
        ],
        default: "categorical"
      },
      {
        id: "mode",
        label: "Mode",
        type: "choice",
        choices: [
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" }
        ],
        default: "light"
      }
    ]
  },
  tokens: { result: "tokens" },
  table: { result: "table" },
  "data-convert": {
    result: "text",
    options: [
      {
        id: "from",
        label: "From",
        type: "choice",
        choices: [{ value: "auto", label: "Auto" }, ...formatChoices],
        default: "auto"
      },
      { id: "to", label: "To", type: "choice", choices: formatChoices, default: "yaml" },
      {
        id: "indent",
        label: "Indent",
        type: "choice",
        choices: [
          { value: "2", label: "2" },
          { value: "4", label: "4" },
          { value: "tab", label: "Tab" }
        ],
        default: "2"
      },
      { id: "infer", label: "CSV: read numbers and booleans", type: "toggle", default: true }
    ]
  },
  "json-to-types": {
    result: "text",
    options: [{ id: "target", label: "Language", type: "choice", choices: TARGETS, default: "typescript" }]
  }
};
