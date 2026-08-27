/**
 * MINIMAL DOCX (OOXML) WRITER
 * ===========================
 * Builds a valid Word document in the browser with no third-party dependency.
 *
 * Why hand-rolled: the project already ships jsPDF for PDF output and SheetJS
 * for spreadsheets, but nothing that can write a .docx. Rather than add a large
 * dependency for four report layouts, this module writes the handful of OOXML
 * parts Word needs and packages them in a ZIP using STORED (uncompressed)
 * entries — which Word accepts and which needs no deflate implementation.
 *
 * Public surface:
 *   createDocx({ sections })  -> Blob
 *   downloadDocx(blob, name)
 *   Content helpers: heading(), paragraph(), table(), spacer(), pageBreak()
 *
 * Everything is escaped before it reaches the XML, so report data can contain
 * ampersands, angle brackets and quotes safely.
 */

// ── ZIP (stored / no compression) ─────────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Little-endian byte writer over a growable array. */
function bytesOf(...pairs) {
  const out = [];
  for (const [value, size] of pairs) {
    for (let i = 0; i < size; i++) out.push((value >>> (i * 8)) & 0xff);
  }
  return out;
}

/** MS-DOS date/time pair for a Date. */
function dosDateTime(date) {
  const d = date || new Date();
  const time =
    (Math.floor(d.getSeconds() / 2) & 0x1f) |
    ((d.getMinutes() & 0x3f) << 5) |
    ((d.getHours() & 0x1f) << 11);
  const day =
    (d.getDate() & 0x1f) |
    (((d.getMonth() + 1) & 0x0f) << 5) |
    ((Math.max(0, d.getFullYear() - 1980) & 0x7f) << 9);
  return { time, day };
}

/**
 * Package `{ path: string }` entries into a ZIP blob using stored entries.
 * @param {Array<{name:string, content:string}>} files
 * @param {string} mime
 */
function zipStored(files, mime) {
  const enc = new TextEncoder();
  const { time, day } = dosDateTime(new Date());
  const local = [];
  const central = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    const data = enc.encode(f.content);
    const crc = crc32(data);

    const localHeader = [
      ...bytesOf([0x04034b50, 4]),
      ...bytesOf([20, 2]), // version needed
      ...bytesOf([0x0800, 2]), // flags: UTF-8 filenames
      ...bytesOf([0, 2]), // method 0 = stored
      ...bytesOf([time, 2], [day, 2]),
      ...bytesOf([crc, 4], [data.length, 4], [data.length, 4]),
      ...bytesOf([nameBytes.length, 2], [0, 2]),
    ];
    local.push(new Uint8Array(localHeader), nameBytes, data);

    central.push(
      new Uint8Array([
        ...bytesOf([0x02014b50, 4]),
        ...bytesOf([20, 2], [20, 2]),
        ...bytesOf([0x0800, 2]),
        ...bytesOf([0, 2]),
        ...bytesOf([time, 2], [day, 2]),
        ...bytesOf([crc, 4], [data.length, 4], [data.length, 4]),
        ...bytesOf([nameBytes.length, 2], [0, 2], [0, 2]),
        ...bytesOf([0, 2], [0, 2]),
        ...bytesOf([0, 4]),
        ...bytesOf([offset, 4]),
      ]),
      nameBytes
    );

    offset += localHeader.length + nameBytes.length + data.length;
  }

  const centralSize = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array([
    ...bytesOf([0x06054b50, 4]),
    ...bytesOf([0, 2], [0, 2]),
    ...bytesOf([files.length, 2], [files.length, 2]),
    ...bytesOf([centralSize, 4], [offset, 4]),
    ...bytesOf([0, 2]),
  ]);

  return new Blob([...local, ...central, end], { type: mime });
}

// ── XML helpers ──────────────────────────────────────────────────────────────

/** Escape a value for XML text / attribute content. */
export const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const twips = (pt) => Math.round(Number(pt) * 20);

