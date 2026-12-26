use std::collections::BTreeMap;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::sync::Arc;
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::Instant;

use blok_logs::{Config, LogLine, LogStore, Query};

fn nanoseconds(time: &str) -> i64 {
    let time = chrono::DateTime::parse_from_rfc3339(&time.replace(' ', "T")).unwrap();
    time.timestamp_nanos_opt().unwrap()
}

/// A line of events<day>.tsv, in the columns of clickhouse.sql.
fn event(line: &str) -> LogLine {
    let part: Vec<&str> = line.split('\t').collect();
    let properties: serde_json::Value = serde_json::from_str(part[11]).unwrap();
    let text = |value: &serde_json::Value| value.as_str().map_or_else(|| value.to_string(), str::to_owned);
    LogLine {
        time_ns: nanoseconds(part[8]),
        level: part[6].to_lowercase(),
        message: part[7].into(),
        trace_id: part[1].into(),
        span_id: part[2].into(),
        run_id: part[4].into(),
        labels: BTreeMap::from([
            ("kind".into(), part[5].into()),
            ("duration".into(), part[9].into()),
            ("tokens".into(), text(&properties["tokens"])),
            ("model".into(), text(&properties["model"])),
            ("status".into(), text(&properties["http"]["status_code"])),
            ("user".into(), text(&properties["user"]["id"])),
        ]),
        ..Default::default()
    }
}

fn load(store: &LogStore, folder: &str, clock: &AtomicI64) {
    let (mut kept, mut indexed) = (0.0, 0.0);
    for day in 1..=7 {
        let file = BufReader::new(File::open(format!("{folder}/events{day}.tsv")).unwrap());
        let mut waiting: BTreeMap<String, Vec<LogLine>> = BTreeMap::new();
        let mut keep = |waiting: &mut BTreeMap<String, Vec<LogLine>>| {
            for (environment, lines) in waiting.iter_mut() {
                let before = Instant::now();
                store.ingest(environment, lines).unwrap();
                kept += before.elapsed().as_secs_f64();
                lines.clear();
            }
        };
        for (count, line) in file.lines().map(Result::unwrap).enumerate() {
            let one = event(&line);
            clock.store(one.time_ns, Ordering::Relaxed);
            waiting.entry(line.split('\t').next().unwrap().into()).or_default().push(one);
            if count % 20_000 == 0 {
                keep(&mut waiting);
            }
        }
        keep(&mut waiting);
        let before = Instant::now();
        let environments: Vec<String> = waiting.into_keys().collect();
        std::thread::scope(|scope| {
            for some in environments.chunks(5) {
                scope.spawn(move || some.iter().for_each(|one| drop(store.index_pending(one).unwrap())));
            }
        });
        indexed += before.elapsed().as_secs_f64();
        println!("day {day}: written in {kept:.1} s, indexed in {indexed:.1} s so far");
    }
}

fn ask(store: &LogStore, question: &str, queries: &[Query]) {
    let mut rows = 0;
    let mut times: Vec<f64> = Vec::new();
    for query in queries {
        let before = Instant::now();
        rows += store.search("env_0", query).unwrap().len();
        times.push(before.elapsed().as_secs_f64() * 1000.0);
    }
    times.sort_by(f64::total_cmp);
    println!("{question}: p50 {:.1} ms, worst {:.1} ms, {rows} rows", times[times.len() / 2], times[times.len() - 1]);
}

fn main() {
    let folder = std::env::args().nth(1).expect("the folder of events1.tsv to events7.tsv and traces.txt");
    // The store keeps a day by when a line came, so its clock follows the events.
    let clock = Arc::new(AtomicI64::new(0));
    let mut config = Config::new(format!("{folder}/segments"));
    config.default_limits.disk_cap_bytes = u64::MAX;
    let now = Arc::clone(&clock);
    config.clock = Arc::new(move || now.load(Ordering::Relaxed));
    let store = LogStore::open(config).unwrap();
    if std::env::args().nth(2).as_deref() == Some("load") {
        load(&store, &folder, &clock);
    }
    let traces = BufReader::new(File::open(format!("{folder}/traces.txt")).unwrap()).lines();
    let traces: Vec<Query> = traces.map(|id| Query { trace_id: Some(id.unwrap()), limit: 1000, ..Default::default() }).collect();
    ask(&store, "a trace", &traces);
    let newest = Query {
        text: "payment".into(),
        levels: vec!["error".into()],
        start_ns: Some(nanoseconds("2026-12-06 23:46:40Z")),
        end_ns: Some(nanoseconds("2026-12-07 23:46:40Z")),
        limit: 50,
        ..Default::default()
    };
    ask(&store, "newest errors with a word, one day", &vec![newest; 5]);
    let rare = ["271828", "314159", "141421", "173205", "57721"].map(|word| Query { text: word.into(), limit: 50, ..Default::default() });
    ask(&store, "a rare word, 7 days", &rare);
}
