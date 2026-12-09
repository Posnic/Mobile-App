import type { CsvKind } from "./assistCsv";
import { z } from "zod";
import { Platform } from "react-native";
import { ApiError, PosnicApi } from "./api";
import { vault } from "../platform/vault";

const id = z.string().regex(/^[a-f\d]{24}$/i);
const printState = z.enum([
  "queued",
  "printing",
  "done",
  "failed",
  "needs_attention",
]);
const kotLookup = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("floor") }),
  z.object({ kind: z.literal("oldest") }),
  z.object({ kind: z.literal("takeaway") }),
  z.object({
    kind: z.literal("table"),
    table: z.string().regex(/^[\p{L}\p{M}\p{N}_ -]{1,120}$/u),
  }),
]);
export type KotLookup = z.infer<typeof kotLookup>;
const turn = z.object({
  receipt_context: id.optional(),
  receipt_print: z
    .object({
      id,
      number: z.string(),
      auto: z.boolean(),
      requestId: id.optional(),
    })
    .optional(),
  kot_lookup: kotLookup.optional(),
  answer: z.string().min(1),
  itemId: id.nullish(),
  taxId: id.nullish(),
  conversation_id: id.optional(),
  exchange_id: z.string().uuid().optional(),
  cash_review: id.optional(),
  kitchen_review: id.optional(),
  proposal: id.optional(),
  sale_review: z.string().min(1).max(16384).optional(),
  setting_review: z
    .discriminatedUnion("route", [
      z.object({
        route: z.literal("receipt-footer"),
        payload: z.object({ footer: z.string().min(1).max(120) }),
      }),
      z.object({
        route: z.literal("response-language"),
        payload: z.object({
          language: z.string().regex(/^(?:auto|[a-z]{2})$/),
        }),
      }),
    ])
    .optional(),
  cloud_offer: z.enum(["signup", "renew"]).optional(),
});
export type AssistTurn = z.infer<typeof turn>;
const decimal = z.union([
  z.number().finite(),
  z
    .string()
    .regex(/^-?\d+(\.\d+)?$/)
    .transform(Number),
]);
const optionalItemNumber = decimal.nullish().catch(undefined);
const taxDetails = z.object({
  _id: id,
  name: z.string(),
  rate: decimal,
  branch_name: z.string().nullish(),
});
export type AssistTax = z.infer<typeof taxDetails>;
const itemDetails = z.object({
  _id: id,
  name: z.string(),
  itemid: z.union([z.string(), z.number()]).nullish(),
  selling_price: optionalItemNumber,
  available_quantity: optionalItemNumber,
  tax: optionalItemNumber,
});
export type AssistItem = z.infer<typeof itemDetails>;
export const mode = z.enum(["read", "ask", "auto"]);
export type AssistMode = z.infer<typeof mode>;
const access = z.object({
  cloud: z.boolean(),
  state: z.enum(["active", "community", "expired", "unknown"]).optional(),
  voice: z.boolean().optional(),
  mode,
  restaurant: z.boolean().optional(),
});
export type AssistAccess = z.infer<typeof access>;
const historyPage = z.object({
  chats: z.array(z.object({ id, title: z.string() })),
  next: id.nullable(),
});
export type HistoryPage = z.infer<typeof historyPage>;
const savedMessage = z.object({
  role: z.enum(["user", "assistant"]),
  payload: z.object({
    itemId: id.nullish(),
    taxId: id.nullish(),
    receipt_context: id.optional(),
    cloud_offer: z.enum(["signup", "renew"]).optional(),
    kot_lookup: kotLookup.optional(),
    question: z.string().optional(),
    answer: z.string().optional(),
    exchange_id: z.string().uuid().optional(),
    feedback_state: z
      .enum(["helpful", "not_helpful", "unrated", "unavailable"])
      .optional(),
  }),
});
export type SavedMessage = z.infer<typeof savedMessage>;

