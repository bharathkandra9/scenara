// The client-side formatting engine: the same rules and pagination as the
// Go domain engine, kept identical by spec/conformance.
export { paginate, pagePlainText } from "./paginate";
export { currentFormatVersion, loadRules, parseRules, InvalidRulesError } from "./rules";
export type { Rules, ElementRules, ColumnStyle } from "./rules";
export { displayText, wrap } from "./text";
export * from "./types";
