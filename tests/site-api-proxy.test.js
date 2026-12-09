"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const { createMainSiteServer } = require("../server");

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

async function close(server) {
  if (!server.listening) return;
  server.close();
  await once(server, "close");
}

async function run() {
  let received = null;
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", chunk => chunks.push(chunk));
    req.on("end", () => {
      received = {
        method: req.method,
        url: req.url,
        cookie: req.headers.cookie || "",
        forwardedProto: req.headers["x-forwarded-proto"] || "",
        forwardedHost: req.headers["x-forwarded-host"] || "",
        body: Buffer.concat(chunks).toString("utf8")
      };
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Set-Cookie": "kf-commissioner-session=proxy-test; Path=/; HttpOnly; SameSite=Lax; Secure"
      });
      res.end(JSON.stringify(received));
    });
  });

  const upstreamPort = await listen(upstream);
  const previousSiteUrl = process.env.KF_COMMISSIONER_SITE_URL;
  const previousApiUrl = process.env.KF_COMMISSIONER_API_URL;
  process.env.KF_COMMISSIONER_SITE_URL = `http://127.0.0.1:${upstreamPort}`;
  delete process.env.KF_COMMISSIONER_API_URL;
  const main = createMainSiteServer();
  const mainPort = await listen(main);

  try {
    const get = await fetch(`http://127.0.0.1:${mainPort}/api/state?year=2027`, {
      headers: { Cookie: "kf_commissioner_session=abc123", "X-Forwarded-Proto": "https", Host: "fantasy.example" }
    });
    assert.equal(get.status, 200);
    const getPayload = await get.json();
    assert.equal(getPayload.url, "/api/state?year=2027");
    assert.equal(getPayload.cookie, "kf_commissioner_session=abc123");
    assert.equal(getPayload.forwardedProto, "https");
    assert.match(get.headers.get("set-cookie") || "", /kf-commissioner-session=proxy-test/);

    const body = JSON.stringify({ state: { kaiserFantasyTeams: [{ id: "team-1" }] }, updatedAt: 1234 });
    const put = await fetch(`http://127.0.0.1:${mainPort}/api/state?year=2027`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(body)) },
      body
    });
    assert.equal(put.status, 200);
    const putPayload = await put.json();
    assert.equal(putPayload.method, "PUT");
    assert.equal(putPayload.url, "/api/state?year=2027");
    assert.equal(putPayload.body, body);

    const redirect = await fetch(`http://127.0.0.1:${mainPort}/commissioner/?tab=data`, { redirect: "manual" });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get("location"), `http://127.0.0.1:${upstreamPort}/?tab=data`);

    const health = await fetch(`http://127.0.0.1:${mainPort}/healthz`);
    const healthPayload = await health.json();
    assert.equal(healthPayload.ok, true);
    assert.equal(healthPayload.commissionerApiConfigured, true);

    console.log("Main-site API gateway tests passed: GET/PUT forwarding, query strings, cookies, Set-Cookie, redirects, and health status.");
  } finally {
    await close(main);
    await close(upstream);
    if (previousSiteUrl === undefined) delete process.env.KF_COMMISSIONER_SITE_URL;
    else process.env.KF_COMMISSIONER_SITE_URL = previousSiteUrl;
    if (previousApiUrl === undefined) delete process.env.KF_COMMISSIONER_API_URL;
    else process.env.KF_COMMISSIONER_API_URL = previousApiUrl;
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
