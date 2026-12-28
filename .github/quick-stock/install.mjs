import { readFileSync, writeFileSync, copyFileSync } from "node:fs";
import assert from "node:assert/strict";
assert.equal(
  process.env.GITHUB_REF,
  "refs/heads/codex/mobile-quickstock-fixture-cb875847",
);
assert.equal(process.env.GITHUB_WORKFLOW, "Quick Stock device QA");
const read = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
function patch(file, old, value) {
  const text = read(file);
  assert.equal(text.split(old).length, 2, "Unexpected context in " + file);
  writeFileSync(
    file,
    text.replace(old, () => value),
  );
}
const app = JSON.parse(read("app.json"));
app.expo.ios.bundleIdentifier =
  app.expo.android.package =
  app.expo.scheme =
    "com.posnic.mobile.quickstockqa";
app.expo.ios.buildNumber = "105115";
app.expo.android.versionCode = 133;
writeFileSync("app.json", JSON.stringify(app, null, 2) + "\n");
copyFileSync(
  ".github/quick-stock/fixture.ts.txt",
  "src/services/quickStockFixture.ts",
);
copyFileSync(
  ".github/quick-stock/check.ts.txt",
  "tests/e2e/quickStockFixture.spec.ts",
);
patch("src/data/training.ts", 'name: "Anbu Café"', 'name: "Quick Stock QA"');
patch(
  "src/data/training.ts",
  'branchName: "Main shop"',
  'branchName: "Simulated"',
);
patch(
  "src/data/training.ts",
  "permissions: {",
  "permissions: { quickStock: true, inventoryWrite: true,",
);
patch(
  "src/data/training.ts",
  "capabilities: {",
  "capabilities: { inventory: true,",
);
const menu =
  'shop.mode === "live" &&\n                    shop.capabilities.inventory &&';
patch(
  "src/App.tsx",
  menu,
  'shop.mode === "training" && shop.capabilities.inventory &&',
);
const start = 'if (!shop && screen !== "scanner" && screen !== "language")';
patch(
  "src/App.tsx",
  start,
  `if (!shop && screen !== "scanner" && screen !== "language" && !localSetup)
 return <>{heading("Quick Stock QA")}{help("Simulated stock only. Restart to reset. Menu → Inventory → Quick Stock.")}{button(t("trainingStart"),()=>void run(async()=>{await repo.startTraining();go("sell");}),false,false,"start-training")}</>;
 ${start}`,
);
const inv = "src/services/inventory.ts";
patch(
  inv,
  'import { z } from "zod";',
  'import { fixture } from "./quickStockFixture";\nimport { z } from "zod";',
);
patch(
  inv,
  'if (!shop.baseUrl || shop.mode !== "live") throw Error("serverUpgrade");',
  `if(shop.mode==="training" && shop.id==="training" && shop.branchId==="training-main" && shop.staffId==="training-cashier" && !shop.baseUrl){
 this.api=this.reader=new PosnicApi("https://quick-stock.invalid");
 return;
}
if (!shop.baseUrl || shop.mode !== "live") throw Error("serverUpgrade");`,
);
const req = "private async request(path: string, body?: unknown) {";
patch(
  inv,
  req,
  req + '\nif(this.shop.mode==="training")return fixture(path,body);',
);
patch(
  inv,
  'const path =\n      "/mobile/v1/inventory/items/"',
  'if(this.shop.mode==="training")throw Error("QA only supports Quick Stock.");\n const path =\n      "/mobile/v1/inventory/items/"',
);
const api = "src/services/api.ts";
patch(
  api,
  "// Public probes and sign-in omit this argument.",
  'if (this.base) throw Error("This QA package is local only.");\n    // Public probes and sign-in omit this argument.',
);
