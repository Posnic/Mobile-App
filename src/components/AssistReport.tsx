import React, { useRef, useState } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  AccessibilityInfo,
  Platform,
  useWindowDimensions,
} from "react-native";
import {
  reportCalendar,
  weekdayBreakdown,
  reportTimeline,
  salesPeriod,
  forecastBasis,
  reportScatter,
  reportComposition,
  unverifiedShares,
  barScale,
  comparisonScale,
  profitSteps,
  matchingRows,
  reportCsv,
  reportValue,
  type ReportView,
} from "../services/assistReport";

import { exportReport } from "../platform/exportReport";
import Svg, { Circle, Path, Line } from "react-native-svg";

const colors = [
  "#236cc7",
  "#138466",
  "#c96319",
  "#8753ae",
  "#96721b",
  "#147d90",
  "#b44662",
  "#657887",
];
type Props = {
  outletZone?: string;
  rankingCount?: number;
  beginExport?: () =>
    { authorize(): Promise<boolean>; release(): void } | undefined;
  refreshReport?: { run: () => void; disabled: boolean };
  authorizeCsv?: (() => Promise<void>) | null;
  fullCatalog?: boolean;
  checkedCsv?: (() => Promise<string>) | null;
  revealRow?: (y: number) => void;
  rowAction?: (view: ReportView, index: number) => React.ReactNode;
  reviewFilter?: { value: string; change: (query: string) => void };
  presentation?: ReportView;
  presentations?: ReportView[];
  p: Record<
    | "accent"
    | "ink"
    | "paper"
    | "soft"
    | "muted"
    | "line"
    | "danger"
    | "onAccent",
    string
  >;
  t: (key: string) => string;
};

