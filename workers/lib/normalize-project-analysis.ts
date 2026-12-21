
export interface NormalizedProjectAnalysis {
  parameters: {
    plot: {
      length: number | null;
      width: number | null;
    };
    area: number | null;
    bedrooms: number | null;
    toilets: number | null;
    floors: number | null;
    vastu_compliant: boolean | null;
    parking: boolean | null;
  };
  design_description: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function normalizeNumber(
  value: unknown,
  integerOnly = false
): number | null {
  let number: number;

  if (typeof value === "number") {
    number = value;
  } else if (
    typeof value === "string" &&
    value.trim() !== ""
  ) {
    number = Number(value);
  } else {
    return null;
  }

  if (!Number.isFinite(number) || number <= 0) {
    return null;
  }

  if (integerOnly && !Number.isInteger(number)) {
    return null;
  }

  return number;
}

function normalizeBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();

    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }

  return null;
}

function normalizeString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function normalizeProjectAnalysis(
  input: unknown
): NormalizedProjectAnalysis {
  if (!isRecord(input)) {
    throw new TypeError("Gemini response must be a JSON object.");
  }

  const root = input;
  if (!isRecord(root.parameters)) {
    throw new TypeError("Gemini response.parameters must be an object.");
  }

  const parameters = root.parameters;
  if (!isRecord(parameters.plot)) {
    throw new TypeError("Gemini response.parameters.plot must be an object.");
  }

  if (typeof root.design_description !== "string") {
    throw new TypeError("Gemini response.design_description must be a string.");
  }

  const plot = parameters.plot;

  return {
    parameters: {
      plot: {
        length: normalizeNumber(plot.length),
        width: normalizeNumber(plot.width),
      },

      area: normalizeNumber(
        parameters.area
      ),

      bedrooms: normalizeNumber(
        parameters.bedrooms,
        true
      ),

      toilets: normalizeNumber(
        parameters.toilets,
        true
      ),

      floors: normalizeNumber(
        parameters.floors,
        true
      ),

      vastu_compliant: normalizeBoolean(
        parameters.vastu_compliant
      ),

      parking: normalizeBoolean(
        parameters.parking
      ),
    },

    design_description: normalizeString(
      root.design_description
    ),
  };
}
