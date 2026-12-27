import { test } from "node:test";
import assert from "node:assert/strict";
import { expo } from "../app.json";

test("both iOS camera plugins explain scanning and label capture consistently", () => {
  const plugins = new Map(
    expo.plugins.flatMap((entry) =>
      Array.isArray(entry) ? [[entry[0], entry[1]] as const] : [],
    ),
  );
  const camera = plugins.get("expo-camera");
  const picker = plugins.get("expo-image-picker");
  assert.ok(
    camera && typeof camera === "object" && "cameraPermission" in camera,
  );
  assert.ok(
    picker && typeof picker === "object" && "cameraPermission" in picker,
  );
  assert.equal(camera.cameraPermission, picker.cameraPermission);
  assert.match(camera.cameraPermission, /barcode/i);
  assert.match(camera.cameraPermission, /label/i);
  assert.doesNotMatch(camera.cameraPermission, /order/i);
  assert.ok("photosPermission" in picker);
  assert.doesNotMatch(picker.photosPermission, /order/i);
});