export function AssistReport({
  outletZone,
  rankingCount,
  authorizeCsv,
  fullCatalog,
  checkedCsv,
  refreshReport,
  beginExport,
  reviewFilter,
  revealRow,
  presentation,
  presentations,
  p,
  t,
  rowAction,
}: Props) {
  const reportTop = useRef(0);
  const [index, setIndex] = useState(0);
  const breakdown = React.useMemo(
    () => presentation && weekdayBreakdown(presentation, t),
    [presentation, t],
  );
  const views =
    presentations ??
    (presentation
      ? breakdown
        ? [presentation, breakdown]
        : [presentation]
      : []);
  const current = views[index] ?? views[0];
  if (!current) return null;
  return (
    <View
      testID="assist-report"
      onLayout={(e) => {
        reportTop.current = e.nativeEvent.layout.y;
      }}
      style={{
        backgroundColor: p.paper,
        borderColor: p.line,
        borderWidth: 1,
        borderRadius: 14,
        padding: 12,
        gap: 12,
      }}
    >
      {views.length > 1 && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {views.map((v, i) => (
            <Pressable
              key={i}
              testID={"report-view-" + i}
              accessibilityRole="button"
              accessibilityState={{ selected: i === index }}
              {...(Platform.OS === "web"
                ? { "aria-pressed": i === index }
                : {})}
              onPress={() => setIndex(i)}
              style={{
                minHeight: 44,
                justifyContent: "center",
                paddingHorizontal: 10,
                borderRadius: 10,
                maxWidth: "100%",
                backgroundColor: i === index ? p.accent : p.soft,
              }}
            >
              <Text
                style={{
                  color: i === index ? p.onAccent : p.ink,
                  fontWeight: "600",
                }}
              >
                {v.title}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      <ReportBody
        outletZone={outletZone}
        rankingCount={rankingCount}
        beginExport={beginExport}
        refreshReport={refreshReport}
        authorizeCsv={authorizeCsv}
        fullCatalog={fullCatalog}
        checkedCsv={checkedCsv}
        presentations={presentations}
        key={index}
        reviewFilter={reviewFilter}
        revealRow={(y) => revealRow?.(reportTop.current + y)}
        rowAction={rowAction}
        view={current}
        p={p}
        t={t}
      />
    </View>
  );
}

type TrendSelection = NonNullable<
  ReturnType<NonNullable<ReturnType<typeof reportTimeline>>["inspect"]>
>;

function Timeline({
  v,
  series,
  scatter,
  selected,
  setSelected,
  p,
  t,
}: {
  v: ReportView;
  series: NonNullable<ReturnType<typeof reportTimeline>>;
  scatter: ReturnType<typeof reportScatter>;
  selected: TrendSelection;
  setSelected: (index: TrendSelection) => void;
  p: Props["p"];
  t: Props["t"];
}) {
  const { points, column, max, min, zero } = series;
  const [width, setWidth] = useState(0);
  const gap = typeof selected === "number" ? null : selected;
  const ix =
    typeof selected === "number" ? Math.min(selected, points.length - 1) : -1;
  const point = points[ix];
  const forecast = v.projection;
  const [explain, setExplain] = useState(false);
  const basis = explain && forecast ? forecastBasis(v, ix) : null;
  const future = !!forecast && ix === points.length - 1;
  const value = (n: number) => reportValue(v, column, n, t("unavailable"));
  const x = (n: number) => 8 + n * (width - 16);
  const [side, setSide] = useState(false);
  const { height: screenHeight } = useWindowDimensions();
  const period = salesPeriod(v, ix);
  // Keep the scale beside the plot on short screens so the selected
  // point and navigation remain visible above the message composer.
  const compactTrend =
    screenHeight < 610 && (!!salesPeriod(v, 0) || (!scatter && !forecast));
  const height = compactTrend
    ? side
      ? 60
      : 104
    : side
      ? screenHeight < 420
        ? 72
        : 102
      : scatter
        ? 112
        : screenHeight < 610
          ? 114
          : 138;
  const overlaps =
    scatter && point
      ? points.filter((dot) => dot.x === point.x && dot.y === point.y)
      : [];
  const y = (n: number) => 8 + n * (height - 16);
  const choose = (position: number, vertical: number, tap = false) => {
    if (scatter) {
      const hit = scatter.pick(
        position - 8,
        vertical - 8,
        width - 16,
        height - 16,
        tap ? ix : undefined,
      );
      // A touch can generate a mouse move at the same coordinates. Keep the
      // chosen period until another tap cycles the coincident points.
      if (
        hit !== null &&
        (tap || point?.x !== points[hit]!.x || point?.y !== points[hit]!.y)
      )
        setSelected(hit);
      return;
    }
    if (!Number.isFinite(position) || width <= 16) return;
    const positionOnAxis = series.inspect((position - 8) / (width - 16));
    if (positionOnAxis !== null) setSelected(positionOnAxis);
  };
  // Traverse actual time slots, including omissions. Scatter observations
  // can overlap, so use their source order instead of their x coordinates.
  const limit = scatter ? points.length - 1 : series.span;
  const cursor = scatter
    ? Math.max(ix, 0)
    : Math.round((gap?.x ?? point!.x) * limit);
  const missing = forecast ? t("assistSkippedMonth") : t("unavailable");
  const reading = gap
    ? gap.label + " · " + missing
    : [
        future ? t("assistForecast") : v.columns[column],
        point!.label,
        v.currency,
        value(point!.value),
        ...(period ? [v.columns[3], period] : []),
        ...(scatter
          ? [v.columns[scatter.xColumn], v.rows[ix]?.[scatter.xColumn]]
          : period
            ? [v.columns[2], v.rows[ix]?.[2]]
            : []),
        ...(future && forecast
          ? [t("assistHistoryRange"), forecast.low + " – " + forecast.high]
          : []),
      ]
        .filter((part) => part != null && part !== "")
        .join(" · ");
  const move = (offset: number) => {
    if (offset < 0 || offset > limit) return;
    const target = scatter ? offset : series.inspect(offset / limit);
    if (target !== null) setSelected(target);
  };
  const plotAccess =
    Platform.OS === "web"
      ? {
          role: "slider" as const,
          tabIndex: 0 as const,
          "aria-valuemin": 0,
          "aria-valuemax": limit,
          "aria-valuenow": cursor,
          "aria-valuetext": reading,
          onKeyDown: (event: { key: string; preventDefault(): void }) => {
            switch (event.key) {
              case "Home":
                move(0);
                break;
              case "End":
                move(limit);
                break;
              case "ArrowRight":
              case "ArrowUp":
                move(cursor + 1);
                break;
              case "ArrowLeft":
              case "ArrowDown":
                move(cursor - 1);
                break;
              default:
                return;
            }
            event.preventDefault();
          },
        }
      : {
          accessibilityRole: "adjustable" as const,
          accessibilityValue: {
            min: 0,
            max: limit,
            now: cursor,
            text: reading,
          },
          accessibilityActions: [{ name: "increment" }, { name: "decrement" }],
          onAccessibilityAction: (event: {
            nativeEvent: { actionName: string };
          }) => {
            if (event.nativeEvent.actionName === "increment") move(cursor + 1);
            if (event.nativeEvent.actionName === "decrement") move(cursor - 1);
          },
        };
  const nav = (step: number) => {
    const target = gap ? gap.next + Math.min(0, step) : ix + step;
    const disabled = target < 0 || target >= points.length;
    const label = t(step < 0 ? "previous" : "next");
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled}
        testID={step < 0 ? "trend-back" : "trend-forward"}
        onPress={() => setSelected(target)}
        style={{
          width: 44,
          height: 44,
          borderRadius: 10,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 1,
          borderColor: p.line,
        }}
      >
        <Text style={{ fontSize: 24, color: disabled ? p.muted : p.accent }}>
          {step < 0 ? "‹" : "›"}
        </Text>
      </Pressable>
    );
  };
  const muted = { color: p.muted, fontSize: 12 };
  const heading = (
    <Text style={{ color: p.ink, fontWeight: "600" }}>
      {forecast
        ? `● ${v.columns[column]}   ◆ ${t("assistForecast")}`
        : v.columns[column]}
    </Text>
  );
  const wideBasis = side && screenHeight < 420;
  return (
    <>
      {" "}
      {side && compactTrend && heading}
      <View
        testID="report-timeline"
        onLayout={(e) => setSide(e.nativeEvent.layout.width >= 500)}
        style={{ flexDirection: side ? "row" : "column", gap: side ? 16 : 5 }}
      >
        <View style={side ? { flex: 1 } : { gap: compactTrend ? 2 : 5 }}>
          {!side && heading}
          <View
            style={
              compactTrend
                ? { flexDirection: "row", gap: 6, direction: "ltr" }
                : undefined
            }
          >
            {compactTrend ? (
              <View
                style={{
                  height,
                  justifyContent: "space-between",
                  maxWidth: "35%",
                }}
              >
                <Text style={muted}>{value(max)}</Text>
                <Text style={muted}>{value(min)}</Text>
              </View>
            ) : (
              <Text style={muted}>{value(max)}</Text>
            )}
            <View
              style={compactTrend ? { flex: 1 } : side ? undefined : { gap: 5 }}
            >
              <Pressable
                testID="trend-plot"
                accessible
                focusable
                accessibilityLabel={v.title + " · " + v.columns[0]}
                {...plotAccess}
                onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
                onPress={(event) => {
                  // React Native Web delivers a click with DOM offsets after a tap.
                  const touch =
                    event.nativeEvent as typeof event.nativeEvent & {
                      offsetX?: number;
                      offsetY?: number;
                    };
                  choose(
                    touch.offsetX ?? touch.locationX,
                    touch.offsetY ?? touch.locationY,
                    true,
                  );
                }}
                {...(Platform.OS === "web"
                  ? {
                      onMouseMove: (event: {
                        clientX: number;
                        clientY: number;
                        nativeEvent?: {
                          sourceCapabilities?: { firesTouchEvents?: boolean };
                        };
                        currentTarget: {
                          getBoundingClientRect(): {
                            left: number;
                            top: number;
                          };
                        };
                      }) =>
                        !event.nativeEvent?.sourceCapabilities
                          ?.firesTouchEvents &&
                        choose(
                          event.clientX -
                            event.currentTarget.getBoundingClientRect().left,
                          event.clientY -
                            event.currentTarget.getBoundingClientRect().top,
                        ),
                    }
                  : {})}
                style={{ height, direction: "ltr" }}
              >
                {width > 16 && (
                  <View pointerEvents="none">
                    <Svg width={width} height={height}>
                      {[0, 1, ...(zero > 0 && zero < 1 ? [zero] : [])].map(
                        (level) => (
                          <Line
                            key={level}
                            x1={8}
                            x2={width - 8}
                            y1={y(level)}
                            y2={y(level)}
                            stroke={level === zero ? p.muted : p.line}
                            strokeDasharray={level === zero ? undefined : "4 3"}
                          />
                        ),
                      )}
                      <Line
                        x1={x(gap?.x ?? point!.x)}
                        x2={x(gap?.x ?? point!.x)}
                        y1={8}
                        y2={height - 8}
                        stroke={p.muted}
                        strokeDasharray="3 4"
                      />
                      {!scatter && (
                        <Path
                          d={points
                            .map(
                              (a) =>
                                (a.connected ? "L" : "M") +
                                x(a.x) +
                                " " +
                                y(a.y),
                            )
                            .join(" ")}
                          fill="none"
                          stroke={p.accent}
                          strokeWidth={2}
                          strokeLinejoin="round"
                        />
                      )}
                      {points.map((a, i) =>
                        i !== ix &&
                        i < v.rows.length &&
                        (scatter ||
                          points.length <= 48 ||
                          (!a.connected && !points[i + 1]?.connected)) ? (
                          <Circle
                            key={i}
                            cx={x(a.x)}
                            cy={y(a.y)}
                            r={3}
                            fill={
                              salesPeriod(v, i) === "Partial"
                                ? p.paper
                                : p.accent
                            }
                            stroke={
                              salesPeriod(v, i) === "Partial"
                                ? p.accent
                                : undefined
                            }
                            strokeWidth={2}
                          />
                        ) : null,
                      )}
                      {!!series.interval && (
                        <React.Fragment>
                          <Line
                            x1={x(1)}
                            x2={x(1)}
                            y1={y(series.interval.top)}
                            y2={y(series.interval.bottom)}
                            stroke={p.ink}
                            strokeWidth={2}
                          />
                          {[series.interval.top, series.interval.bottom].map(
                            (n, i) => (
                              <Line
                                key={i}
                                x1={x(1) - 6}
                                x2={x(1) + 6}
                                y1={y(n)}
                                y2={y(n)}
                                stroke={p.ink}
                                strokeWidth={2}
                              />
                            ),
                          )}
                          <Path
                            d={
                              "M" +
                              x(1) +
                              " " +
                              (y(points[points.length - 1]!.y) - 6) +
                              " l6 6 -6 6 -6 -6 Z"
                            }
                            fill={future ? p.accent : p.paper}
                            stroke={p.ink}
                            strokeWidth={1.5}
                          />
                        </React.Fragment>
                      )}
                      {!future && point && (
                        <Circle
                          cx={x(point.x)}
                          cy={y(point.y)}
                          r={6}
                          fill={period === "Partial" ? p.paper : p.accent}
                          stroke={period === "Partial" ? p.accent : p.paper}
                          strokeWidth={2}
                        />
                      )}
                    </Svg>
                  </View>
                )}
              </Pressable>
              {!compactTrend && <Text style={muted}>{value(min)}</Text>}
              <View
                style={{
                  flexDirection: "row",
                  justifyContent: "space-between",
                  direction: "ltr",
                }}
              >
                <Text style={muted}>{scatter ? "0" : points[0]!.label}</Text>
                {!!scatter && (
                  <Text style={muted}>{v.columns[scatter.xColumn]}</Text>
                )}
                <Text style={muted}>
                  {scatter ? scatter.limit : points[points.length - 1]!.label}
                </Text>
              </View>
            </View>
          </View>
        </View>
        <View
          style={
            side ? { width: 242, justifyContent: "center", gap: 10 } : undefined
          }
        >
          {side && !compactTrend && heading}
          <View
            style={{
              backgroundColor: p.soft,
              padding: 6,
              borderRadius: 12,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
            }}
          >
            {nav(-1)}
            <View
              accessibilityLiveRegion="polite"
              testID="trend-reading"
              style={{ flex: 1, alignItems: "center" }}
            >
              <Text style={muted}>
                {future ? t("assistForecast") + " · " : ""}
                {gap?.label ?? point!.label}
                {period && !scatter ? " · " + period : ""}
              </Text>
              <Text style={{ color: p.ink, fontSize: 18, fontWeight: "700" }}>
                {(scatter || (side && compactTrend)) && v.currency
                  ? v.currency + " "
                  : ""}
                {point ? value(point.value) : missing}
              </Text>
              {v.rows[ix]?.map((cell, j) =>
                j !== 0 &&
                j !== column &&
                !(period && j === 3) &&
                (!scatter || j === scatter.xColumn) ? (
                  <Text key={j} style={muted}>
                    {v.columns[j]} ·{" "}
                    {reportValue(v, j, cell, t("unavailable"), v.rows[ix]!)}
                    {point && overlaps.length > 1
                      ? ` · ${overlaps.indexOf(point) + 1}/${overlaps.length}`
                      : ""}
                  </Text>
                ) : null,
              )}
            </View>
            {nav(1)}
          </View>
          {forecast && (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: explain }}
                testID="forecast-toggle"
                onPress={() => setExplain(!explain)}
                style={({ pressed }) => ({
                  minHeight: 44,
                  alignItems: "center",
                  justifyContent: "center",
                  borderWidth: 1,
                  borderColor: p.line,
                  borderRadius: 10,
                  marginTop: 8,
                  paddingHorizontal: 8,
                  backgroundColor: pressed ? p.soft : p.paper,
                })}
              >
                <Text style={{ color: p.accent, fontWeight: "600" }}>
                  {t(
                    explain ? "assistHideCalculation" : "assistShowCalculation",
                  )}
                </Text>
              </Pressable>
            </>
          )}
        </View>
      </View>
      {forecast && explain && (
        <View
          testID="forecast-calculation"
          style={{
            backgroundColor: p.soft,
            flexDirection: wideBasis ? "row" : "column",
            padding: wideBasis ? 6 : 10,
            gap: 8,
            borderRadius: 10,
            marginTop: 6,
          }}
        >
          {basis ? (
            <>
              <View
                style={{
                  flex: wideBasis ? 1 : undefined,
                  gap: wideBasis ? 3 : 8,
                }}
              >
                <Text style={{ color: p.ink, fontWeight: "700" }}>
                  {basis.target} · {t("assistForecast")}
                </Text>
                {basis.samples.map((sample) => (
                  <View
                    key={sample.month}
                    testID="forecast-input"
                    style={{
                      flexDirection: "row",
                      flexWrap: "wrap",
                      justifyContent: "space-between",
                      gap: 4,
                      paddingBottom: wideBasis ? 2 : 6,
                      borderBottomWidth: 1,
                      borderColor: p.line,
                    }}
                  >
                    <Text style={muted}>
                      {sample.month} · {sample.count} {t("assistDays")}
                    </Text>
                    <Text
                      style={{
                        color: p.ink,
                        fontSize: 13,
                        fontWeight: "600",
                      }}
                    >
                      {v.currency} {sample.amount}
                    </Text>
                  </View>
                ))}
              </View>
              <View
                style={{
                  flex: wideBasis ? 1 : undefined,
                  gap: wideBasis ? 3 : 8,
                }}
              >
                <Text style={muted}>
                  {t("assistSkippedMonth")} · {basis.omitted}
                </Text>
                <Text style={{ color: p.ink, direction: "ltr" }}>
                  {v.currency} {basis.total} ÷ {basis.days} × {basis.targetDays}
                </Text>
                <Text
                  testID="forecast-total"
                  style={{ color: p.ink, fontWeight: "700", fontSize: 17 }}
                >
                  {v.currency} {basis.result}
                </Text>
                {!!basis.worst && (
                  <Text style={muted}>
                    {t("assistLargestError")} · {v.currency}{" "}
                    {basis.worst.amount}
                    {basis.worst.month ? " · " + basis.worst.month : ""}
                  </Text>
                )}
              </View>
            </>
          ) : (
            <Text style={muted}>
              {gap?.label ?? point?.label} · {t("unavailable")}
            </Text>
          )}
        </View>
      )}
    </>
  );
}

