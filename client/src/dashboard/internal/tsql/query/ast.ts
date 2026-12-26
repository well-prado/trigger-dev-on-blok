// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): internal-packages/tsql/src/query/ast.ts.
import type { ConstantDataType, TSQLQuerySettings } from "~/internal/tsql/query/constants";
import type { TSQLContext } from "~/internal/tsql/query/context";
import type { LazyJoin, LazyTable, Table, VirtualTable } from "~/internal/tsql/query/models";

// Base types
export interface AST {
  start?: number;
  end?: number;
  accept?(visitor: any): any;
}

export interface Type extends AST {
  get_child?(name: string, context: TSQLContext): Type;
  has_child?(name: string, context: TSQLContext): boolean;
  resolve_constant_type?(context: TSQLContext): ConstantType;
  resolve_column_constant_type?(name: string, context: TSQLContext): ConstantType;
}

export interface Expr extends AST {
  type?: Type;
}

export interface ConstantType extends Type {
  data_type: ConstantDataType;
  nullable?: boolean;
  print_type?(): string;
}

export type Expression =
  | CTE
  | Alias
  | ArithmeticOperation
  | And
  | Or
  | CompareOperation
  | Not
  | BetweenExpr
  | OrderExpr
  | ArrayAccess
  | Array
  | Dict
  | TupleAccess
  | Tuple
  | Lambda
  | Constant
  | Field
  | Placeholder
  | Call
  | ExprCall
  | JoinConstraint
  | JoinExpr
  | WindowFrameExpr
  | WindowExpr
  | WindowFunction
  | LimitByExpr
  | SelectQuery
  | SelectSetQuery
  | RatioExpr
  | SampleExpr
  | TSQLXTag;

export interface CTE extends Expr {
  expression_type: "cte";
  name: string;
  expr: Expression;
  cte_type: "column" | "subquery";
}

// Type system
export type TableOrSelectType =
  | BaseTableType
  | SelectSetQueryType
  | SelectQueryType
  | SelectQueryAliasType;

export interface FieldAliasType extends Type {
  alias: string;
  type: Type;
}

export interface BaseTableType extends Type {
  resolve_database_table?(context: TSQLContext): Table;
}

export interface LazyJoinType extends BaseTableType {
  table_type: TableOrSelectType;
  field: string;
  lazy_join: LazyJoin;
}

export interface LazyTableType extends BaseTableType {
  table: LazyTable;
}

export interface VirtualTableType extends BaseTableType {
  table_type: TableOrSelectType;
  field: string;
  virtual_table: VirtualTable;
}

export interface SelectQueryType extends Type {
  aliases: Record<string, FieldAliasType>;
  columns: Record<string, Type>;
  tables: Record<string, TableOrSelectType>;
  ctes: Record<string, CTE>;
  anonymous_tables: (SelectQueryType | SelectSetQueryType)[];
  parent?: SelectQueryType | SelectSetQueryType;
  is_lambda_type?: boolean;
}

export interface SelectSetQueryType extends Type {
  types: (SelectQueryType | SelectSetQueryType)[];
}

export interface SelectQueryAliasType extends Type {
  alias: string;
  select_query_type: SelectQueryType | SelectSetQueryType;
}

export interface DateTimeType extends ConstantType {
  data_type: "datetime";
}

export interface CallType extends Type {
  name: string;
  arg_types: ConstantType[];
  param_types?: ConstantType[];
  return_type: ConstantType;
}

export interface FieldType extends Type {
  name: string;
  table_type: TableOrSelectType;
}

export interface PropertyType extends Type {
  chain: (string | number)[];
  field_type: FieldType;
  joined_subquery?: SelectQueryAliasType;
  joined_subquery_field_name?: string;
}

// Enums
export enum ArithmeticOperationOp {
  Add = "+",
  Sub = "-",
  Mult = "*",
  Div = "/",
  Mod = "%",
}

