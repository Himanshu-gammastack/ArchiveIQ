import { readFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export interface PDFExtractionResult {
  pageCount: number;
  extractedText: string;
  pages: {
    pageNumber: number;
    text: string;
  }[];
}

export async function extractPDF(
  filePath: string,
): Promise<PDFExtractionResult> {
  const fileBuffer = await readFile(filePath);

  // 1. Save the loadingTask reference instead of chaining .promise directly
  const loadingTask = getDocument({
    data: new Uint8Array(fileBuffer),
    useSystemFonts: true,
  });

  try {
    const pdf = await loadingTask.promise;
    const pages: PDFExtractionResult["pages"] = [];

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();

      const pageText = content.items
        .filter((item) => "str" in item)
        .map((item) => item.str)
        .join(" ")
        .trim();

      pages.push({
        pageNumber,
        text: pageText,
      });

      console.log(`Extracted PDF page ${pageNumber}/${pdf.numPages}`);

      page.cleanup();
    }

    const extractedText = pages
      .map((page) => `--- Page ${page.pageNumber} ---\n${page.text}`)
      .join("\n\n");

    return {
      pageCount: pages.length,
      extractedText,
      pages,
    };
  } finally {
    await loadingTask.destroy();
  }
}
