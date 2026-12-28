/** Pure DOCX heading split (no vscode). */

export interface DocxChapter {
  title: string;
  body: string;
}

export function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

function paragraphStyle(pXml: string): string {
  const m = pXml.match(/<w:pStyle\b[^>]*\bw:val="([^"]+)"/i);
  return (m?.[1] || "").replace(/\s+/g, "");
}

function isChapterHeading(style: string): boolean {
  const s = style.toLowerCase();
  return s === "heading1" || s === "title" || s === "heading1char";
}

function isSubheading(style: string): number {
  const m = style.toLowerCase().match(/^heading([2-6])$/);
  return m ? Number(m[1]) : 0;
}

function paragraphText(pXml: string): string {
  const parts: string[] = [];
  for (const m of pXml.matchAll(/<w:t\b[^>]*>([^<]*)<\/w:t>/g)) {
    parts.push(decodeXmlEntities(m[1]));
  }
  return parts.join("").replace(/\s+/g, " ").trim();
}

function paragraphsFromXml(xml: string): { style: string; text: string }[] {
  const out: { style: string; text: string }[] = [];
  for (const m of xml.matchAll(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g)) {
    const text = paragraphText(m[0]);
    if (!text) continue;
    out.push({ style: paragraphStyle(m[0]), text });
  }
  return out;
}

/** Split Word document.xml on Heading1 / Title into chapter bodies. */
export function splitDocxByHeadings(xml: string): DocxChapter[] {
  const paras = paragraphsFromXml(xml);
  if (!paras.length) {
    const fallback = xml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return fallback ? [{ title: "Imported", body: fallback }] : [];
  }

  const chapters: DocxChapter[] = [];
  let current: DocxChapter | undefined;
  const preamble: string[] = [];

  for (const p of paras) {
    if (isChapterHeading(p.style)) {
      if (current) chapters.push(current);
      else if (preamble.length) {
        chapters.push({ title: "Imported", body: preamble.join("\n\n") });
        preamble.length = 0;
      }
      current = { title: p.text, body: "" };
      continue;
    }
    const level = isSubheading(p.style);
    const line = level ? `${"#".repeat(level)} ${p.text}` : p.text;
    if (current) {
      current.body = current.body ? `${current.body}\n\n${line}` : line;
    } else {
      preamble.push(line);
    }
  }
  if (current) chapters.push(current);
  else if (preamble.length) chapters.push({ title: "Imported", body: preamble.join("\n\n") });

  return chapters.map((ch) => ({
    title: ch.title || "Imported",
    body: ch.body.trim(),
  }));
}

export function chapterFileName(index: number): string {
  return `ch${String(index).padStart(2, "0")}.md`;
}

export function chapterDraftMarkdown(order: number, title: string, body: string): string {
  const heading = title.replace(/^#+\s*/, "").trim() || `Chapter ${order}`;
  const prose = body.trim();
  return `---\norder: ${order}\nstatus: draft\n---\n\n# ${heading}\n\n${prose}${prose ? "\n" : ""}`;
}
