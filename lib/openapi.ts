import { load } from "js-yaml";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const OPENAPI_PATH = fileURLToPath(new URL("../openapi/openapi.yaml", import.meta.url));

/** Method keys of an OpenAPI path item. Other keys (`parameters`, `summary`) are not methods. */
const HTTP_METHODS = ["get", "put", "post", "delete", "patch", "head"] as const;

/** API Gateway mapping values are expressions, so a literal needs single quotes. */
const quoted = (value: string): string => `'${value}'`;

export const CORS_ALLOW_ORIGIN = "*";
/** The only request headers that the web application adds. */
export const CORS_ALLOW_HEADERS = "Content-Type,Authorization";
/** Seconds that a browser can reuse a preflight answer. */
const CORS_MAX_AGE_SECONDS = 600;
const PREFLIGHT_STATUS = "204";

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Replaces each `${Name}` placeholder in every string of the document. */
export const substitutePlaceholders = (
  node: unknown,
  replacements: Record<string, string>,
): unknown => {
  if (typeof node === "string") {
    return Object.entries(replacements).reduce(
      (value, [placeholder, replacement]) => value.split(placeholder).join(replacement),
      node,
    );
  }
  if (Array.isArray(node)) {
    return node.map((item) => substitutePlaceholders(item, replacements));
  }
  if (isObject(node)) {
    return Object.fromEntries(
      Object.entries(node).map(([key, value]) => [
        key,
        substitutePlaceholders(value, replacements),
      ]),
    );
  }
  return node;
};

const stringHeader = { schema: { type: "string" } };

/**
 * The OPTIONS method of one path. API Gateway answers it from a mock
 * integration: no Lambda function runs and no authorizer applies, because a
 * browser sends a preflight request without the Authorization header.
 */
const preflightOperation = (allowedMethods: string[]): JsonObject => ({
  summary: "CORS preflight",
  responses: {
    [PREFLIGHT_STATUS]: {
      description: "The methods and headers that a browser can use on this path",
      headers: {
        "Access-Control-Allow-Origin": stringHeader,
        "Access-Control-Allow-Methods": stringHeader,
        "Access-Control-Allow-Headers": stringHeader,
        "Access-Control-Max-Age": stringHeader,
      },
    },
  },
  "x-amazon-apigateway-integration": {
    type: "mock",
    passthroughBehavior: "never",
    requestTemplates: { "application/json": '{ "statusCode": 200 }' },
    responses: {
      default: {
        statusCode: PREFLIGHT_STATUS,
        responseParameters: {
          "method.response.header.Access-Control-Allow-Origin": quoted(CORS_ALLOW_ORIGIN),
          "method.response.header.Access-Control-Allow-Methods": quoted(
            allowedMethods.join(","),
          ),
          "method.response.header.Access-Control-Allow-Headers": quoted(CORS_ALLOW_HEADERS),
          "method.response.header.Access-Control-Max-Age": quoted(String(CORS_MAX_AGE_SECONDS)),
        },
      },
    },
  },
});

/**
 * Adds an OPTIONS method to every path that does not define one. The contract
 * file stays free of them: a preflight answer is a property of the gateway,
 * not an operation that a client of the API calls.
 */
export const withCorsPreflight = (definition: unknown): unknown => {
  if (!isObject(definition) || !isObject(definition.paths)) return definition;
  const paths = Object.fromEntries(
    Object.entries(definition.paths).map(([path, item]) => {
      if (!isObject(item) || "options" in item) return [path, item];
      const methods = HTTP_METHODS.filter((method) => method in item).map((method) =>
        method.toUpperCase(),
      );
      return [path, { ...item, options: preflightOperation([...methods, "OPTIONS"]) }];
    }),
  );
  return { ...definition, paths };
};

/**
 * The API Gateway definition: the contract in `openapi/openapi.yaml` with its
 * placeholders resolved and the CORS preflight methods added.
 */
export const loadApiDefinition = (replacements: Record<string, string>): unknown =>
  withCorsPreflight(
    substitutePlaceholders(load(readFileSync(OPENAPI_PATH, "utf8")), replacements),
  );
