import { test } from "node:test";
import assert from "node:assert/strict";
import { productPayload, emptyProduct } from "../src/domain/product";
import { receiptHtml, receiptStatus } from "../src/services/receipt";
import { receiptText } from "../src/services/receiptText";
import { designedReceipt } from "../src/services/designedReceipt";
import { trainingShop } from "../src/data/training";
import contract from "../src/vendor/receiptContract";
import { receiptDesigner } from "../src/vendor/receiptDesigner";
import type { Sale } from "../src/domain/types";
test("opening stock accepts explicit zero, supports weighed units and keeps MRP distinct", () => {
  const form = {
    ...emptyProduct(),
    name: "Milk",
    price: "65",
    mrp: "70",
    tracked: true,
    opening: "0",
  };
  assert.equal(productPayload(form).opening, 0);
  assert.equal(productPayload(form).mrp, 7000);
  assert.throws(() => productPayload({ ...form, opening: "1.25" }));
  assert.equal(
    productPayload({ ...form, weighed: true, opening: "1.25" }).opening,
    1250,
  );
  assert.equal(
    productPayload({ ...form, tracked: false, opening: "9" }).opening,
    null,
  );
});
test("downloaded receipt layouts retain store text, block order, barcode and escaped product names offline", () => {
  const engine = receiptDesigner(
    contract,
    { escapeHtml: (v: unknown) => String(v), local: { get: () => "" } },
    { rows: () => [] },
    (v: unknown) => String(v),
    () => "",
  );
  const design = engine.defaults({
    branch_name: "Shop",
    footer_print: "Custom footer",
    print_sale_notes: true,
    receipt_barcode: true,
  });
  const shop = {
    ...trainingShop,
    receiptProfile: {
      version: "v1",
      assetsComplete: true,
      data: {
        branch_name: "My supermarket",
        printing_address: "Market road",
        receipt_designs: design,
      },
    },
  };
  const sale: Sale = {
    id: "sale",
    shopId: shop.id,
    branchId: shop.branchId,
    staffId: shop.staffId,
    receipt: "S123",
    createdAt: "2026-10-18T10:00:00Z",
    currency: "INR",
    training: false,
    sync: "pending",
    cart: {
      id: "cart",
      createdAt: "2026-10-18T10:00:00Z",
      lines: [
        {
          id: "line",
          name: "Milk <script>bad</script>",
          quantity: 2,
          price: 6500,
          taxBps: 0,
          taxInclusive: true,
        },
      ],
    },
    total: 13000,
    tax: 0,
    payment: { method: "cash", received: 13000, change: 0 },
  };
  assert.throws(
    () =>
      designedReceipt(
        sale,
        { ...shop, mode: "live", receiptProfile: undefined },
        (k) => k,
      ),
    /receiptDesignMissing/,
  );
  assert.throws(
    () =>
      designedReceipt(
        sale,
        {
          ...shop,
          mode: "live",
          receiptProfile: { ...shop.receiptProfile, assetsComplete: false },
        },
        (k) => k,
      ),
    /receiptDesignAssets/,
  );
  const discounted = structuredClone(sale);
  const line = discounted.cart.lines[0]!;
  line.name = "Milk";
  line.unit = "bottle";
  line.details = { receiptNote: "Gift <bag>", staffNote: "PRIVATE948" };
  line.savings = { item: 100, sale: 200 };
  discounted.total = 12700;
  discounted.payment = { method: "cash", received: 12700, change: 0 };
  const fallback = receiptHtml(discounted, "Shop", (key) => key);
  assert.ok(
    fallback.includes("Milk × 2 bottle<br>Gift &lt;bag&gt;<br>discount −"),
    "quantity must follow the item, never its note or combined line discount",
  );
  assert.doesNotMatch(fallback, /PRIVATE948/);
  const zoned = {
    ...sale,
    timeZone: "Asia/Kolkata",
    createdAt: "2026-10-18T18:45:00Z",
  };
  const expected = new Date(zoned.createdAt).toLocaleString("en", {
    timeZone: zoned.timeZone,
  });
  for (const output of [
    receiptText(zoned, "Shop", "en", (k) => k),
    receiptHtml(zoned, "Shop", (k) => k),
    ...(["58", "80"] as const).map((width) =>
      designedReceipt(zoned, shop, (k) => k, "en", width)!,
    ),
  ])
    assert.ok(
      output.replace(/<[^>]*>/g, "").includes(expected),
      "reprints must preserve branch date and time",
    );
  const rejected: Sale = {
    ...sale,
    sync: "review",
    receiptWording: {
      locale: "en",
      values: { review: "Manager check", receipt: "Receipt" },
    },
  };
  const key = (k: string) => k;
  assert.equal(
    receiptStatus({ ...rejected, training: true }, key),
    "trainingReceipt",
  );
  assert.equal(receiptStatus({ ...sale, sync: "synced" }, key), "receipt");
  const outputs = [
    receiptText(rejected, "Shop", "en", key),
    receiptHtml(rejected, "Shop", key),
    ...(["58", "80"] as const).map((width) =>
      designedReceipt(rejected, shop, key, "en", width)!,
    ),
  ];
  for (const output of outputs) {
    assert.match(output, /Receipt · Manager check/);
    assert.doesNotMatch(output, /offlineReceipt/);
  }
  for (const format of ["58", "80"] as const) {
    const html = designedReceipt(sale, shop, (k) => k, "en", format)!;
    const annotated = structuredClone(sale);
    annotated.cart.details = {
      receiptNote: "Thanks <b>",
      staffNote: "PRIVATE948",
    };
    annotated.cart.lines[0]!.details = {
      receiptNote: "Gift <bag>",
      staffNote: "PRIVATE948",
    };
    const output = designedReceipt(annotated, shop, (k) => k, "en", format)!;
    assert.match(output, /Thanks &lt;b&gt;/);
    assert.match(output, /Gift &lt;bag&gt;/);
    assert.doesNotMatch(output, /PRIVATE948/);
    for (const rendered of [
      receiptText(annotated, "Shop", "en", key),
      receiptHtml(annotated, "Shop", key),
    ]) {
      assert.match(rendered, /Gift/);
      assert.match(rendered, /Thanks/);
      assert.doesNotMatch(rendered, /PRIVATE948/);
    }
    const tendered: Sale = {
      ...sale,
      payment: { method: "cash", received: 20000, change: 7000 },
      receiptWording: {
        locale: "en",
        values: { cashReceived: "Tendered", change: "Change due" },
      },
    };
    const withChange = designedReceipt(tendered, shop, (k) => k, "en", format)!;
    assert.match(withChange, />Tendered<\/span><span>[^<]*200\.00</);
    assert.match(withChange, />Change due<\/span><span>[^<]*70\.00</);
    assert.equal(withChange.match(/>Change due</g)?.length, 1);
    const hidden = structuredClone(design) as typeof design & {
      layouts: Record<
        "58" | "80",
        { blocks: { type: string; showPaymentMethod?: boolean }[] }
      >;
    };
    for (const block of hidden.layouts[format].blocks) {
      if (block.type === "totals") block.showPaymentMethod = false;
    }
    const privateShop = {
      ...shop,
      receiptProfile: {
        ...shop.receiptProfile,
        data: { ...shop.receiptProfile.data, receipt_designs: hidden },
      },
    };
    assert.doesNotMatch(
      designedReceipt(tendered, privateShop, (k) => k, "en", format)!,
      />Tendered<|>Change due</,
    );
    assert.doesNotMatch(html, />cashReceived<|>change</);
    const legacy = designedReceipt(
      sale,
      shop,
      (k) => (k === "quantity" ? "Quantity" : k),
      "en",
      format,
    )!;
    assert.match(legacy, />Qty<\/th>/);
    assert.match(legacy, /thead th.rd-number\{white-space:normal/);
    assert.match(html, /My supermarket/);
    assert.match(html, /Market road/);
    assert.match(html, /Custom footer/);
    assert.match(html, /Milk &lt;script&gt;bad/);
    assert.doesNotMatch(html, /<script>/);
    assert.match(html, /data:image\/svg\+xml/);
    assert.match(html, /offlineReceipt/);
    assert.ok(
      html.indexOf("rd-block-items") < html.lastIndexOf("Custom footer"),
    );
    sale.receiptWording = {
      locale: "en",
      values: { offlineReceipt: "Saved receipt", cash: "Saved cash" },
      sources: {
        Total: "Saved total",
        "Item name": "Saved item",
        Qty: "Menge",
      },
    };
    const reprint = designedReceipt(
      sale,
      shop,
      () => "New wording",
      "en",
      format,
    )!;
    assert.match(reprint, />Menge<\/th>/);
    assert.match(reprint, /Saved total/);
    assert.match(reprint, /Saved receipt/);
    assert.match(reprint, /Custom footer/);
    assert.match(reprint, /Milk &lt;script&gt;bad/);
    delete sale.receiptWording;
  }
});