function snapshotTime(at: string, zone = "UTC") {
  const date = new Date(at);
  try {
    return (
      date.toLocaleString(undefined, {
        timeZone: zone,
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }) +
      " · " +
      zone
    );
  } catch {
    return date.toISOString();
  }
}

function ReportBody({
  outletZone,
  rankingCount,
  authorizeCsv,
  fullCatalog,
  checkedCsv,
  refreshReport,
  beginExport,
  presentations,
  reviewFilter,
  revealRow,
  view: v,
  p,
  t,
  rowAction,
}: Props & { view: ReportView }) {
  const [selected, select] = useState<ReportView["rows"][number] | null>(null);
  const returningNode = useRef<View | null>(null);
  const selectedContent = useRef<View | null>(null);
  const returning = useRef<ReportView["rows"][number] | null>(null);
  const pendingRow = useRef<ReportView["rows"][number] | null>(null);
  const fullReport =
    !!checkedCsv &&
    (fullCatalog ||
      !!rankingCount ||
      !!v.stockCount ||
      presentations?.some((part) => part.snapshot_at));
  const mismatch = unverifiedShares(v);
  const scale = barScale(v);
  const paired = comparisonScale(v);
  const timeline = reportTimeline(v);
  const comparison = reportScatter(v, timeline);
  const [compare, setCompare] = useState(false);
  const [showTrend, setTrend] = useState(!!timeline);
  const [trendIndex, setTrendIndex] = useState<TrendSelection>(
    timeline ? timeline.points.length - 1 : 0,
  );
  const [wide, setWide] = useState(false);
  const diameter = wide ? 138 : 168;
  const [localQuery, setLocalQuery] = useState("");
  const query = reviewFilter?.value ?? localQuery;
  function setQuery(text: string) {
    if (reviewFilter) reviewFilter.change(text);
    else setLocalQuery(text);
  }
  const [page, setPage] = useState(0),
    [graph, setGraph] = useState(!!scale || !!paired),
    [error, setError] = useState(""),
    [saving, setSaving] = useState(false),
    [savedFile, setSavedFile] = useState<string | null>(null);
  const exporting = useRef(false);
  const active = useRef(true);
  React.useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const missing = t("unavailable"),
    rows = matchingRows(v, query, missing);
  const range = React.useMemo(() => reportCalendar(v), [v]);
  const [showDates, setDates] = useState(!!range?.preferred);
  const [picked, pickDate] = useState<string>();
  const calendar = graph && showDates && !query.trim() ? range : null;
  const monthIndex = calendar
    ? picked
      ? Math.max(
          0,
          calendar.months.findIndex((m) => picked.startsWith(m.key)),
        )
      : calendar.months.length - 1
    : 0;
  const month = calendar?.months[monthIndex];
  const day = month?.days.find((d) => d.date === picked) ?? month?.days.at(-1);
  const [availableWidth, setAvailableWidth] = useState(0);
  const {
    fontScale,
    height: screenHeight,
    width: screenWidth,
  } = useWindowDimensions();
  // Keep related fields together above the composer on short landscape screens.
  const pairedFields =
    screenHeight < 420 &&
    screenWidth >= 600 * Math.max(1, fontScale) &&
    (v.columns.length === 4 || (v.columns.length === 5 && !!v.currencyColumns));
  const compactDates = availableWidth < 7 * Math.max(44, 32 * fontScale);
  const columns = compactDates ? 4 : 7;
  const lead = compactDates ? 0 : (month?.offset ?? 0);
  const pendingDay = useRef<string | null>(null);
  const calendarTop = useRef(0);
  const detailTop = useRef(0);
  const dayDetails = useRef<View>(null);
  function showDate(date: string) {
    pickDate(date);
    requestAnimationFrame(() => {
      if (!dayDetails.current) return;
      if (Platform.OS === "web") {
        (dayDetails.current as unknown as HTMLElement).scrollIntoView({
          block: "nearest",
        });
      } else revealRow?.(calendarTop.current + detailTop.current);
    });
  }
  function dateKeys(date: string, active: boolean) {
    if (Platform.OS !== "web" || !calendar || !month) return {};
    const { months } = calendar;
    return {
      "aria-pressed": active,
      tabIndex: active ? (0 as const) : (-1 as const),
      ref: (node: View | null) => {
        if (!node || pendingDay.current !== date) return;
        pendingDay.current = null;
        const element = node as unknown as HTMLElement;
        element.focus({ preventScroll: true });
        element.scrollIntoView({ block: "nearest" });
      },
      onKeyDown: (event: React.KeyboardEvent) => {
        if (event.altKey || event.metaKey || event.ctrlKey) return;
        const delta: Record<string, number> = {
          ArrowLeft: -1,
          ArrowRight: 1,
          ArrowDown: columns,
          ArrowUp: -columns,
        };
        let target;
        if (event.key === "Home") target = month.days[0];
        else if (event.key === "End") target = month.days.at(-1);
        else if (event.key === "PageUp" || event.key === "PageDown") {
          const next = months[monthIndex + (event.key === "PageUp" ? -1 : 1)];
          target =
            next?.days.find((d) => d.date.slice(-2) === date.slice(-2)) ??
            next?.days.at(-1);
        } else if (Object.hasOwn(delta, event.key)) {
          const days = months.flatMap((m) => m.days);
          target =
            days[days.findIndex((d) => d.date === date) + delta[event.key]!];
        } else return;
        event.preventDefault();
        if (!target || target.date === date) return;
        pendingDay.current = target.date;
        pickDate(target.date);
      },
    };
  }
  const steps = graph && !query.trim() ? profitSteps(v) : null;
  const [detail, setDetail] = useState<number | null>(null);
  const funnel = v.layout === "funnel";
  const scatter =
    compare && graph && showTrend && !query.trim() ? comparison : null;
  const trend =
    graph && !calendar && showTrend && !query.trim()
      ? (scatter ?? timeline)
      : null;
  const ring = graph && !query.trim() ? reportComposition(v) : null;
  const size = ring ? v.rows.length : 4,
    start = page * size,
    visible = rows.slice(start, start + size);
  const pair = {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 6,
  } as const;
  const muted = { fontSize: 13, lineHeight: 19, color: p.muted };

  // Expenses reduce profit when they rise. Use the reconciled impact
  // column rather than subtracting the two bar lengths.
  function impact(row: ReportView["rows"][number]) {
    if (v.layout !== "profitReconciliation" || typeof row[3] !== "number")
      return "";
    const amount = reportValue(v, 3, row[3], missing, row);
    return (
      v.columns[3] + " · " + v.currency + " " + (row[3] > 0 ? "+" : "") + amount
    );
  }
  function chartTarget(row: ReportView["rows"][number]) {
    return {
      ref: (node: View | null) => {
        if (returning.current !== row) return;
        if (Platform.OS !== "web") {
          returningNode.current = node;
          return;
        }
        if (!node) return;
        returning.current = null;
        const element = node as unknown as HTMLElement;
        element.focus({ preventScroll: true });
        element.scrollIntoView({ block: "nearest" });
      },
      onLayout: (e: import("react-native").LayoutChangeEvent) => {
        if (Platform.OS !== "web" && returning.current === row) {
          returning.current = null;
          revealRow?.(e.nativeEvent.layout.y);
          const target = returningNode.current;
          returningNode.current = null;
          if (target)
            requestAnimationFrame(() =>
              AccessibilityInfo.sendAccessibilityEvent(target, "focus"),
            );
        }
      },
    };
  }
  function detailLink() {
    return (
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          paddingVertical: 4,
          paddingHorizontal: 9,
          backgroundColor: p.soft,
          borderRadius: 8,
          borderColor: p.line,
          borderWidth: 1,
          maxWidth: "100%",
        }}
      >
        <Svg
          width={14}
          height={14}
          viewBox="0 0 16 16"
          accessible={false}
          aria-hidden={true}
        >
          <Path
            d="M2 3h.5M6 3h8M2 8h.5M6 8h8M2 13h.5M6 13h8"
            stroke={p.accent}
            strokeWidth={1.6}
            strokeLinecap="round"
          />
        </Svg>
        <Text style={{ color: p.accent, fontWeight: "600", flexShrink: 1 }}>
          {t("assistTable")}
        </Text>
      </View>
    );
  }
  function inspectDay(index: number) {
    const row = v.rows[index]!;
    pendingRow.current = row;
    select(row);
    setPage(Math.floor(index / size));
    setGraph(false);
  }
  function button(
    label: string,
    press: () => void,
    disabled = false,
    selected?: boolean,
    testID?: string,
  ) {
    return (
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityState={{ disabled, selected }}
        {...(Platform.OS === "web" ? { "aria-pressed": selected } : {})}
        disabled={disabled}
        onPress={press}
        style={({ pressed }) => ({
          minHeight: 44,
          maxWidth: "100%",
          paddingHorizontal: 10,
          justifyContent: "center",
          alignItems: "center",
          borderWidth: 1,
          borderRadius: 9,
          borderColor: selected ? p.accent : p.line,
          backgroundColor: selected ? p.accent : pressed ? p.soft : p.paper,
        })}
      >
        <Text
          style={{
            color: selected ? p.onAccent : disabled ? p.muted : p.accent,
            fontWeight: "600",
          }}
        >
          {label}
        </Text>
      </Pressable>
    );
  }
  async function exportRows() {
    if (exporting.current) return;
    exporting.current = true;
    setSaving(true);
    setError("");
    setSavedFile(null);
    try {
      if (checkedCsv === null || authorizeCsv === null) return;
      if (authorizeCsv) await authorizeCsv();
      const csv = checkedCsv ? await checkedCsv() : reportCsv(v, rows, missing);
      if (!active.current) return;
      const guard = Platform.OS === "web" ? undefined : beginExport?.();
      if (Platform.OS !== "web" && beginExport && !guard)
        throw Error("Access unavailable");
      try {
        const saved = await exportReport(csv, async () => {
          if (!active.current) return false;
          if (guard && !(await guard.authorize()))
            throw Error("Access changed");
          // A native folder picker can stay open while another till changes the report.
          if (!active.current) return false;
          if (authorizeCsv) await authorizeCsv();
          if (checkedCsv && (await checkedCsv()) !== csv)
            throw Object.assign(new Error("Report changed"), { status: 409 });
          return active.current;
        });
        if (active.current) setSavedFile(saved);
      } finally {
        guard?.release();
      }
    } catch (failure) {
      const status =
        (checkedCsv || authorizeCsv) &&
        failure instanceof Error &&
        "status" in failure
          ? failure.status
          : 0;
      if (active.current)
        setError(
          status === 409
            ? "assistReportChanged"
            : status === 403
              ? "permissionDenied"
              : "assistExportFailed",
        );
    } finally {
      exporting.current = false;
      if (active.current) setSaving(false);
    }
  }
  return (
    <>
      <Text
        accessibilityRole="header"
        testID="report-title"
        style={{ color: p.ink, fontWeight: "700", fontSize: 17 }}
      >
        {v.title}
      </Text>
      {v.snapshot_at && (
        <Text selectable style={muted} testID="report-snapshot">
          {snapshotTime(v.snapshot_at, outletZone)}
        </Text>
      )}
      {!!paired && !!v.note && (
        <Text selectable style={muted}>
          {v.note}
        </Text>
      )}
      {mismatch && (
        <Text
          testID="report-warning"
          accessibilityRole="alert"
          style={{ color: p.danger, lineHeight: 20 }}
        >
          {t("assistShareMismatch")}
        </Text>
      )}
      {!!v.projection && !query.trim() && (
        <View
          style={{
            gap: 4,
            backgroundColor: p.soft,
            padding: 12,
            borderRadius: 10,
          }}
          testID="forecast-range"
        >
          <Text style={{ color: p.ink, fontWeight: "700" }}>
            ◆ {t("assistForecast")} · {v.projection.month} · {v.currency}
          </Text>
          <Text style={{ color: p.ink }}>
            {t("assistHistoryRange")} · {v.projection.low} – {v.projection.high}
          </Text>
        </View>
      )}
      {!!v.warning && (
        <Text style={{ color: p.danger, lineHeight: 20 }}>{v.warning}</Text>
      )}
      {!!v.stats?.length && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {v.stats.map(([key, n], i) => (
            <View
              key={i}
              style={{
                flexGrow: 1,
                flexBasis: "46%",
                padding: 10,
                borderRadius: 10,
                backgroundColor: p.soft,
                gap: 4,
              }}
            >
              <Text style={muted}>{key}</Text>
              <Text
                selectable
                style={{ color: p.ink, fontSize: 17, fontWeight: "700" }}
              >
                {n ?? missing}
              </Text>
            </View>
          ))}
        </View>
      )}
      {(!!scale || !!paired) && (
        <View style={{ ...pair, justifyContent: "flex-start" }}>
          {!!range &&
            button(
              t("assistCalendar"),
              () => {
                setQuery("");
                setGraph(true);
                setDates(true);
                setCompare(false);
                setPage(0);
                select(null);
              },
              false,
              !!calendar,
              "report-calendar-tab",
            )}
          {!!timeline &&
            button(
              t("assistTrend"),
              () => {
                setPage(0);
                setQuery("");
                select(null);
                setGraph(true);
                setDates(false);
                setTrend(true);
                setCompare(false);
              },
              false,
              !!trend && !scatter,
              "report-trend-tab",
            )}
          {!!comparison &&
            button(
              v.columns[comparison.xColumn] +
                " × " +
                v.columns[comparison.column],
              () => {
                setPage(0);
                setQuery("");
                select(null);
                setGraph(true);
                setTrend(true);
                setDates(false);
                setCompare(true);
                if (typeof trendIndex !== "number")
                  setTrendIndex(comparison.points.length - 1);
              },
              false,
              !!scatter,
              "report-scatter-tab",
            )}
          {button(
            t(timeline ? "assistBars" : "assistChart"),
            () => {
              if (!query.trim() && reportComposition(v)) setPage(0);
              setDates(false);
              setTrend(false);
              setGraph(true);
            },
            false,
            graph && !trend && !calendar,
            "report-bars-tab",
          )}
          {button(
            t("assistTable"),
            () => {
              if (calendar && day?.index != null) return inspectDay(day.index);
              if (ring) setPage(0);
              if (trend) {
                // The projection is a separate point and has no recorded row.
                const row =
                  typeof trendIndex === "number"
                    ? (v.rows[trendIndex] ?? null)
                    : null;
                pendingRow.current = row;
                select(row);
                setPage(
                  row && typeof trendIndex === "number"
                    ? Math.floor(trendIndex / size)
                    : 0,
                );
              }
              setGraph(false);
            },
            false,
            !graph,
          )}
        </View>
      )}
      {(v.rows.length > size || v.layout === "checkoutWeekday") && (
        <View style={pair}>
          <TextInput
            testID="report-filter"
            placeholder={t("assistFilterRows")}
            placeholderTextColor={p.muted}
            accessibilityLabel={t("assistFilterRows")}
            value={query}
            onChangeText={(value) => {
              select(null);
              setQuery(value);
              setPage(0);
            }}
            style={{
              color: p.ink,
              borderWidth: 1,
              borderColor: p.line,
              borderRadius: 9,
              paddingHorizontal: 10,
              minHeight: 44,
              minWidth: 80,
              flex: 1,
            }}
          />
          {!!query &&
            button(t("clear"), () => {
              select(null);
              setPage(0);
              setQuery("");
            })}
        </View>
      )}
      {!rows.length && !(!v.rows.length && v.note) && (
        <Text style={muted}>{t("assistNoRows")}</Text>
      )}
      {ring && (
        <View
          testID="report-composition"
          onLayout={(e) => setWide(e.nativeEvent.layout.width >= 460)}
          style={{
            flexDirection: wide ? "row" : "column",
            alignItems: "center",
            gap: wide ? 26 : 14,
          }}
        >
          <View
            style={{
              width: diameter,
              height: diameter,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Svg
              width={diameter}
              height={diameter}
              viewBox="0 0 168 168"
              style={{ position: "absolute" }}
              accessible={false}
            >
              {ring.slices.map(
                ({ start, fraction }, i) =>
                  fraction > 0 && (
                    <Circle
                      key={i}
                      cx={84}
                      cy={84}
                      r={68}
                      fill="none"
                      strokeWidth={23}
                      stroke={colors[i]}
                      rotation={-90 + 360 * start}
                      origin="84,84"
                      strokeDasharray={[
                        136 * Math.PI * fraction,
                        136 * Math.PI,
                      ]}
                    />
                  ),
              )}
            </Svg>
            <Text style={muted}>{v.currency}</Text>
            <Text
              testID="report-total"
              adjustsFontSizeToFit
              numberOfLines={1}
              style={{
                color: p.ink,
                fontWeight: "700",
                fontSize: wide ? 16 : 19,
                maxWidth: diameter * 0.6,
              }}
            >
              {ring.total}
            </Text>
          </View>
          <View
            style={
              wide
                ? { gap: 14, flex: 1, minWidth: 0 }
                : { gap: 14, width: "100%" }
            }
          >
            {rows.map((row, i) => (
              <View
                key={i}
                testID="report-slice"
                style={{ ...pair, width: "100%" }}
              >
                <View
                  style={{
                    ...pair,
                    justifyContent: "flex-start",
                    maxWidth: "100%",
                  }}
                >
                  <View
                    style={{
                      width: 11,
                      height: 11,
                      borderRadius: 6,
                      backgroundColor: colors[i],
                    }}
                  />
                  <Text style={{ color: p.ink, flexShrink: 1 }}>{row[0]}</Text>
                </View>
                <View style={{ ...pair, marginLeft: "auto" }}>
                  <Text style={{ color: p.ink, fontWeight: "700" }}>
                    {reportValue(v, ring.money, row[ring.money]!, missing)}
                  </Text>
                  <Text style={{ ...muted, textAlign: "right", minWidth: 56 }}>
                    {reportValue(v, ring.share, row[ring.share]!, missing, row)}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        </View>
      )}
      {!!calendar && month && day && (
        <View
          style={{ gap: 8 }}
          testID="report-calendar"
          onLayout={(e) => {
            calendarTop.current = e.nativeEvent.layout.y;
            setAvailableWidth(e.nativeEvent.layout.width);
          }}
        >
          <View style={pair}>
            {button(
              t("previous"),
              () => pickDate(calendar.months[monthIndex - 1]!.days[0]!.date),
              monthIndex === 0,
              undefined,
              "calendar-previous",
            )}
            <Text style={{ color: p.ink, fontWeight: "700" }}>{month.key}</Text>
            {button(
              t("next"),
              () => pickDate(calendar.months[monthIndex + 1]!.days[0]!.date),
              monthIndex === calendar.months.length - 1,
              undefined,
              "calendar-next",
            )}
          </View>
          {month.days.some((d) => d.index === null) && (
            <Text style={muted}>– = {t("assistNoRows")}</Text>
          )}
          {!compactDates && (
            <View style={{ flexDirection: "row" }}>
              {Array.from({ length: 7 }, (_, d) => (
                <Text
                  key={d}
                  accessibilityElementsHidden
                  importantForAccessibility="no"
                  aria-hidden={true}
                  numberOfLines={1}
                  style={{ ...muted, flex: 1, textAlign: "center" }}
                >
                  {t("assistDay" + d).slice(0, 2)}
                </Text>
              ))}
            </View>
          )}
          {Array.from(
            { length: Math.ceil((lead + month.days.length) / columns) },
            (_, week) => (
              <View key={week} style={{ flexDirection: "row" }}>
                {Array.from({ length: columns }, (_, d) => {
                  const position = week * columns + d - lead;
                  const entry = month.days[position];
                  const cellWidth = (100 / columns + "%") as `${number}%`;
                  if (!entry)
                    return <View key={d} style={{ width: cellWidth }} />;
                  const weekday = t(
                    "assistDay" + ((month.offset + position) % 7),
                  );
                  const row =
                    entry.index === null ? null : v.rows[entry.index]!;
                  const value = row ? Number(row[1]) : 0;
                  const active = entry.date === day.date;
                  const amount = row
                    ? reportValue(v, 1, row[1]!, missing)
                    : t("assistNoRows");
                  return (
                    <Pressable
                      key={entry.date}
                      testID={"calendar-" + entry.date}
                      accessibilityRole="button"
                      accessibilityLabel={
                        weekday +
                        " · " +
                        entry.date +
                        " · " +
                        v.columns[1] +
                        " · " +
                        amount
                      }
                      accessibilityState={{ selected: active }}
                      {...dateKeys(entry.date, active)}
                      onPress={() => showDate(entry.date)}
                      style={{
                        width: cellWidth,
                        minHeight: 44,
                        borderRadius: 8,
                        borderWidth: 2,
                        borderColor: active ? p.accent : "transparent",
                        justifyContent: "center",
                        alignItems: "center",
                        gap: 3,
                      }}
                    >
                      <Text
                        style={{
                          color: row ? p.ink : p.muted,
                          fontWeight: active ? "700" : "400",
                        }}
                      >
                        {compactDates ? weekday.slice(0, 2) + " " : ""}
                        {Number(entry.date.slice(-2))}
                        {value < 0 ? " ↓" : ""}
                      </Text>
                      {row && value !== 0 ? (
                        <View
                          style={{
                            width: "80%",
                            height: 8,
                            backgroundColor: p.soft,
                            borderRadius: 4,
                          }}
                        >
                          <View
                            style={{
                              height: 8,
                              width: ((Math.abs(value) / calendar.peak) * 100 +
                                "%") as `${number}%`,
                              backgroundColor: value < 0 ? p.danger : p.accent,
                              borderRadius: 4,
                            }}
                          />
                        </View>
                      ) : (
                        <Text
                          style={{
                            color: p.muted,
                            fontSize: 11,
                            lineHeight: 12,
                          }}
                        >
                          {row ? "0" : "–"}
                        </Text>
                      )}
                    </Pressable>
                  );
                })}
              </View>
            ),
          )}
          <View
            testID="calendar-detail"
            ref={dayDetails}
            onLayout={(e) => {
              detailTop.current = e.nativeEvent.layout.y;
            }}
            accessibilityLiveRegion="polite"
            style={{
              backgroundColor: p.soft,
              borderRadius: 10,
              padding: 12,
              gap: 6,
            }}
          >
            <Text style={{ color: p.ink, fontWeight: "700" }}>{day.date}</Text>
            {day.index === null ? (
              <Text style={muted}>{t("assistNoRows")}</Text>
            ) : (
              v.columns.slice(1).map((label, i) => (
                <View key={i} style={pair}>
                  <Text style={muted}>{label}</Text>
                  <Text selectable style={{ color: p.ink, fontWeight: "700" }}>
                    {reportValue(
                      v,
                      i + 1,
                      v.rows[day.index!]![i + 1]!,
                      missing,
                    )}
                  </Text>
                </View>
              ))
            )}
            {day.index !== null &&
              button(
                t("assistTable"),
                () => inspectDay(day.index!),
                false,
                undefined,
                "calendar-open",
              )}
          </View>
        </View>
      )}
      {!!trend && (
        <Timeline
          p={p}
          t={t}
          v={v}
          series={trend}
          scatter={scatter}
          selected={trendIndex}
          setSelected={setTrendIndex}
        />
      )}
      {steps && (
        <View style={{ gap: 8 }}>
          <Text style={muted}>
            {v.waterfall?.unit} · {v.waterfall?.period}
          </Text>
          {steps.map((s, i) => {
            const fixed = (n: number) => n.toFixed(v.currencyDigits);
            const amount =
              (s.amount > 0 && !s.total ? "+" : "") + fixed(s.amount);
            const path = fixed(s.from) + " → " + fixed(s.to);
            return (
              <Pressable
                key={i}
                testID="report-waterfall-step"
                accessibilityRole="button"
                accessibilityState={{ expanded: detail === i }}
                accessibilityLabel={[s.label, amount, path].join(" · ")}
                onPress={() => setDetail(detail === i ? null : i)}
                style={({ pressed }) => ({
                  padding: 10,
                  gap: 6,
                  borderWidth: 1,
                  borderColor: detail === i ? p.accent : p.line,
                  borderRadius: 10,
                  backgroundColor: pressed ? p.soft : p.paper,
                })}
              >
                <View style={pair}>
                  <Text style={{ color: p.ink }}>{s.label}</Text>
                  <Text style={{ color: p.ink, fontWeight: "700" }}>
                    {amount}
                  </Text>
                </View>
                <View
                  style={{
                    height: 12,
                    direction: "ltr",
                    backgroundColor: p.soft,
                    borderRadius: 3,
                    overflow: "hidden",
                  }}
                >
                  <View
                    style={{
                      position: "absolute",
                      height: 12,
                      width: 1,
                      left: `${s.zero}%`,
                      backgroundColor: p.ink,
                    }}
                  />
                  <View
                    testID="report-waterfall-bar"
                    style={{
                      position: "absolute",
                      height: 12,
                      left: `${s.left}%`,
                      width: `${s.width}%`,
                      borderRadius: 3,
                      backgroundColor: s.total
                        ? p.ink
                        : s.amount < 0
                          ? p.danger
                          : p.accent,
                    }}
                  />
                </View>
                {detail === i && (
                  <Text testID="report-waterfall-detail" style={muted}>
                    {v.waterfall?.unit} {path}
                  </Text>
                )}
              </Pressable>
            );
          })}
        </View>
      )}
      {!calendar &&
        !steps &&
        !trend &&
        !ring &&
        graph &&
        scale &&
        !!rows.length && <Text style={muted}>{v.columns[scale.column]}</Text>}
      {!calendar &&
        !steps &&
        !trend &&
        !ring &&
        visible.map((row, i) =>
          graph && paired ? (
            <Pressable
              key={i}
              testID="report-pair"
              {...chartTarget(row)}
              accessibilityRole="button"
              accessibilityLabel={[
                row[0],
                ...paired.indices.map(
                  (k) =>
                    v.columns[k] +
                    " " +
                    v.currency +
                    " " +
                    reportValue(v, k, row[k]!, missing, row),
                ),
                ...(impact(row) ? [impact(row)] : []),
                t("assistTable"),
              ].join(" · ")}
              onPress={() => {
                pendingRow.current = row;
                select(row);
                setGraph(false);
              }}
              style={({ pressed }) => ({
                gap: 9,
                padding: 10,
                borderWidth: 1,
                borderRadius: 10,
                borderColor: selected === row ? p.accent : p.line,
                backgroundColor: pressed || selected === row ? p.soft : p.paper,
              })}
            >
              <View style={pair}>
                <Text
                  style={{ color: p.ink, fontWeight: "700", maxWidth: "100%" }}
                >
                  {row[0]}
                </Text>
                {detailLink()}
              </View>
              {paired.indices.map((k, j) => {
                const value = row[k] as number;
                const { start, width } = paired.bar(value);
                return (
                  <View key={k} style={{ gap: 4 }}>
                    <View style={pair}>
                      <Text style={muted}>{v.columns[k]}</Text>
                      <Text
                        style={{
                          color: p.ink,
                          fontWeight: "600",
                          fontVariant: ["tabular-nums"],
                        }}
                      >
                        {v.currency} {reportValue(v, k, value, missing, row)}
                      </Text>
                    </View>
                    <View
                      testID="report-pair-track"
                      style={{
                        height: 10,
                        backgroundColor: p.soft,
                        direction: "ltr",
                      }}
                    >
                      <View
                        testID="report-pair-bar"
                        style={{
                          position: "absolute",
                          height: 10,
                          left: `${start}%`,
                          width: `${width}%`,
                          backgroundColor: colors[j],
                        }}
                      />
                      <View
                        testID="report-pair-zero"
                        style={{
                          position: "absolute",
                          top: -2,
                          height: 14,
                          width: 1,
                          left: `${paired.zero}%`,
                          backgroundColor: p.ink,
                        }}
                      />
                    </View>
                  </View>
                );
              })}
              {!!impact(row) && (
                <Text
                  testID="report-impact"
                  style={{
                    color: p.ink,
                    borderTopWidth: 1,
                    borderTopColor: p.line,
                    paddingTop: 8,
                    fontVariant: ["tabular-nums"],
                    fontWeight: "600",
                  }}
                >
                  {impact(row)}
                </Text>
              )}
            </Pressable>
          ) : graph && scale ? (
            <Pressable
              key={i}
              testID="report-bar-button"
              {...chartTarget(row)}
              accessibilityRole="button"
              accessibilityLabel={[
                row[0],
                v.columns[scale.column],
                reportValue(v, scale.column, row[scale.column]!, missing, row),
                ...(funnel ? [row[2]] : []),
                t("assistTable"),
              ].join(" · ")}
              onPress={() => {
                pendingRow.current = row;
                select(row);
                // Filtered bar positions differ from the full timeline.
                if (timeline) setTrendIndex(v.rows.indexOf(row));
                setGraph(false);
              }}
              style={({ pressed }) => ({
                gap: 6,
                minHeight: 48,
                borderWidth: 1,
                borderRadius: 10,
                padding: 10,
                borderColor: selected === row ? p.accent : p.line,
                backgroundColor: pressed || selected === row ? p.soft : p.paper,
              })}
            >
              <View style={pair}>
                <Text style={{ color: p.ink, maxWidth: "100%" }}>{row[0]}</Text>
                <Text style={{ color: p.ink, fontWeight: "700" }}>
                  {reportValue(
                    v,
                    scale.column,
                    row[scale.column]!,
                    missing,
                    row,
                  )}
                  {funnel ? " · " + row[2] : ""}
                </Text>
                {detailLink()}
              </View>
              <View
                style={{
                  height: 10,
                  borderRadius: 4,
                  backgroundColor: p.soft,
                  overflow: "hidden",
                  direction: "ltr",
                }}
              >
                {scale.zero > 0 && (
                  <View
                    style={{
                      position: "absolute",
                      height: 10,
                      width: 1,
                      left: (scale.zero + "%") as `${number}%`,
                      backgroundColor: p.muted,
                    }}
                  />
                )}
                <View
                  testID="report-bar"
                  style={{
                    position: "absolute",
                    height: 10,
                    left: `${funnel ? (100 - scale.bar(Number(row[scale.column])).width) / 2 : scale.bar(Number(row[scale.column])).start}%`,
                    width: `${scale.bar(Number(row[scale.column])).width}%`,
                    backgroundColor:
                      Number(row[scale.column]) < 0 ? p.danger : p.accent,
                    borderRadius: 4,
                  }}
                />
              </View>
            </Pressable>
          ) : (
            <View
              key={i}
              testID={
                selected === row ? "report-selected-row" : "report-table-row"
              }
              tabIndex={-1}
              ref={(node) => {
                if (
                  Platform.OS === "web" &&
                  node &&
                  pendingRow.current === row
                ) {
                  pendingRow.current = null;
                  const element = node as unknown as HTMLElement;
                  element.focus({ preventScroll: true });
                  // In landscape the return button can make the row taller than
                  // the transcript. Reveal the values before its action.
                  element.scrollIntoView({
                    block: pairedFields ? "start" : "nearest",
                  });
                }
              }}
              onLayout={(e) => {
                if (Platform.OS !== "web" && pendingRow.current === row) {
                  pendingRow.current = null;
                  revealRow?.(e.nativeEvent.layout.y);
                  requestAnimationFrame(() => {
                    if (selectedContent.current)
                      AccessibilityInfo.sendAccessibilityEvent(
                        selectedContent.current,
                        "focus",
                      );
                  });
                }
              }}
              style={{
                ...(selected === row
                  ? {
                      borderWidth: 2,
                      borderRadius: 10,
                      borderColor: p.accent,
                      backgroundColor: p.soft,
                      paddingHorizontal: 10,
                      paddingVertical: screenHeight < 420 ? 4 : 10,
                    }
                  : {
                      borderTopWidth: 1,
                      borderTopColor: p.line,
                      paddingTop: 10,
                    }),
                gap: 5,
              }}
            >
              <View
                style={[
                  { gap: 5 },
                  pairedFields && {
                    flexDirection: "row",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                  },
                ]}
                ref={selected === row ? selectedContent : undefined}
                accessible={Platform.OS !== "web" && selected === row}
              >
                {row.map((cell, j) =>
                  cell === "" && v.columns[j] === "Unit" ? null : (
                    <View
                      key={j}
                      style={[pair, pairedFields && { width: "48%" }]}
                    >
                      <Text style={muted}>{v.columns[j]}</Text>
                      <Text
                        selectable
                        style={{
                          color: p.ink,
                          fontWeight: j === 0 ? "700" : "500",
                          maxWidth: "100%",
                        }}
                      >
                        {reportValue(v, j, cell, missing, row)}
                      </Text>
                    </View>
                  ),
                )}
              </View>
              {rowAction?.(v, v.rows.indexOf(row))}
              {selected === row &&
                (paired ||
                  (scale &&
                    !showTrend &&
                    !showDates &&
                    !reportComposition(v))) &&
                button(
                  t("assistBackToChart"),
                  () => {
                    returning.current = row;
                    setGraph(true);
                  },
                  false,
                  undefined,
                  "report-return-chart",
                )}
            </View>
          ),
        )}
      {!calendar && !trend && !ring && !!rows.length && (
        <View style={pair}>
          {rows.length > size &&
            button(t("previous"), () => setPage(page - 1), !page)}
          <Text accessibilityLiveRegion="polite" style={muted}>
            {start + 1}–{start + visible.length} / {rows.length}
          </Text>
          {rows.length > size &&
            button(
              t("next"),
              () => setPage(page + 1),
              start + size >= rows.length,
            )}
        </View>
      )}
      {!mismatch &&
        error !== "assistReportChanged" &&
        authorizeCsv !== null &&
        checkedCsv !== null &&
        (fullReport ||
          ((!checkedCsv || rows.length === v.rows.length) && !!rows.length)) &&
        button(
          saving
            ? t("loading")
            : fullReport
              ? t("assistFullReportCsv") +
                (rankingCount ? " · " + rankingCount : "")
              : t("save") +
                " CSV · " +
                (rows.length +
                  (!checkedCsv && v.projection && rows === v.rows ? 1 : 0)),
          () => void exportRows(),
          saving,
          undefined,
          "report-export",
        )}
      {!!savedFile && (
        <Text
          testID="report-saved"
          accessibilityLiveRegion="polite"
          selectable
          style={{ color: p.ink }}
        >
          {t("assistReportSaved") + " · " + savedFile}
        </Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: p.danger }}>
          {t(error)}
        </Text>
      )}
      {error === "assistReportChanged" &&
        refreshReport &&
        button(
          t("refresh"),
          refreshReport.run,
          refreshReport.disabled,
          undefined,
          "report-refresh",
        )}
      {!paired && !!v.note && (
        <Text selectable style={muted}>
          {v.note}
        </Text>
      )}
    </>
  );
}
