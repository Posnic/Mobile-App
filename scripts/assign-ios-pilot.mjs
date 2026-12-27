import { appendFileSync } from "node:fs";
import { createPrivateKey, sign } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const app = "6818860892";
const pilot = "Posnic POS Pilot";
const number = process.env.PILOT_BUILD;
if (!/^\d{6,12}$/.test(number || "")) throw Error("Invalid pilot build number");

const key = createPrivateKey(process.env.ASC_API_KEY_P8);
const encode = (object) =>
  Buffer.from(JSON.stringify(object)).toString("base64url");
async function request(path, body, method = body ? "POST" : "GET") {
  const now = Math.floor(Date.now() / 1000);
  const header = encode({
    alg: "ES256",
    kid: process.env.ASC_API_KEY_ID,
    typ: "JWT",
  });
  const payload = encode({
    iss: process.env.ASC_API_ISSUER,
    iat: now,
    exp: now + 300,
    aud: "appstoreconnect-v1",
  });
  const input = header + "." + payload;
  const signature = sign("sha256", Buffer.from(input), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  const response = await fetch(
    "https://api.appstoreconnect.apple.com/v1/" + path,
    {
      method,
      redirect: "error",
      headers: {
        authorization:
          "Bearer " + input + "." + signature.toString("base64url"),
        "content-type": "application/json",
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    },
  );
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw Error(
      "Apple returned " +
        response.status +
        ": " +
        (error.errors || []).map((e) => e.code + " " + e.detail).join("; "),
    );
  }
  return response.status === 204 ? null : response.json();
}

const groups = await request(
  "betaGroups?" +
    new URLSearchParams({
      "filter[app]": app,
      "filter[name]": pilot,
      "fields[betaGroups]": "name,isInternalGroup,publicLinkEnabled,publicLink",
      limit: "200",
    }),
);
const matches = groups.data.filter((g) => g.attributes.name === pilot);
const target = matches.length === 1 ? matches[0] : undefined;
const attributes = target?.attributes;
const group = target?.id;
console.log(
  "Pilot metadata",
  JSON.stringify({
    matches: matches.length,
    internal: attributes?.isInternalGroup ?? null,
    publicLinkEnabled: attributes?.publicLinkEnabled ?? null,
    hasPublicLink: Boolean(attributes?.publicLink),
  }),
);
function requireInternalPilot() {
  if (
    !group ||
    attributes?.isInternalGroup !== true ||
    (attributes.publicLinkEnabled !== false &&
      attributes.publicLinkEnabled != null) ||
    attributes.publicLink != null
  )
    throw Error(
      "Expected one internal pilot group without a public invitation link",
    );
}
let build;
for (let attempt = 0; attempt < 40; attempt++) {
  const list = await request(
    "builds?" +
      new URLSearchParams({
        "filter[app]": app,
        "filter[version]": number,
        include: "preReleaseVersion",
      }),
  );
  if (list.data.length > 1)
    throw Error("Build number is ambiguous in this app");
  const row = list.data[0];
  if (row) {
    const release = list.included?.find(
      (r) =>
        r.id === row.relationships.preReleaseVersion.data.id &&
        r.type === "preReleaseVersions",
    );
    if (
      release?.attributes.platform !== "IOS" ||
      row.attributes.version !== number ||
      row.attributes.expired
    )
      throw Error("Unexpected build platform, number or expiry");
    const state = row.attributes.processingState;
    if (state === "VALID") {
      build = row.id;
      break;
    }
    if (state !== "PROCESSING") throw Error("Apple processing state: " + state);
  }
  console.log("Awaiting Apple processing for build", number);
  await delay(45000);
}
if (!build) throw Error("Apple processing is still pending");
async function assigned(groupId = group) {
  let path =
    "betaGroups/" + groupId + "/builds?limit=200&fields[builds]=version";
  while (path) {
    const page = await request(path);
    if (page.data.some((row) => row.id === build)) return true;
    if (!page.links?.next) return false;
    const next = new URL(page.links.next);
    if (
      next.origin !== "https://api.appstoreconnect.apple.com" ||
      next.pathname !== "/v1/betaGroups/" + groupId + "/builds"
    )
      throw Error("Unexpected Apple pagination URL");
    path = next.pathname.slice(4) + next.search;
  }
  return false;
}
let initial = await request("builds/" + build + "/buildBetaDetail");
const stateField = "internalBuildState";
console.log(
  "Apple testing states for build",
  number,
  initial.data.attributes.internalBuildState,
  initial.data.attributes.externalBuildState,
);
// Only the reviewed pair has identical native encryption code, dependency
// locks and configuration. Other builds still require independent review.
async function carryForwardPilotSetting() {
  requireInternalPilot();
  if (number !== "105101" || process.env.EXISTING_BUILD !== number) return;
  const previous = "105001";
  const rows = await request(
    "builds?" +
      new URLSearchParams({
        "filter[app]": app,
        "filter[version]": previous + "," + number,
        include: "preReleaseVersion",
      }),
  );
  const pick = (version) => {
    const found = rows.data.filter(
      (item) => item.attributes.version === version,
    );
    if (found.length !== 1) throw Error("Expected a unique pilot version");
    const row = found[0];
    const release = rows.included?.find(
      (item) =>
        item.type === "preReleaseVersions" &&
        item.id === row.relationships.preReleaseVersion.data.id,
    );
    if (
      release?.attributes.platform !== "IOS" ||
      release.attributes.version !== "0.3.0" ||
      row.attributes.processingState !== "VALID" ||
      row.attributes.expired !== false
    )
      throw Error("Unverified iOS pilot version");
    return row;
  };
  const source = pick(previous),
    target = pick(number);
  if (
    source.attributes.usesNonExemptEncryption !== false ||
    target.id !== build ||
    target.attributes.usesNonExemptEncryption != null ||
    source.relationships.preReleaseVersion.data.id !==
      target.relationships.preReleaseVersion.data.id
  )
    throw Error("Encryption metadata needs review");
  const result = await request(
    "builds/" + build,
    {
      data: {
        type: "builds",
        id: build,
        attributes: {
          usesNonExemptEncryption: source.attributes.usesNonExemptEncryption,
        },
      },
    },
    "PATCH",
  );
  if (
    result?.data?.id !== build ||
    result.data.attributes.usesNonExemptEncryption !== false
  )
    throw Error("Could not verify updated encryption metadata");
  console.log(
    "Verified unchanged encryption setting from build",
    previous,
    "on",
    number,
  );
}
if (initial.data.attributes[stateField] === "MISSING_EXPORT_COMPLIANCE") {
  await carryForwardPilotSetting();
  initial = await request("builds/" + build + "/buildBetaDetail");
  console.log(
    "Updated internal testing state",
    initial.data.attributes.internalBuildState,
  );
}
if (initial.data.attributes[stateField] === "MISSING_EXPORT_COMPLIANCE")
  throw Error(
    `Build ${number} is waiting for an export compliance declaration in App Store Connect. After the account manager completes it, rerun with existing_build=${number}.`,
  );
requireInternalPilot();
if (!(await assigned()))
  await request("betaGroups/" + group + "/relationships/builds", {
    data: [{ type: "builds", id: build }],
  });
if (!(await assigned()))
  throw Error("Pilot group assignment could not be verified");
const detail = await request("builds/" + build + "/buildBetaDetail");
console.log(
  "Verified build",
  number,
  "in",
  pilot,
  "with state",
  detail.data.attributes[stateField],
);

// Never distribute to external testers automatically. Verify their separate group.
const clientName = "Posnic POS Client Testing";
const clients = await request(
  "betaGroups?" +
    new URLSearchParams({
      "filter[app]": app,
      "filter[name]": clientName,
      limit: "200",
    }),
);
const external = clients.data.filter(
  (g) =>
    g.attributes.name === clientName && g.attributes.isInternalGroup === false,
);
const linked = external.length === 1 && (await assigned(external[0].id));
const state = detail.data.attributes.externalBuildState;
const ready = linked && state === "IN_BETA_TESTING";
const summary = [
  "### TestFlight build " + number,
  "- " + pilot + " � " + detail.data.attributes[stateField],
  "- " + clientName + " � " + (linked ? "assigned" : "assignment unverified"),
  "- External status � " + state,
  ready
    ? "Available to the client group. Installation is unconfirmed."
    : "Do not request a client update. Check external group assignment and Beta App Review.",
].join("\n");
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
if (!ready) {
  const warning = "Build " + number + " is not verified for client testing.";
  if (process.env.REQUIRE_CLIENT === "true") throw Error(warning);
  console.warn("::warning::" + warning);
}