export enum CompareOperationOp {
  Eq = "==",
  NotEq = "!=",
  Gt = ">",
  GtEq = ">=",
  Lt = "<",
  LtEq = "<=",
  Like = "like",
  ILike = "ilike",
  NotLike = "not like",
  NotILike = "not ilike",
  In = "in",
  GlobalIn = "global in",
  NotIn = "not in",
  GlobalNotIn = "global not in",
  InCohort = "in cohort",
  NotInCohort = "not in cohort",
  Regex = "=~",
  IRegex = "=~*",
  NotRegex = "!~",
  NotIRegex = "!~*",
}

export type SetOperator =
  | "UNION ALL"
  | "UNION DISTINCT"
  | "INTERSECT"
  | "INTERSECT DISTINCT"
  | "EXCEPT";

export type ParseResult = Expression | Declaration | string;

// Declaration and Statement types
export interface Declaration extends AST {}

export interface VariableAssignment extends Declaration {
  left: Expression;
  right: Expression;
}

export interface VariableDeclaration extends Declaration {
  name: string;
  expr?: Expression;
}

export interface Statement extends Declaration {}

export interface ExprStatement extends Statement {
  expr?: Expression;
}

export interface ReturnStatement extends Statement {
  expr?: Expression;
}

export interface ThrowStatement extends Statement {
  expr?: Expression;
}

export interface TryCatchStatement extends Statement {
  try_stmt: Statement;
  catches: [string | null, string | null, Statement][];
  finally_stmt?: Statement;
}

export interface IfStatement extends Statement {
  expr: Expression;
  then: Statement;
  else_?: Statement;
}

export interface WhileStatement extends Statement {
  expr: Expression;
  body: Statement;
}

export interface ForStatement extends Statement {
  initializer?: VariableDeclaration | VariableAssignment | Expression;
  condition?: Expression;
  increment?: VariableDeclaration;
  body: Statement;
}

export interface ForInStatement extends Statement {
  keyVar?: string;
  valueVar: string;
  expr: Expression;
  body: Statement;
}

export interface Function extends Statement {
  name: string;
  params: string[];
  body: Statement;
}

export interface Block extends Statement {
  declarations: Declaration[];
}

export interface Program extends AST {
  declarations: Declaration[];
}

// Expression types
export interface Alias extends Expr {
  expression_type: "alias";
  alias: string;
  expr: Expression;
  hidden?: boolean;
  from_asterisk?: boolean;
}

export interface ArithmeticOperation extends Expr {
  expression_type: "arithmetic_operation";
  left: Expression;
  right: Expression;
  op: ArithmeticOperationOp;
}

export interface And extends Expr {
  expression_type: "and";
  type?: ConstantType;
  exprs: Expression[];
}

export interface Or extends Expr {
  expression_type: "or";
  exprs: Expression[];
  type?: ConstantType;
}

export interface CompareOperation extends Expr {
  expression_type: "compare_operation";
  left: Expression;
  right: Expression;
  op: CompareOperationOp;
  type?: ConstantType;
}

export interface Not extends Expr {
  expression_type: "not";
  expr: Expression;
  type?: ConstantType;
}

export interface BetweenExpr extends Expr {
  expression_type: "between_expr";
  expr: Expression;
  low: Expression;
  high: Expression;
  negated?: boolean;
  type?: ConstantType;
}

export interface OrderExpr extends Expr {
  expression_type: "order_expr";
  expr: Expression;
  order?: "ASC" | "DESC";
}

export interface ArrayAccess extends Expr {
  expression_type: "array_access";
  array: Expression;
  property: Expression;
  nullish?: boolean;
}

export interface Array extends Expr {
  expression_type: "array";
  exprs: Expression[];
}

export interface Dict extends Expr {
  expression_type: "dict";
  items: [Expression, Expression][];
}

export interface TupleAccess extends Expr {
  expression_type: "tuple_access";
  tuple: Expression;
  index: number;
  nullish?: boolean;
}

export interface Tuple extends Expr {
  expression_type: "tuple";
  exprs: Expression[];
}

