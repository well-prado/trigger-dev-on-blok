-- 7 days with 1,000,000 runs of 10 events each: half of them in env_0, the rest over 19 others. A run is two spans of the
-- server, three of the code and five logs.
INSERT INTO runs
SELECT if(r % 2 = 0, 'env_0', 'env_' || toString(1 + intDiv(r, 2) % 19)), 'run_' || lower(hex(sipHash128(r))), 'task-' || toString(cityHash64(r) % 20),
  multiIf(cityHash64(r, 1) % 100 < 93, 'COMPLETED', cityHash64(r, 1) % 100 < 98, 'FAILED', 'CANCELED'),
  toDateTime64('2026-12-01 00:00:00', 3, 'UTC') + toIntervalMillisecond(r * 604 + cityHash64(r, 2) % 600) AS made,
  made + toIntervalMillisecond(20 + cityHash64(r, 3) % 2000) AS began, began + toIntervalMillisecond(toUInt64(exp(5 + (cityHash64(r, 4) % 1000) / 200)))
FROM (SELECT number AS r FROM numbers(1000000));

INSERT INTO events
WITH intDiv(number, 10) AS r, number % 10 AS e, cityHash64(number) AS h,
  ['order', 'customer', 'invoice', 'sent', 'loaded', 'cache', 'retry', 'payment', 'webhook', 'queue', 'updated', 'record', 'started', 'finished', 'report', 'image', 'uploaded', 'parsed', 'token', 'answer'] AS words
SELECT if(r % 2 = 0, 'env_0', 'env_' || toString(1 + intDiv(r, 2) % 19)), lower(hex(MD5(toString(r)))), lower(substring(hex(MD5('s' || toString(number))), 1, 16)),
  if(e = 0, '', lower(substring(hex(MD5('s' || toString(number - 1))), 1, 16))), 'run_' || lower(hex(sipHash128(r))), if(e = 0, 'SERVER', if(e < 5, 'CLIENT', 'INTERNAL')),
  if(e < 5, 'TRACE', multiIf(h % 100 < 80, 'INFO', h % 100 < 92, 'WARN', 'ERROR')),
  if(e < 5, 'task-' || toString(cityHash64(r) % 20) || ['', ' attempt', '.http.get', '.http.post', '.db.query'][e + 1],
    arrayStringConcat(arrayMap(i -> words[1 + cityHash64(number, i) % 20], range(6)), ' ') || if(h % 200 = 7, ' timeout', '') || ' for cust_' || toString(cityHash64(number, 9) % 500000)),
  toDateTime64('2026-12-01 00:00:00', 9, 'UTC') + toIntervalMillisecond(r * 604 + e * 50 + h % 50), if(e < 5, toUInt64(exp(10 + (h % 1000) / 100)), 0), h % 100 >= 92 AND e >= 5,
  '{"tokens":' || toString(cityHash64(number, 5) % 4000) || ',"model":"' || ['gpt-5', 'claude-opus-5', 'claude-haiku-5', 'gemini-3'][1 + cityHash64(number, 6) % 4]
    || '","http.status_code":' || toString([200, 201, 404, 500][1 + cityHash64(number, 7) % 4]) || ',"user":{"id":"u_' || toString(cityHash64(number, 8) % 100000) || '","plan":"pro"},"region":"eu-west-1"}'
FROM numbers(10000000);
