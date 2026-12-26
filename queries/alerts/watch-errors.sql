-- Makes the alerts of errors that are news.
SELECT true AS looked FROM (SELECT watch_errors() OFFSET 0) done