export interface Lambda extends Expr {
  expression_type: "lambda";
  args: string[];
  expr: Expression | Block;
}

export interface Constant extends Expr {
  expression_type: "constant";
  value: any;
}

export interface Field extends Expr {
  expression_type: "field";
  chain: (string | number)[];
  from_asterisk?: boolean;
}

export interface Placeholder extends Expr {
  expression_type: "placeholder";
  expr: Expression;
  // Computed properties
  chain?: (string | number)[] | null;
  field?: string | null;
}

export interface Call extends Expr {
  expression_type: "call";
  name: string;
  args: Expression[];
  params?: Expression[];
  distinct?: boolean;
}

export interface ExprCall extends Expr {
  expression_type: "expr_call";
  expr: Expression;
  args: Expression[];
}

export interface JoinConstraint extends Expr {
  expression_type: "join_constraint";
  expr: Expression;
  constraint_type: "ON" | "USING";
}

export interface JoinExpr extends Expr {
  expression_type: "join_expr";
  type?: TableOrSelectType;
  join_type?: string;
  table?: SelectQuery | SelectSetQuery | Placeholder | TSQLXTag | Field;
  table_args?: Expression[];
  alias?: string;
  table_final?: boolean;
  constraint?: JoinConstraint;
  next_join?: JoinExpr;
  sample?: SampleExpr;
}

export interface WindowFrameExpr extends Expr {
  expression_type: "window_frame_expr";
  frame_type?: "CURRENT ROW" | "PRECEDING" | "FOLLOWING";
  frame_value?: number;
}

export interface WindowExpr extends Expr {
  expression_type: "window_expr";
  partition_by?: Expression[];
  order_by?: OrderExpr[];
  frame_method?: "ROWS" | "RANGE";
  frame_start?: WindowFrameExpr;
  frame_end?: WindowFrameExpr;
}

export interface WindowFunction extends Expr {
  expression_type: "window_function";
  name: string;
  args?: Expression[];
  exprs?: Expression[];
  over_expr?: WindowExpr;
  over_identifier?: string;
}

export interface LimitByExpr extends Expr {
  expression_type: "limit_by_expr";
  n: Expression;
  exprs: Expression[];
  offset_value?: Expression;
}

export interface SelectQuery extends Expr {
  expression_type: "select_query";
  type?: SelectQueryType;
  ctes?: Record<string, CTE>;
  select: Expression[];
  distinct?: boolean;
  select_from?: JoinExpr;
  array_join_op?: string;
  array_join_list?: Expression[];
  window_exprs?: Record<string, WindowExpr>;
  where?: Expression;
  prewhere?: Expression;
  having?: Expression;
  group_by?: Expression[];
  order_by?: OrderExpr[];
  limit?: Expression;
  limit_by?: LimitByExpr;
  limit_with_ties?: boolean;
  offset?: Expression;
  settings?: TSQLQuerySettings;
  view_name?: string;
}

export interface SelectSetNode extends AST {
  select_query: SelectQuery | SelectSetQuery;
  set_operator: SetOperator;
}

export interface SelectSetQuery extends Expr {
  expression_type: "select_set_query";
  type?: SelectSetQueryType;
  initial_select_query: SelectQuery | SelectSetQuery;
  subsequent_select_queries: SelectSetNode[];
  // Equivalent to select_queries() method
  select_queries?(): (SelectQuery | SelectSetQuery)[];
}

export interface RatioExpr extends Expr {
  expression_type: "ratio_expr";
  left: Constant;
  right?: Constant;
}

export interface SampleExpr extends Expr {
  expression_type: "sample_expr";
  sample_value: RatioExpr;
  offset_value?: RatioExpr;
}

export interface TSQLXAttribute extends AST {
  name: string;
  value: any;
}

export interface TSQLXTag extends Expr {
  expression_type: "tsqlx_tag";
  kind: string;
  attributes: TSQLXAttribute[];
  // Equivalent to to_dict() method
  to_dict?(): Record<string, any>;
}
