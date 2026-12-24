"use strict";
const assert = require("node:assert/strict");
const { runtimeConfigScript, injectRuntimeConfig } = require("../server");
const previous = process.env.KF_RESULTS_ARCHIVE_URL;
try {
  process.env.KF_RESULTS_ARCHIVE_URL = "https://my-existing-archive.example/";
  assert.equal(runtimeConfigScript(), 'window.KF_RESULTS_ARCHIVE_URL = "https://my-existing-archive.example/";');
  const html = injectRuntimeConfig("<!doctype html><html><head><title>Test</title></head><body></body></html>");
  assert.ok(html.indexOf("window.KF_RESULTS_ARCHIVE_URL") < html.indexOf("</head>"), "archive URL must be injected into HTML head before app code executes");
  assert.ok(html.includes('"https://my-existing-archive.example/"'));
  process.env.KF_RESULTS_ARCHIVE_URL = "https://example.test/</script><script>alert(1)</script>";
  const hostile = injectRuntimeConfig("<html><head></head><body></body></html>");
  assert.equal((hostile.match(/<script>/g) || []).length, 1, "configured text must not break out of the config script");
  assert.ok(!hostile.includes("</script><script>alert"), "script-closing text must be escaped");
  delete process.env.KF_RESULTS_ARCHIVE_URL;
  assert.equal(runtimeConfigScript(), 'window.KF_RESULTS_ARCHIVE_URL = "";');
  console.log("Results Archive Render environment configuration tests passed.");
} finally {
  if (previous === undefined) delete process.env.KF_RESULTS_ARCHIVE_URL;
  else process.env.KF_RESULTS_ARCHIVE_URL = previous;
}
