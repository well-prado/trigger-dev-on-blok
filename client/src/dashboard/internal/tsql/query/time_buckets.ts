// Adapted from Trigger.dev 4.9.10 (Apache-2.0, see NOTICE): internal-packages/tsql/src/query/time_buckets.ts.
/**
 * Time bucket interval calculation for the `timeBucket()` TSQL function.
 *
 * Given a time range, determines the most appropriate bucket interval
 * to produce a reasonable number of data points (~50-100 buckets).
 */

/**
 * A time bucket interval with a numeric value and time unit.
 * Used to generate ClickHouse `INTERVAL N UNIT` syntax.
 */
export interface TimeBucketInterval {
  /** The numeric value of the interval (e.g., 5 for "5 MINUTE") */
  value: number;
  /** The time unit */
  unit: "SECOND" | "MINUTE" | "HOUR" | "DAY" | "WEEK" | "MONTH";
}

/**
 * A threshold mapping a maximum time range duration to a bucket interval.
 */
export interface BucketThreshold {
  /** Maximum range duration in seconds for this threshold to apply */
  maxRangeSeconds: number;
  /** The bucket interval to use when the range is under maxRangeSeconds */
  interval: TimeBucketInterval;
}
