/**
 * The JSON Schema for brandrail.config.json, served at CONFIG_SCHEMA_URL so editors can check and autocomplete the file.
 * Hand-written to match BrandrailConfig in types.ts; test/config-schema.test.ts fails if the two drift apart.
 */

/** Where new configs point their `$schema`. */
export const CONFIG_SCHEMA_URL = "https://www.brandrail.com.au/schema/config.json";

/**
 * `$schema` URLs written by older CLIs. Configs written before 0.11 point at a domain Brandrail doesn't own, so connect and
 * GitHub App sync move exactly these to CONFIG_SCHEMA_URL.
 */
export const LEGACY_CONFIG_SCHEMA_URLS = ["https://brandrail.dev/schema/config.json"] as const;

// No object spreads below: they stop the bundler dropping the schema from builds that don't use it.
const frameworkUsage = { $ref: "#/definitions/FrameworkUsage" } as const;

export const configSchema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: CONFIG_SCHEMA_URL,
  title: "brandrail.config.json",
  description: "Brandrail project config: the Brand Kit (design tokens and components) and the Checker settings.",
  type: "object",
  required: ["tokens"],
  properties: {
    $schema: { type: "string", description: "The JSON Schema this file follows." },
    org: { type: "string", description: "The organisation the Brand Kit belongs to." },
    tokenVersion: { type: "string", description: "Version of the design tokens." },
    brandKitVersion: {
      type: "string",
      description:
        "Pins the project to this published Brand Kit version: the CLI and MCP fetch it, and the GitHub App doesn't update the repo.",
    },
    tokens: {
      type: "object",
      description: "W3C Design Tokens (DTCG) document: nested groups with { $type, $value } leaves.",
    },
    components: {
      type: "array",
      description: "The design system's components.",
      items: { $ref: "#/definitions/ComponentEntry" },
    },
    rules: {
      type: "object",
      description: "Checker rule settings by rule id: error, warning, info or off.",
      additionalProperties: { $ref: "#/definitions/RuleSetting" },
    },
    ignore: { type: "array", items: { type: "string" }, description: "Globs (relative to the scan root) to skip, added to the defaults." },
    forbiddenImports: { type: "array", items: { type: "string" }, description: "Packages that must not be imported, e.g. other UI libraries." },
    tokensCss: {
      type: "string",
      description:
        "Where `brandrail init` writes the Brand Kit as CSS variables. Default src/brandrail.tokens.css (or brandrail.tokens.css without src/).",
    },
    colorTolerance: {
      type: "number",
      description: 'ΔE distance under which a colour counts as "the same" as a token. Default 2.5.',
    },
    framework: {
      $ref: "#/definitions/Framework",
      description:
        "The project's UI framework, so rule files and AI tools show each component the way this project uses it. Detected by `brandrail init`.",
    },
  },
  definitions: {
    RuleSetting: { type: "string", enum: ["error", "warning", "info", "off"] },
    Framework: { type: "string", enum: ["react", "angular", "vue", "svelte", "solid", "web-components", "html"] },
    ComponentEntry: {
      type: "object",
      required: ["name", "importPath"],
      properties: {
        name: { type: "string", description: 'Component name as imported, e.g. "Button".' },
        importPath: { type: "string", description: 'Package or path it is imported from, e.g. "@acme/ui".' },
        replaces: {
          type: "array", items: { type: "string" },
          description: 'Raw HTML elements this component replaces, e.g. ["button"]. Inferred from the name when omitted.',
        },
        description: { type: "string", description: "What it's for, in a sentence. Used by find_component." },
        aliases: { type: "array", items: { type: "string" }, description: 'Other names people use for it, e.g. ["modal", "popup"] for Dialog.' },
        usageRules: { type: "array", items: { type: "string" }, description: 'Do / don\'t rules shown to AI tools, e.g. "One primary Button per view".' },
        example: { type: "string", description: "A short usage example (JSX)." },
        status: { type: "string", enum: ["draft", "beta", "stable", "deprecated"] },
        deprecation: {
          type: "object",
          description: 'With status "deprecated": what to use instead and when it goes. The Checker warns on every use.',
          properties: {
            replacement: { type: "string" },
            removeAfter: { type: "string" },
            reason: { type: "string" },
          },
        },
        props: {
          type: "array", items: { $ref: "#/definitions/PropSpec" },
          description:
            "The props it accepts. When set, AI tools are told to use only these and the Checker flags any other prop.",
        },
        htmlAttributes: {
          type: "string",
          description: 'Also accepts the native attributes of this HTML element (e.g. "input", "div").',
        },
        frameworks: {
          type: "object",
          description:
            "How to use it outside React. The top-level importPath / name / example are the React usage; each entry here describes the same component in another framework.",
          properties: {
            angular: frameworkUsage,
            vue: frameworkUsage,
            svelte: frameworkUsage,
            solid: frameworkUsage,
            "web-components": frameworkUsage,
            html: frameworkUsage,
          },
        },
      },
    },
    FrameworkUsage: {
      type: "object",
      properties: {
        importPath: {
          type: "string",
          description: 'Package, module or file it comes from, e.g. "@acme/ui-angular", or a stylesheet URL for plain HTML.',
        },
        importName: {
          type: "string",
          description: 'What to import, e.g. "ButtonModule" (Angular) or "AcmeButton" (Vue). Not used for web components and HTML.',
        },
        tag: {
          type: "string",
          description: 'How it\'s written in markup: "acme-button" (Angular selector, custom element), "AcmeButton" (Vue).',
        },
        setup: {
          type: "string",
          description: "One-line setup note, e.g. \"Add CUSTOM_ELEMENTS_SCHEMA to the component's schemas\".",
        },
        example: { type: "string", description: "A short usage example in that framework." },
        props: {
          type: "array", items: { $ref: "#/definitions/PropSpec" },
          description:
            "Inputs / props / attributes it accepts here. When set, AI tools are told to use only these and the Checker flags any other.",
        },
        events: {
          type: "array",
          description: "Events (Angular outputs, Vue emits, DOM events of a custom element).",
          items: { $ref: "#/definitions/EventSpec" },
        },
      },
    },
    PropSpec: {
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string" },
        type: {
          type: "string",
          description: 'TypeScript type, with enum members spelled out, e.g. "Size (Size.SMALL | Size.MEDIUM | Size.LARGE)".',
        },
        required: { type: "boolean" },
        description: { type: "string" },
      },
    },
    EventSpec: {
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string" },
        detail: {
          type: "string",
          description: "What the event carries: `event.detail` for a custom element, `$event` for an Angular output.",
        },
      },
    },
  },
} as const;