export class MobileAssist {
  constructor(
    private api: PosnicApi,
    private tokenForServer = async (server: string) => {
      const active = await vault.account();
      return active?.server === server ? active.token : null;
    },
  ) {}
  private async request(
    path: string,
    body?: unknown,
    method?: "PUT" | "PATCH" | "DELETE",
  ) {
    const token = await this.tokenForServer(this.api.base);
    if (!token) throw new ApiError("signInFailed", 401);
    return this.api.request("/ask-posnic" + path, body, token, method);
  }
  async access() {
    return z.object({ data: access }).parse(await this.request("/access")).data;
  }
  async dictate(pcm: string) {
    const result = await this.request("/dictate", { pcm });
    return z
      .object({ data: z.object({ text: z.string().max(8000) }) })
      .parse(result).data.text;
  }
  async history(before?: string, question?: string) {
    const params = [];
    if (before) params.push("before=" + id.parse(before));
    if (question?.trim())
      params.push("q=" + encodeURIComponent(question.trim()));
    const cursor = params.length ? "?" + params.join("&") : "";
    return z
      .object({ data: historyPage })
      .parse(await this.request("/history/manage" + cursor)).data;
  }
  async removeChat(chatId: string) {
    await this.request("/history/" + id.parse(chatId), undefined, "DELETE");
  }
  async messages(chatId: string) {
    const row = z
      .object({ data: z.object({ _id: id, messages: z.array(savedMessage) }) })
      .parse(await this.request("/history/" + id.parse(chatId))).data;
    if (row._id !== chatId) throw new ApiError("invalidServer");
    return row.messages;
  }
  async setMode(value: AssistMode) {
    return z
      .object({ data: z.object({ mode }) })
      .parse(await this.request("/access", { mode: value }, "PUT")).data.mode;
  }
  async ask(
    question: string,
    locale: string,
    conversation?: string,
    localPdf = false,
    receiptContext?: string,
  ) {
    return z.object({ data: turn }).parse(
      await this.request("/ask", {
        question,
        conversation_id: conversation,
        receipt_context: receiptContext,
        client: {
          surface: "mobile",
          platform: Platform.OS,
          ...(Platform.OS === "android" || Platform.OS === "ios"
            ? { platformVersion: String(Platform.Version) }
            : {}),
          local_pdf: localPdf,
          local_xlsx: true,
          locale,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      }),
    ).data;
  }
  async printReceipt(
    receipt: NonNullable<AssistTurn["receipt_print"]>,
    confirmed: boolean,
  ) {
    if (!receipt.requestId) throw new ApiError("invalidServer");
    const data = z
      .object({
        data: z.object({
          id,
          confirmationRequired: z.boolean(),
          status: printState.optional(),
        }),
      })
      .parse(
        await this.request("/receipts/" + id.parse(receipt.id) + "/print", {
          destination: "till",
          requestId: id.parse(receipt.requestId),
          confirmed,
        }),
      ).data;
    if (data.id !== receipt.id || (!data.confirmationRequired && !data.status))
      throw new ApiError("invalidServer");
    return data.status;
  }
  async printStatus(receipt: NonNullable<AssistTurn["receipt_print"]>) {
    const path =
      "/receipts/" +
      id.parse(receipt.id) +
      "/print/" +
      id.parse(receipt.requestId);
    const { data } = z
      .object({ data: z.object({ id, status: printState }) })
      .parse(await this.request(path));
    if (data.id !== receipt.id) throw new ApiError("invalidServer");
    return data.status;
  }
  async confirm(reply: AssistTurn) {
    const checked = turn.parse(reply);
    let path: string;
    let body = {};
    let method: "PATCH" | undefined;
    if (checked.cash_review)
      path = "/cash-sales/" + checked.cash_review + "/confirm";
    else if (checked.proposal)
      path = "/reviews/" + checked.proposal + "/confirm";
    else if (checked.sale_review) {
      path = "/actions/confirm";
      body = { token: checked.sale_review };
    } else if (checked.setting_review) {
      path = "/" + checked.setting_review.route;
      body = checked.setting_review.payload;
      method = "PATCH";
    } else throw new Error("invalidServer");
    return z
      .object({
        data: z.object({
          answer: z.string().optional(),
          itemId: id.nullish(),
          taxId: id.nullish(),
          sales_id: id.optional(),
          sale_number: z.union([z.string(), z.number()]).optional(),
          output: z
            .object({
              quotation: z
                .object({ quote_id: z.union([z.string(), z.number()]) })
                .optional(),
              purchase_orders: z
                .array(z.object({ po_id: z.union([z.string(), z.number()]) }))
                .optional(),
            })
            .optional(),
        }),
      })
      .parse(await this.request(path, body, method)).data;
  }
  async tax(idToRead: string) {
    const tax = z
      .object({ data: taxDetails })
      .parse(await this.request("/tax-rates/" + id.parse(idToRead))).data;
    if (tax._id !== idToRead) throw new ApiError("invalidServer");
    return tax;
  }
  async item(idToRead: string) {
    const item = z
      .object({ data: itemDetails })
      .parse(await this.request("/catalog/" + id.parse(idToRead))).data;
    if (item._id !== idToRead) throw new ApiError("invalidServer");
    return item;
  }
  async previewCsv(kind: CsvKind, data: string, rowNumbers?: number[]) {
    return z
      .object({
        data: z.object({
          review: id,
          kind: z.literal(kind),
          answer: z.string(),
        }),
      })
      .parse(
        await this.request("/files/preview", {
          extension: "csv",
          data,
          rowNumbers,
        }),
      ).data;
  }
  async previewCashLines(lines: string) {
    return z
      .object({
        data: z.object({ answer: z.string().min(1), cash_review: id }),
      })
      .parse(await this.request("/cash-sales/preview", { lines_text: lines }))
      .data;
  }
  async reviewKitchenLines(lines: string) {
    const row = z.object({
      item_name: z.string().min(1),
      qty: z.number().positive(),
    });
    return z
      .object({ data: z.object({ lines: z.array(row).min(1).max(30) }) })
      .parse(
        await this.request("/restaurant/review-lines", { lines_text: lines }),
      ).data.lines;
  }
  async kitchenTables() {
    return z
      .object({
        data: z.object({
          tables: z.array(z.object({ id, name: z.string().min(1) })),
        }),
      })
      .parse(await this.request("/restaurant/tables")).data.tables;
  }
  async prepareKitchenTicket(destination: string, lines: string) {
    return z
      .object({
        data: z.object({
          review: id,
          destination: z.string(),
          table: z.string(),
          lines: z
            .array(
              z.object({ item_name: z.string(), qty: z.number().positive() }),
            )
            .min(1),
        }),
      })
      .parse(
        await this.request("/restaurant/tickets/preview", {
          destination,
          lines_text: lines,
        }),
      ).data;
  }
  async sendKitchenTicket(review: string) {
    return z
      .object({ data: z.object({ sale_id: id, sales_id: z.string() }) })
      .parse(
        await this.request(
          "/restaurant/tickets/" + id.parse(review) + "/confirm",
          {},
        ),
      ).data;
  }
  async previewDocumentDraft(
    type: "purchase_order" | "sale_draft",
    lines: string,
  ) {
    const result = z
      .object({
        data: z.object({
          token: z.string().min(1).max(16384),
          payload: z.unknown(),
        }),
      })
      .parse(
        await this.request("/actions/draft", {
          type,
          payload: { source: "document", lines_text: lines },
        }),
      ).data;
    if (type === "purchase_order") {
      const line = z.object({
        item_name: z.string(),
        qty_ordered: decimal,
        unit_cost: decimal,
      });
      const { orders } = z
        .object({
          orders: z
            .array(
              z.object({
                supplier_name: z.string(),
                items: z.array(line).min(1),
              }),
            )
            .min(1),
        })
        .parse(result.payload);
      return {
        token: result.token,
        groups: orders.map((order) => ({
          name: order.supplier_name,
          lines: order.items.map(
            (row) =>
              row.qty_ordered + " × " + row.item_name + " @ " + row.unit_cost,
          ),
          total:
            order.items.reduce(
              (sum, row) =>
                sum + Math.round(row.qty_ordered * row.unit_cost * 100),
              0,
            ) / 100,
        })),
      };
    }
    const quote = z
      .object({
        total: decimal,
        lines: z
          .array(
            z.object({
              qty: decimal,
              item_name: z.string(),
              unit_price: decimal,
            }),
          )
          .min(1),
      })
      .parse(result.payload);
    return {
      token: result.token,
      groups: [
        {
          name: "",
          lines: quote.lines.map(
            (row) => row.qty + " × " + row.item_name + " @ " + row.unit_price,
          ),
          total: quote.total,
        },
      ],
    };
  }
  async previewItemPhoto(target: string, data: string) {
    return z
      .object({
        data: z.object({
          kind: z.literal("photo"),
          review: id,
          answer: z.string(),
        }),
      })
      .parse(
        await this.request("/files/preview", {
          extension: "png",
          target,
          data,
        }),
      ).data;
  }
  async applyFile(review: string) {
    return z
      .object({ data: z.object({ answer: z.string() }) })
      .parse(await this.request("/files/" + id.parse(review) + "/confirm", {}))
      .data.answer;
  }
  async support(
    email: string,
    detail: string,
    conversation: string | undefined,
    exchange: string | undefined,
    lines: string[],
  ) {
    const text = lines.join("\n") || "No messages in the current chat.";
    const transcript =
      text.length > 80000
        ? "[Most recent part of the displayed conversation]\n" +
          text.slice(-79920)
        : text;
    return z.object({ data: z.object({ reference: z.string().min(1) }) }).parse(
      await this.request("/support", {
        email: email.trim(),
        detail: detail.trim(),
        conversation_id: conversation,
        exchange_id: exchange,
        transcript,
      }),
    ).data.reference;
  }
  async rate(exchange: string, helpful: boolean, note = "") {
    const response = await this.request(
      "/exchanges/" + z.string().uuid().parse(exchange) + "/rating",
      {
        rating: helpful ? "helpful" : "not_helpful",
        note: helpful ? "" : note.trim(),
      },
    );
    return (
      z
        .object({
          data: z.object({ rating: z.enum(["helpful", "not_helpful"]) }),
        })
        .parse(response).data.rating === "helpful"
    );
  }
}
