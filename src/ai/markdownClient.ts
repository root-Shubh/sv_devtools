// Markdown for the chat page, run inside the webview. It builds elements and sets textContent only, so nothing
// an agent prints is ever treated as HTML. \x60 is the backtick.
export const MARKDOWN_SCRIPT = String.raw`
function renderMarkdown(target, source, onFile) {
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const INLINE = /(\x60+)([\s\S]*?[^\x60])\1(?!\x60)|\[([^\]\n]+)\]\(([^()\s]+(?:\([^()\s]*\))?)\)|\*\*(?=\S)([\s\S]*?\S)\*\*|~~(?=\S)([\s\S]*?\S)~~|\*(?=[^\s*])([^*\n]*[^\s*])\*|(?<![\w])_(?=[^\s_])([^_\n]*[^\s_])_(?![\w])|(https?:\/\/[^\s<>()\x60]*[^\s<>()\x60.,:;!?'"])/;

  function link(parent, label, url) {
    if (/^https?:\/\//i.test(url)) {
      const a = el("a");
      a.href = url;
      a.title = url;
      inline(a, label);
      parent.appendChild(a);
    } else if (!/^[a-z][a-z0-9+.-]+:/i.test(url)) {
      const b = el("button", "link");
      b.type = "button";
      b.title = "Open " + url;
      inline(b, label);
      b.onclick = () => onFile(url.replace(/(#.*|:\d+(:\d+)?)$/, ""));
      parent.appendChild(b);
    } else parent.appendChild(el("span", "", label + " (" + url + ")"));
  }

  function inline(parent, text) {
    let rest = text;
    while (rest) {
      const m = INLINE.exec(rest);
      if (!m) break;
      if (m.index) parent.appendChild(el("span", "", rest.slice(0, m.index)));
      rest = rest.slice(m.index + m[0].length);
      if (m[2] !== undefined) parent.appendChild(el("code", "", m[2]));
      else if (m[3] !== undefined) link(parent, m[3], m[4]);
      else if (m[9] !== undefined) link(parent, m[9], m[9]);
      else {
        const node = el(m[5] !== undefined ? "strong" : m[6] !== undefined ? "del" : "em");
        inline(node, m[5] || m[6] || m[7] || m[8]);
        parent.appendChild(node);
      }
    }
    if (rest) parent.appendChild(el("span", "", rest));
  }

  // Splits a table row on pipes, except escaped ones and those inside code.
  function cells(row) {
    const out = [""];
    let code = false;
    const body = row.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (c === "\\" && body[i + 1] === "|") { out[out.length - 1] += "|"; i++; continue; }
      if (c === "\x60") code = !code;
      if (c === "|" && !code) out.push("");
      else out[out.length - 1] += c;
    }
    return out.map((c) => c.trim());
  }

  const FENCE = /^\s*(\x60{3,}|~{3,})\s*([\w+#.-]*)/;
  const HEADING = /^(#{1,6})\s+(.*)$/;
  const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
  const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
  const QUOTE = /^\s*>\s?/;
  const isTable = (lines, i) =>
    lines[i].includes("|") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1] || "") && (lines[i + 1] || "").includes("-");
  const startsBlock = (lines, i) =>
    FENCE.test(lines[i]) || HEADING.test(lines[i]) || ITEM.test(lines[i]) || RULE.test(lines[i]) || QUOTE.test(lines[i]) || isTable(lines, i);

  function codeBlock(text, language) {
    const box = el("div", "codeblock");
    const head = el("div", "codehead");
    head.appendChild(el("span", "", language || "text"));
    const copy = el("button", "copy", "Copy");
    copy.type = "button";
    copy.onclick = () => navigator.clipboard.writeText(text).then(() => (copy.textContent = "Copied"));
    head.appendChild(copy);
    const pre = el("pre");
    pre.appendChild(el("code", "", text));
    box.appendChild(head);
    box.appendChild(pre);
    return box;
  }

  function blocks(parent, lines) {
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      let m;
      if (!line.trim()) i++;
      else if ((m = FENCE.exec(line))) {
        const body = [];
        for (i++; i < lines.length && !lines[i].trim().startsWith(m[1]); i++) body.push(lines[i]);
        i++;
        parent.appendChild(codeBlock(body.join("\n"), m[2]));
      } else if ((m = HEADING.exec(line))) {
        const h = el("h" + Math.min(6, m[1].length + 1));
        inline(h, m[2]);
        parent.appendChild(h);
        i++;
      } else if (RULE.test(line)) {
        parent.appendChild(el("hr"));
        i++;
      } else if (isTable(lines, i)) {
        const wrap = el("div", "tablewrap");
        const table = el("table");
        const row = (values, tag) => {
          const tr = el("tr");
          values.forEach((v) => { const td = el(tag); inline(td, v); tr.appendChild(td); });
          table.appendChild(tr);
        };
        const head = cells(line);
        row(head, "th");
        for (i += 2; i < lines.length && lines[i].includes("|"); i++) {
          const values = cells(lines[i]);
          row(head.map((_, n) => values[n] || ""), "td");
        }
        wrap.appendChild(table);
        parent.appendChild(wrap);
      } else if (QUOTE.test(line)) {
        const body = [];
        for (; i < lines.length && QUOTE.test(lines[i]); i++) body.push(lines[i].replace(QUOTE, ""));
        const quote = el("blockquote");
        blocks(quote, body);
        parent.appendChild(quote);
      } else if ((m = ITEM.exec(line))) {
        const indent = m[1].length;
        const ordered = /\d/.test(m[2]);
        const list = el(ordered ? "ol" : "ul");
        if (ordered) list.start = parseInt(m[2], 10);
        while (i < lines.length) {
          const item = ITEM.exec(lines[i]);
          if (!item || item[1].length !== indent || /\d/.test(item[2]) !== ordered) break;
          const li = el("li");
          inline(li, item[3]);
          const inner = [];
          for (i++; i < lines.length; i++) {
            const next = lines[i];
            const depth = next.length - next.trimStart().length;
            if (next.trim() && depth <= indent) break;
            if (!next.trim() && !/^\s+\S/.test(lines[i + 1] || "")) break;
            inner.push(next.slice(Math.min(depth, indent + 2)));
          }
          if (inner.length) blocks(li, inner);
          list.appendChild(li);
          if (!(lines[i] || "").trim() && ITEM.test(lines[i + 1] || "")) i++;
        }
        parent.appendChild(list);
      } else {
        const body = [line];
        for (i++; i < lines.length && lines[i].trim() && !startsBlock(lines, i); i++) body.push(lines[i]);
        const p = el("p");
        inline(p, body.join("\n"));
        parent.appendChild(p);
      }
    }
  }

  target.textContent = "";
  blocks(target, source.replace(/\r\n?/g, "\n").split("\n"));
}
`;
