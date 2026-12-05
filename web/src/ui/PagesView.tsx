import type { Page } from "../engine";

/**
 * Draws pages laid out by the client engine. Each placed run sits at its
 * character column, so dual dialogue and right-aligned transitions appear
 * where they will print.
 */
export function PagesView({ pages, lineCount }: { pages: Page[]; lineCount: number }) {
  return (
    <div className="pages">
      {pages.map((page) => (
        <section key={page.number} className="page" aria-label={`Page ${page.number}`} style={{ height: `${lineCount + 8}em` }}>
          {page.number > 1 && <span className="page-number">{page.number}.</span>}
          {page.rows.map((row, i) => (
            <div key={i} className="page-row">
              {row.map((placed, j) => (
                <span
                  key={j}
                  className={placed.synthetic ? "placed synthetic" : "placed"}
                  data-type={placed.type}
                  style={{ left: `${placed.column}ch` }}
                >
                  {placed.text}
                </span>
              ))}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
