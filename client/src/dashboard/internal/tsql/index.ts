// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): internal-packages/tsql/src/index.ts.
import { CharStreams, CommonTokenStream, type ANTLRErrorListener, type RecognitionException, type Recognizer } from "antlr4ts";
import type { Token } from "antlr4ts/Token";
import { TSQLLexer } from "~/internal/tsql/grammar/TSQLLexer";
import { TSQLParser } from "~/internal/tsql/grammar/TSQLParser";
import type { SelectQuery, SelectSetQuery } from "~/internal/tsql/query/ast";
import { SyntaxError as TSQLSyntaxError } from "~/internal/tsql/query/errors";
import { TSQLParseTreeConverter } from "~/internal/tsql/query/parser";
export type { OutputColumnMetadata } from "~/internal/tsql/query/schema";
export type { TableSchema } from "~/internal/tsql/query/schema";
export { column } from "~/internal/tsql/query/schema";
export type { BucketThreshold } from "~/internal/tsql/query/time_buckets";
export type { ColumnFormatType } from "~/internal/tsql/query/schema";
export type { ColumnSchema } from "~/internal/tsql/query/schema";
export { TSQL_CLICKHOUSE_FUNCTIONS } from "~/internal/tsql/query/functions";
export { TSQL_AGGREGATIONS } from "~/internal/tsql/query/functions";
export { validateQuery } from "~/internal/tsql/query/validator";
export { SyntaxError } from "~/internal/tsql/query/errors";
export { QueryError } from "~/internal/tsql/query/errors";

/**
 * Simple error listener that captures syntax errors
 */
class TSQLErrorListener implements ANTLRErrorListener<Token> {
  public error: string | null = null;

  syntaxError(
    _recognizer: Recognizer<Token, any>,
    _offendingSymbol: Token | undefined,
    line: number,
    charPositionInLine: number,
    msg: string,
    _e: RecognitionException | undefined
  ): void {
    this.error = `Syntax error at line ${line}:${charPositionInLine}: ${msg}`;
  }
}

/**
 * Parse a TSQL SELECT query string into an AST
 *
 * @param query - The TSQL query string to parse
 * @returns The parsed AST (SelectQuery or SelectSetQuery)
 * @throws TSQLSyntaxError if the query is invalid
 *
 * @example
 * ```typescript
 * const ast = parseTSQLSelect("SELECT * FROM users WHERE id = 1");
 * ```
 */
function parseSelectTree(query: string) {
  const inputStream = CharStreams.fromString(query);
  const lexer = new TSQLLexer(inputStream);
  lexer.removeErrorListeners();
  const tokenStream = new CommonTokenStream(lexer);
  const parser = new TSQLParser(tokenStream);

  // Remove default error listeners and add custom one
  parser.removeErrorListeners();
  const errorListener = new TSQLErrorListener();
  parser.addErrorListener(errorListener);

  const parseTree = parser.select();

  if (errorListener.error) {
    throw new TSQLSyntaxError(errorListener.error);
  }
  return parseTree;
}

export function parseTSQLSelect(query: string): SelectQuery | SelectSetQuery {
  const parseTree = parseSelectTree(query);

  const converter = new TSQLParseTreeConverter();
  const ast = converter.visit(parseTree);

  // Validate the result is a select query
  if (typeof ast === "string" || !("expression_type" in ast)) {
    throw new TSQLSyntaxError("Failed to parse SELECT query");
  }

  if (ast.expression_type !== "select_query" && ast.expression_type !== "select_set_query") {
    throw new TSQLSyntaxError(`Expected SELECT query, got ${ast.expression_type}`);
  }

  return ast as SelectQuery | SelectSetQuery;
}
