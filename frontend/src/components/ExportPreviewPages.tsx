import { useMemo, type CSSProperties } from "react";

export interface PreviewParagraph {
  text: string;
  font: string;
  size: number;
  leading: number;
  after: number;
  before?: number;
  indent?: number;
  firstLineIndent?: number;
  align?: "center" | "justify";
  bold?: boolean;
  italic?: boolean;
}

interface PreviewLine {
  paragraph: PreviewParagraph;
  text: string;
  top: number;
  indent: number;
  justify: boolean;
}

const pageWidth = 612;
const pageHeight = 792;

function paginate(
  context: CanvasRenderingContext2D,
  paragraphs: PreviewParagraph[],
  margin: number,
  bottomMargin: number,
) {
  const pages: PreviewLine[][] = [[]];
  const bodyWidth = pageWidth - 2 * margin;
  const bottom = pageHeight - bottomMargin;
  let top = margin;
  let page = pages[0];

  for (const paragraph of paragraphs) {
    context.font = `${paragraph.italic ? "italic " : ""}${paragraph.bold ? "bold " : ""}${paragraph.size}px ${paragraph.font}`;
    top += paragraph.before ?? 0;
    let first = true;

    function append(text: string, last: boolean) {
      if (top + paragraph.leading > bottom && page.length) {
        page = [];
        pages.push(page);
        top = margin;
      }
      page.push({
        paragraph, text, top,
        indent: (paragraph.indent ?? 0) + (first ? paragraph.firstLineIndent ?? 0 : 0),
        justify: !last && paragraph.align === "justify",
      });
      top += paragraph.leading;
      first = false;
    }

    const lineWidth = () => bodyWidth - (paragraph.indent ?? 0) - (first ? paragraph.firstLineIndent ?? 0 : 0);
    for (const source of paragraph.text.split("\n")) {
      let line = "";
      for (const token of source.match(/\s+|\S+/g) ?? []) {
        if (/^\s+$/.test(token)) {
          if (line) line += token;
          continue;
        }
        if (line && context.measureText(line + token).width > lineWidth()) {
          append(line.trimEnd(), false);
          line = "";
        }
        if (context.measureText(token).width <= lineWidth()) {
          line += token;
          continue;
        }
        for (const character of token) {
          if (line && context.measureText(line + character).width > lineWidth()) {
            append(line, false);
            line = "";
          }
          line += character;
        }
      }
      append(line.trimEnd(), true);
    }
    top += paragraph.after;
  }

  return pages;
}

const scale = (points: number) => `${points / pageWidth * 100}cqw`;

export default function ExportPreviewPages({ paragraphs, margin, bottomMargin, showNumbers, pageLabel }: {
  paragraphs: PreviewParagraph[];
  margin: number;
  bottomMargin: number;
  showNumbers: boolean;
  pageLabel: string;
}) {
  const pages = useMemo(() => {
    const context = document.createElement("canvas").getContext("2d");
    return context ? paginate(context, paragraphs, margin, bottomMargin) : [];
  }, [paragraphs, margin, bottomMargin]);

  return (
    <div className="mx-auto grid max-w-xl gap-4">
      {pages.map((lines, pageIndex) => (
        <article key={pageIndex} aria-label={`${pageLabel} ${pageIndex + 1}`}
          className="relative aspect-[17/22] w-full overflow-hidden rounded-sm border border-slate-200 bg-white text-[#17233d] shadow-sm [container-type:inline-size]">
          {lines.map(({ paragraph, text, indent, top, justify }, index) => {
            const style: CSSProperties = {
              top: scale(top), left: scale(margin + indent), right: scale(margin),
              fontFamily: paragraph.font, fontSize: scale(paragraph.size),
              lineHeight: scale(paragraph.leading), fontWeight: paragraph.bold ? 700 : undefined,
              fontStyle: paragraph.italic ? "italic" : undefined,
              textAlign: justify ? "justify" : paragraph.align,
              textAlignLast: justify ? "justify" : undefined,
            };
            return <p key={index} className="absolute whitespace-pre-wrap" style={style}>{text}</p>;
          })}
          {showNumbers && <p className="absolute inset-x-0 bottom-[3.4%] text-center text-slate-500" style={{ fontSize: scale(9) }}>{pageLabel} {pageIndex + 1}</p>}
        </article>
      ))}
    </div>
  );
}
