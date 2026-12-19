import http from "k6/http";
import ws from "k6/ws";
import { check, sleep } from "k6";
import { Rate, Trend } from "k6/metrics";

const BASE_URL = __ENV.BASE_URL || "http://127.0.0.1:5000";
const WS_URL = BASE_URL.replace(/^http/, "ws") + "/ws";
const PEAK_VUS = Number(__ENV.LOAD_VUS || 30);

const errorRate = new Rate("campusride_errors");
const wsConnectDuration = new Trend("campusride_ws_connect_ms");

export const options = {
  scenarios: {
    http_api_ramp: {
      executor: "ramping-vus",
      startVUs: 2,
      stages: [
        { duration: "5s", target: PEAK_VUS },
        { duration: "10s", target: PEAK_VUS },
        { duration: "5s", target: 0 },
      ],
      exec: "httpScenario",
    },
    ws_fanout_ramp: {
      executor: "ramping-vus",
      startVUs: 1,
      stages: [
        { duration: "5s", target: Math.max(5, Math.floor(PEAK_VUS / 2)) },
        { duration: "10s", target: Math.max(5, Math.floor(PEAK_VUS / 2)) },
        { duration: "5s", target: 0 },
      ],
      exec: "wsScenario",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.02"],
    http_req_duration: ["p(95)<500", "p(99)<1200"],
    campusride_errors: ["rate<0.02"],
  },
};

export function setup() {
  const email = `k6_load_${Date.now()}@campus.edu`;
  const password = "strongpassword123";
  const regRes = http.post(
    `${BASE_URL}/api/auth/register`,
    JSON.stringify({
      email,
      password,
      fullName: "K6 Load Tester",
      academicYear: "Senior",
      gender: "Prefer not to say",
      major: "Engineering",
    }),
    { headers: { "Content-Type": "application/json" } }
  );

  let token = "";
  if (regRes.status === 201) {
    token = regRes.json("token");
  }
  return { email, password, token };
}

export function httpScenario(data) {
  const health = http.get(`${BASE_URL}/readyz`);
  const rides = http.get(`${BASE_URL}/api/rides?page=1&limit=10`);
  const me = http.get(`${BASE_URL}/api/auth/me`, {
    headers: { Authorization: `Bearer ${data.token}` },
  });

  const ok =
    check(health, { "readyz 200": (r) => r.status === 200 }) &&
    check(rides, { "rides search 200": (r) => r.status === 200 }) &&
    check(me, { "auth me 200": (r) => r.status === 200 });

  errorRate.add(!ok);
  sleep(0.2);
}

export function wsScenario(data) {
  if (!data.token) return;
  const ticketRes = http.post(`${BASE_URL}/api/auth/ws-ticket`, null, {
    headers: { Authorization: `Bearer ${data.token}` },
  });
  if (ticketRes.status !== 201 && ticketRes.status !== 200) {
    errorRate.add(1);
    return;
  }
  const ticket = ticketRes.json("ticket");
  const start = Date.now();
  const res = ws.connect(`${WS_URL}?ticket=${encodeURIComponent(ticket)}`, {}, function (socket) {
    wsConnectDuration.add(Date.now() - start);
    socket.on("open", function () {
      socket.send(JSON.stringify({ type: "ping" }));
    });
    socket.on("message", function (msg) {
      if (msg.includes("pong")) {
        socket.close();
      }
    });
    socket.setTimeout(function () {
      socket.close();
    }, 1000);
  });

  const ok = check(res, { "ws status 101": (r) => r && r.status === 101 });
  errorRate.add(!ok);
  sleep(0.3);
}
