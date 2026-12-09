
declare module "@sunbox/occt-import-js" {
  interface OCCTOptions {
    wasmBinary?: Uint8Array;
  }

  interface OCCTImportOptions {
    linearUnit?: "millimeter" | "centimeter" | "meter" | "inch" | "foot";
    linearDeflectionType?: "bounding_box_ratio" | "absolute_value";
    linearDeflection?: number;
    angularDeflection?: number;
  }

  interface OCCTAttribute {
    array: number[];
  }

  interface OCCTMesh {
    name: string;
    attributes: {
      position: OCCTAttribute;
      normal?: OCCTAttribute;
    };
    index: OCCTAttribute;
    color?: number[];
    brep_faces?: unknown[];
  }

  interface OCCTNode {
    name: string;
    meshes?: number[];
    children?: OCCTNode[];
  }

  interface OCCTResult {
    success: boolean;
    root: OCCTNode;
    meshes: OCCTMesh[];
  }

  interface OCCTInstance {
    ReadStepFile(
      content: Uint8Array,
      options?: OCCTImportOptions
    ): OCCTResult;
  }

  function occtImportJs(
    options?: OCCTOptions
  ): Promise<OCCTInstance>;

  export default occtImportJs;
}
