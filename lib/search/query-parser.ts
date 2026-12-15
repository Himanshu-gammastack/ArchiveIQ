
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";

const MODEL_CHAIN = [
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3.6-flash",
];

const retryOptions = {
  attempts: 2,
  initialDelay: 2,
  maxDelay: 30,
};

const FilterSchema = z.object({
  field: z.enum([
    "area",
    "plot.length",
    "plot.width",
    "bedrooms",
    "toilets",
    "floors",
    "vastu_compliant",
    "parking",
  ]),
  operator: z.enum([
    "eq",
    "lt",
    "lte",
    "gt",
    "gte",
    "between",
  ]),
  value: z.union([z.number(), z.boolean()]),
  value_to: z.number().optional(),
});

const QuerySchema = z.object({
  filters: z.array(FilterSchema),
  semantic_query: z.string(),
});

export type SearchFilter = z.infer<typeof FilterSchema>;

export type ParsedSearchQuery = z.infer<typeof QuerySchema>;

function validateFilters(filters: SearchFilter[]) {
  for (const filter of filters) {
    const isBooleanField =
      filter.field === "vastu_compliant" ||
      filter.field === "parking";

    if (isBooleanField) {
      if (
        typeof filter.value !== "boolean" ||
        filter.operator !== "eq"
      ) {
        throw new Error(
          `Invalid boolean filter: ${filter.field}`,
        );
      }

      continue;
    }

    if (typeof filter.value !== "number") {
      throw new Error(
        `Expected numeric value for ${filter.field}`,
      );
    }

    if (
      filter.operator === "between" &&
      (
        typeof filter.value_to !== "number" ||
        filter.value_to <= filter.value
      )
    ) {
      throw new Error(
        `Invalid range for ${filter.field}`,
      );
    }

    if (
      filter.operator !== "between" &&
      filter.value_to !== undefined
    ) {
      throw new Error(
        `Unexpected value_to for ${filter.field}`,
      );
    }
  }
}

function buildPrompt(query: string): string {
  return `
You are an architectural project search query parser.

Convert the user's natural-language query into structured filters
and a semantic search query.

AVAILABLE STRUCTURED FIELDS:

- area: numeric area in square feet. This can refer to either
  plot area or built-up area.
- plot.length: plot length in feet.
- plot.width: plot width in feet.
- bedrooms: integer.
- toilets: integer.
- floors: integer.
- vastu_compliant: boolean.
- parking: boolean.

SUPPORTED OPERATORS:

- eq: exactly equal to.
- lt: less than.
- lte: less than or equal to.
- gt: greater than.
- gte: greater than or equal to.
- between: inclusive range, using value and value_to.

RULES:

1. Extract explicit numerical and boolean requirements as filters.
2. Never convert an exact numerical condition into semantic text.
3. "Exactly 2 bedrooms" means bedrooms eq 2.
4. "At least 3 floors" means floors gte 3.
5. "Below 1000 sq ft" means area lt 1000.
6. "Between 1000 and 1500 sq ft" means area between 1000 and 1500.
7. "With parking" means parking eq true.
8. "Without parking" means parking eq false.
9. "Vastu compliant" means vastu_compliant eq true.
10. Do not invent requirements that the user did not specify.
11. Put architectural style, appearance, layout, materials and
    other descriptive preferences in semantic_query.
12. Remove structured numerical requirements from semantic_query.
13. If the query contains no descriptive requirement, use an empty
    semantic_query.
14. If the user specifies plot area or built-up area, map either
    to the available area field.
15. Do not create filters for unsupported fields.
16. Do not relax, approximate or weaken any explicit condition.
17. Adjust the typos and spelling mistakes
18. do not create filters of text which is not related to floor plans or houses

Return exactly this JSON structure:

{
  "filters": [
    {
      "field": "bedrooms",
      "operator": "eq",
      "value": 2
    }
  ],
  "semantic_query": "Modern house with minimalist facade"
}

USER QUERY:
${query}

Return ONLY valid JSON. No markdown or commentary.
`;
}

export async function parseSearchQuery(
  query: string,
): Promise<ParsedSearchQuery> {
  const cleanedQuery = query.trim();

  if (!cleanedQuery) {
    throw new Error("Search query cannot be empty.");
  }

  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is missing.");
  }

  const ai = new GoogleGenAI({ apiKey });

  let lastError: unknown;

  for (const model of MODEL_CHAIN) {
    console.log(`Trying search parser model: ${model}`);

    try {
      const response = await ai.models.generateContent({
        model,
        contents: buildPrompt(cleanedQuery),
        config: {
          temperature: 0,
          responseMimeType: "application/json",
          httpOptions: {
            timeout: 60_000,
            retryOptions,
          },
        },
      });

      if (!response.text) {
        throw new Error("Gemini returned an empty response.");
      }

      const parsed = JSON.parse(response.text);

      const result = QuerySchema.parse(parsed);

      validateFilters(result.filters);

      console.log("Search query parsed successfully.");

      return result;
    } catch (error) {
      lastError = error;

      console.error(`${model} failed:`, error);
      console.log("Trying the next search parser model...");
    }
  }

  throw new Error(
    `All search parser models failed. Last error: ${
      lastError instanceof Error
        ? lastError.message
        : String(lastError)
    }`,
  );
}
