
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export interface PDFExtractionResult {
  pageCount: number;
  extractedText: string;
  pages: {
    pageNumber: number;
    text: string;
  }[];
  renderedPages: {
    pageNumber: number;
    imagePath: string;
    mimeType: "image/jpeg";
    width: number;
    height: number;
  }[];
}

export async function extractPDF(
  filePath: string,
  outputDirectory: string,
): Promise<PDFExtractionResult> {
  const fileBuffer = await readFile(filePath);

  const loadingTask = getDocument({
    data: new Uint8Array(fileBuffer),
    useSystemFonts: true,
  });

  const pdf = await loadingTask.promise;

  const pages: PDFExtractionResult["pages"] = [];
  const renderedPages: PDFExtractionResult["renderedPages"] = [];

  const filename = path.parse(filePath).name;

  try {
    for (
      let pageNumber = 1;
      pageNumber <= pdf.numPages;
      pageNumber++
    ) {
      const page = await pdf.getPage(pageNumber);

      // Extract existing PDF text. No OCR.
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

      // Render PDF page to an image.
      const baseViewport = page.getViewport({ scale: 1 });

      const scale = Math.min(2.5, 1600 / baseViewport.width);
      const viewport = page.getViewport({ scale });

      const width = Math.ceil(viewport.width);
      const height = Math.ceil(viewport.height);

      const canvas = createCanvas(width, height);
      const context = canvas.getContext("2d");

      await page.render({
        canvas: canvas as unknown as HTMLCanvasElement,
        canvasContext: context as unknown as CanvasRenderingContext2D,
        viewport,
      }).promise;

      const imagePath = path.join(
        outputDirectory,
        `${filename}-page-${pageNumber}.jpg`,
      );

      const imageBuffer = canvas.toBuffer("image/jpeg", 85);

      await writeFile(imagePath, imageBuffer);

      renderedPages.push({
        pageNumber,
        imagePath,
        mimeType: "image/jpeg",
        width,
        height,
      });

      console.log(
        `Processed PDF page ${pageNumber}/${pdf.numPages}: text extracted and image rendered`,
      );

      page.cleanup();
    }
  } finally {
    await loadingTask.destroy();
  }

  const extractedText = pages
    .map(
      (page) =>
        `--- Page ${page.pageNumber} ---\n${page.text}`,
    )
    .join("\n\n");

  return {
    pageCount: pages.length,
    extractedText,
    pages,
    renderedPages,
  };
}