/** Run properties from a simple style object. */
function runProps({ bold, italic, size, color, font } = {}) {
  const parts = [];
  if (font) parts.push(`<w:rFonts w:ascii="${esc(font)}" w:hAnsi="${esc(font)}"/>`);
  if (bold) parts.push("<w:b/>");
  if (italic) parts.push("<w:i/>");
  if (color) parts.push(`<w:color w:val="${esc(color)}"/>`);
  if (size) parts.push(`<w:sz w:val="${Math.round(size * 2)}"/>`);
  return parts.length ? `<w:rPr>${parts.join("")}</w:rPr>` : "";
}

/**
 * A paragraph.
 * @param {string|Array<{text:string}&object>} text plain text or styled runs
 * @param {{align?:'left'|'center'|'right', spaceAfter?:number, spaceBefore?:number,
 *          bold?:boolean, italic?:boolean, size?:number, color?:string,
 *          border?:boolean}} [opts]
 */
export function paragraph(text, opts = {}) {
  const runs = Array.isArray(text) ? text : [{ text, ...opts }];
  const pPr = [];
  if (opts.align) {
    const map = { left: "start", center: "center", right: "end", justify: "both" };
    pPr.push(`<w:jc w:val="${map[opts.align] || "start"}"/>`);
  }
  if (opts.spaceAfter != null || opts.spaceBefore != null) {
    pPr.push(
      `<w:spacing${opts.spaceBefore != null ? ` w:before="${twips(opts.spaceBefore)}"` : ""}${
        opts.spaceAfter != null ? ` w:after="${twips(opts.spaceAfter)}"` : ""
      }/>`
    );
  }
  if (opts.border) {
    pPr.push('<w:pBdr><w:bottom w:val="single" w:sz="6" w:color="BFBFBF"/></w:pBdr>');
  }
  const body = runs
    .map((r) => {
      const t = String(r.text ?? "");
      return `<w:r>${runProps(r)}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
    })
    .join("");
  return `<w:p>${pPr.length ? `<w:pPr>${pPr.join("")}</w:pPr>` : ""}${body}</w:p>`;
}

/** A section heading. */
export function heading(text, { level = 1, align = "left", color = "1F3864" } = {}) {
  const size = level === 1 ? 15 : level === 2 ? 12.5 : 11;
  return paragraph(text, { bold: true, size, align, color, spaceBefore: 6, spaceAfter: 4 });
}

/** Vertical space. */
export const spacer = (pt = 6) => paragraph("", { size: 1, spaceAfter: pt });

/** Hard page break. */
export const pageBreak = () => '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';

function cellXml(value, { width, bold, align, fill, size = 8.5, colSpan } = {}) {
  const props = [
    width ? `<w:tcW w:w="${Math.round(width)}" w:type="dxa"/>` : "",
    colSpan && colSpan > 1 ? `<w:gridSpan w:val="${colSpan}"/>` : "",
    fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${esc(fill)}"/>` : "",
    '<w:vAlign w:val="center"/>',
  ].join("");
  return `<w:tc><w:tcPr>${props}</w:tcPr>${paragraph(value, {
    bold,
    align,
    size,
    spaceAfter: 0,
  })}</w:tc>`;
}

/**
 * A bordered table.
 * @param {object} spec
 * @param {Array<{title:string, width?:number, align?:string}>} spec.columns
 * @param {Array<Array<string|{value:string}&object>>} spec.rows
 * @param {Array<string|object>} [spec.footer] a bold totals row
 * @param {number} [spec.totalWidth] table width in twips (default portrait body)
 */
export function table({ columns, rows, footer, totalWidth = 9360, headerFill = "D9E2F3" }) {
  const weights = columns.map((c) => Number(c.width) || 1);
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => (w / totalWeight) * totalWidth);

  const grid = `<w:tblGrid>${widths
    .map((w) => `<w:gridCol w:w="${Math.round(w)}"/>`)
    .join("")}</w:tblGrid>`;

  const borders = ["top", "left", "bottom", "right", "insideH", "insideV"]
    .map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/>`)
    .join("");

  const headRow = `<w:tr><w:trPr><w:tblHeader/></w:trPr>${columns
    .map((c, i) =>
      cellXml(c.title, { width: widths[i], bold: true, align: c.align || "left", fill: headerFill })
    )
    .join("")}</w:tr>`;

  const bodyRows = rows
    .map((r) => {
      let col = 0;
      const cells = r.map((cell) => {
        const conf = typeof cell === "object" && cell !== null ? cell : { value: cell };
        const span = conf.colSpan || 1;
        let w = 0;
        for (let i = 0; i < span; i++) w += widths[Math.min(col + i, widths.length - 1)] || 0;
        col += span;
        return cellXml(conf.value, {
          width: w,
          bold: conf.bold,
          align: conf.align || columns[Math.min(col - span, columns.length - 1)]?.align || "left",
          fill: conf.fill,
          colSpan: span,
        });
      });
      return `<w:tr>${cells.join("")}</w:tr>`;
    })
    .join("");

  const footRow = footer
    ? `<w:tr>${footer
        .map((cell, i) => {
          const conf = typeof cell === "object" && cell !== null ? cell : { value: cell };
          return cellXml(conf.value, {
            width: widths[i],
            bold: true,
            align: conf.align || columns[i]?.align || "left",
            fill: conf.fill || "F2F2F2",
            colSpan: conf.colSpan,
          });
        })
        .join("")}</w:tr>`
    : "";

  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${Math.round(totalWidth)}" w:type="dxa"/>` +
    `<w:tblBorders>${borders}</w:tblBorders>` +
    `<w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="80" w:type="dxa"/>` +
    `<w:bottom w:w="40" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar>` +
    `</w:tblPr>${grid}${headRow}${bodyRows}${footRow}</w:tbl>`
  );
}

