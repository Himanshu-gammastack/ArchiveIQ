
export interface NormalizedProjectAnalysis {
  parameters: {
    plot: {
      length: number | null;
      width: number | null;
    };
    built_up_area: number | null;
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
  const root = isRecord(input) ? input : {};

  const parameters = isRecord(root.parameters)
    ? root.parameters
    : {};

  const plot = isRecord(parameters.plot)
    ? parameters.plot
    : {};

  return {
    parameters: {
      plot: {
        length: normalizeNumber(plot.length),
        width: normalizeNumber(plot.width),
      },

      built_up_area: normalizeNumber(
        parameters.built_up_area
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