/** Page geometry, in twips. A4 with 0.5in margins. */
const PAGE = {
  portrait: { w: 11906, h: 16838, body: 10346 },
  landscape: { w: 16838, h: 11906, body: 15278 },
};

/** Body width available for tables in a given orientation. */
export const bodyWidth = (orientation = "portrait") =>
  (PAGE[orientation] || PAGE.portrait).body;

function sectionProps(orientation) {
  const p = PAGE[orientation] || PAGE.portrait;
  return (
    `<w:sectPr><w:pgSz w:w="${p.w}" w:h="${p.h}"${
      orientation === "landscape" ? ' w:orient="landscape"' : ""
    }/>` +
    '<w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720" w:header="0" w:footer="0" w:gutter="0"/>' +
    "</w:sectPr>"
  );
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const DOC_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:docDefaults><w:rPrDefault><w:rPr>
<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="20"/>
</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr>
<w:spacing w:after="80" w:line="240" w:lineRule="auto"/>
</w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
</w:styles>`;

/**
 * Assemble a .docx Blob.
 * @param {{sections: Array<{orientation?:'portrait'|'landscape', children:string[]}>}} spec
 */
export function createDocx({ sections }) {
  const list = Array.isArray(sections) && sections.length ? sections : [{ children: [] }];
  const body = list
    .map((s, i) => {
      const content = (s.children || []).join("");
      // Every section except the last carries its properties in a trailing
      // paragraph; the last one carries them on the body element.
      return i === list.length - 1
        ? content + sectionProps(s.orientation)
        : content + `<w:p><w:pPr>${sectionProps(s.orientation)}</w:pPr></w:p>`;
    })
    .join("");

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`;

  return zipStored(
    [
      { name: "[Content_Types].xml", content: CONTENT_TYPES },
      { name: "_rels/.rels", content: ROOT_RELS },
      { name: "word/_rels/document.xml.rels", content: DOC_RELS },
      { name: "word/styles.xml", content: STYLES },
      { name: "word/document.xml", content: document },
    ],
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  );
}

/** Trigger a browser download for a generated blob. */
export function downloadDocx(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".docx") ? filename : `${filename}.docx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke on the next tick so the click has taken effect.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
