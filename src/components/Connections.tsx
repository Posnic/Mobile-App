import {
  nearby,
  sameOwner,
  type Visit,
  type Proof,
  type Mode,
} from "../services/travel";
import { describeConnection } from "../services/connectionFailure";
import * as Crypto from "expo-crypto";
import {
  cloudAuthorization,
  type CloudAuthorization,
} from "../services/cloudGrant";
import {
  refreshLocalAuthorizations,
  verifyEnrolment,
} from "../services/localAuthorization";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
} from "react-native";
import { Feather } from "@expo/vector-icons";
import { CameraView } from "expo-camera";
import { useScanPermission } from "../platform/useScanPermission";
import type { Shop } from "../domain/types";
import type { Repository } from "../data/repository";
import { PosnicApi, ApiError } from "../services/api";
import { discoverServers, type DiscoveredServer } from "../services/discovery";
import { isLocalServer, parseServerInput } from "../services/serverAddress";
import { wifiAddress } from "../platform/wifi";
import { vault } from "../platform/vault";
import {
  authorizeAccount,
  base64url,
  listBranches,
} from "../services/accountAuthorization";
import { openAccountBrowser } from "../platform/authBrowser";
type Data = Awaited<ReturnType<PosnicApi["connect"]>>;
type Props = {
  shop: Shop;
  repo: Repository;
  t: (key: string) => string;
  back: () => void;
  apply: (
    data: Data,
    username: string,
    signal: AbortSignal,
    authorization?: CloudAuthorization,
    approvedBranch?: string,
    proof?: Proof,
    parkBaskets?: boolean,
  ) => Promise<void>;
  branches?: boolean;
  travelIntent?: Visit;
  internet?: boolean;
  wifi?: boolean;
  colors: {
    ink: string;
    muted: string;
    accent: string;
    paper: string;
    line: string;
    soft: string;
  };
};
export function Connections({
  shop,
  repo,
  t,
  back,
  apply: commit,
  colors: c,
  internet,
  branches,
  travelIntent,
  wifi,
}: Props) {
  const [choices, setChoices] = useState<
    { id: string; name: string; location?: string }[]
  >([]);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [mode, setMode] = useState<Mode>("ask");
  const [matches, setMatches] = useState<Visit[]>([]);
  const [pairAnother, setPairAnother] = useState(false);
  const [parking, setParking] = useState<Parameters<Props["apply"]> | null>(
    null,
  );
  const apply: Props["apply"] = async (...args) => {
    const [data, , signal, grant, approved, proof] = args;
    const cloudBranch =
      !!approved &&
      approved === data.shop.branchId &&
      approved !== shop.branchId &&
      data.shop.baseUrl === shop.baseUrl &&
      !!shop.baseUrl?.startsWith("https://") &&
      grant?.baseUrl === shop.baseUrl;
    if (
      !travelIntent &&
      // A manually entered server claiming the same identifiers is insufficient.
      (grant?.baseUrl === data.shop.baseUrl ||
        !!proof ||
        saved.includes(data.shop.baseUrl!)) &&
      data.shop.id === shop.id &&
      data.shop.staffId === shop.staffId &&
      (cloudBranch ||
        (data.shop.branchId === shop.branchId &&
          data.shop.baseUrl !== shop.baseUrl)) &&
      (await repo.hasBaskets())
    ) {
      if (!signal.aborted && alive.current) setParking(args);
      return;
    }
    return commit(...args);
  };
  const [pending, setPending] = useState<Data>();
  const [target, setTarget] = useState("");
  const [saved, setSaved] = useState<string[]>([]),
    [view, setView] = useState(branches ? "branches" : "home"),
    [address, setAddress] = useState(""),
    [selected, setSelected] = useState(""),
    [username, setUsername] = useState(""),
    [password, setPassword] = useState(""),
    [code, setCode] = useState(""),
    [useCode, setUseCode] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [found, setFound] = useState<DiscoveredServer[]>([]),
    [searched, setSearched] = useState(false),
    [progress, setProgress] = useState(""),
    [match, setMatch] = useState("");
  const [setup, setSetup] = useState(false);
  const [authorization, setAuthorization] = useState<CloudAuthorization>();
  const attempted = useRef("");
  const autoStarted = useRef(false);
  const [permission, requestPermission, cameraRecovery] = useScanPermission(t);
  const operation = useRef<AbortController | null>(null),
    alive = useRef(true),
    scanLock = useRef(false);
  useEffect(() => {
    alive.current = true;
    void repo
      .connections(shop)
      .then((value) => {
        if (alive.current) setSaved(value);
      })
      .catch(() => setError("storageUnavailable"));
    const ctrl = new AbortController();
    setParking(null);
    void (async () => {
      const account = await vault.account();
      if (!alive.current) return;
      if (ctrl.signal.aborted) return;
      setMode(account?.travel?.mode ?? "ask");
      setVisits(
        account?.travel?.visits.filter((v) => sameOwner(v, shop)) ?? [],
      );
      if (travelIntent && !internet && !wifi) {
        setView("arrive");
        void run((signal) => resume(travelIntent, signal));
        return;
      }
      if (branches && !internet && !wifi) {
        setView("branches");
        void run(loadBranches);
        return;
      }
      if (account?.cloudAuthorization) {
        setAuthorization(account.cloudAuthorization);
        try {
          const updated =
            internet || wifi
              ? account.cloudAuthorization
              : await refreshLocalAuthorizations(
                  account.cloudAuthorization,
                  ctrl.signal,
                );
          if (!alive.current || ctrl.signal.aborted) return;
          await vault.updateCloudAuthorization(updated);
          setAuthorization(updated);
        } catch {
          /* Internet may be unavailable; saved local sessions still work. */
        }
      }
      if (ctrl.signal.aborted || !alive.current) return;
      if (wifi && !autoStarted.current && alive.current) {
        autoStarted.current = true;
        const known = await repo.connections(shop);
        const local = known.filter(isLocalServer);
        if (local.length === 1) {
          setView("wifi");
          void run((signal) => choose(local[0]!, signal));
        } else {
          setView("wifi");
          if (
            !local.length &&
            !account?.cloudAuthorization?.localServers.length
          )
            void run(search);
        }
      }
      if (internet && !autoStarted.current && alive.current) {
        autoStarted.current = true;
        const endpoint =
          account?.cloudAuthorization?.baseUrl ||
          account?.travel?.visits.find(
            (v) =>
              sameOwner(v, shop) && v.branchId === shop.branchId && v.cloud,
          )?.server ||
          (await repo.connections(shop)).find((url) => !isLocalServer(url));
        void run((signal) =>
          endpoint ? choose(endpoint, signal) : cloud(signal),
        );
      }
    })().catch(() => {
      if (alive.current) setError("storageUnavailable");
    });
    return () => {
      ctrl.abort();
      alive.current = false;
      operation.current?.abort();
      operation.current = null;
      autoStarted.current = false;
    };
  }, [repo, shop.baseUrl, shop.branchId, branches, internet, wifi]);
  const text = { color: c.ink, fontSize: 17 };
  const button = (
    label: string,
    action: () => void,
    icon?: React.ComponentProps<typeof Feather>["name"],
    availableWhileSearching = false,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={busy && !availableWhileSearching}
      onPress={action}
      style={{
        borderWidth: 1,
        borderColor: c.line,
        borderRadius: 16,
        padding: 16,
        minHeight: 52,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        opacity: busy && !availableWhileSearching ? 0.5 : 1,
        backgroundColor: c.paper,
      }}
    >
      {icon && <Feather name={icon} size={22} color={c.accent} />}
      <Text style={{ ...text, flex: 1 }}>{label}</Text>
      <Feather name="chevron-right" size={18} color={c.muted} />
    </Pressable>
  );
  const input = (
    label: string,
    value: string,
    set: (s: string) => void,
    secret = false,
  ) => (
    <View>
      <Text style={{ ...text, marginBottom: 8 }}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={set}
        editable={!busy}
        secureTextEntry={secret}
        autoCapitalize="none"
        autoCorrect={false}
        style={{
          ...text,
          borderWidth: 1,
          borderColor: c.line,
          borderRadius: 14,
          padding: 15,
          backgroundColor: c.paper,
        }}
      />
    </View>
  );
  async function run(fn: (signal: AbortSignal) => Promise<void>) {
    if (operation.current) return;
    const ctrl = new AbortController();
    operation.current = ctrl;
    attempted.current = "";
    setBusy(true);
    setError("");
    try {
      await Promise.race([
        fn(ctrl.signal),
        new Promise<void>((resolve) => {
          ctrl.signal.addEventListener("abort", () => resolve(), {
            once: true,
          });
        }),
      ]);
    } catch (e) {
      if (alive.current && !ctrl.signal.aborted)
        setError(e instanceof Error ? e.message : "unknownError");
    } finally {
      if (operation.current === ctrl) {
        if (alive.current) {
          setBusy(false);
          setMatch("");
        }
        operation.current = null;
      }
    }
  }
  async function resume(v: Visit, signal: AbortSignal) {
    if (!sameOwner(v, shop)) throw Error("connectionWrongShop");
    if (travelIntent || v.branchId !== shop.branchId)
      await repo.checkBranchSwitch(
        !travelIntent && !!v.cloud && v.server === shop.baseUrl,
      );
    if (signal.aborted) return;
    const data = await new PosnicApi(v.server).resume(v, signal);
    if (signal.aborted || !alive.current) return;
    await apply(data, v.username, signal, v.cloud, v.branchId, v.proof);
  }
  async function changeMode(next: Mode) {
    await vault.setTravelMode(next);
    if (alive.current) setMode(next);
  }
  async function accept(
    data: Data,
    signal: AbortSignal,
    loginName = data.shop.staffName,
    authorization?: CloudAuthorization,
  ) {
    if (signal.aborted || !alive.current) return;
    if (pairAnother && !data.shop.capabilities.tillProof)
      throw Error("serverUpgrade");
    if (
      pairAnother &&
      data.shop.id === shop.id &&
      data.shop.staffId === shop.staffId &&
      isLocalServer(data.shop.baseUrl!) &&
      data.shop.capabilities.tillProof
    ) {
      setPending(data);
      setView("approveTill");
      return;
    }
    if (
      data.shop.id !== shop.id ||
      data.shop.branchId !== shop.branchId ||
      data.shop.staffId !== shop.staffId
    )
      throw Error("connectionWrongShop");
    await apply(data, loginName, signal, authorization);
  }
  async function choose(raw: string, signal: AbortSignal) {
    const parsed = parseServerInput(raw);
    attempted.current = parsed.address;
    const api = new PosnicApi(parsed.address);
    const runtime = await api.probe();
    if (runtime.features?.mobilePosV1 !== true) throw Error("serverUpgrade");
    if (signal.aborted) return;
    setSelected(parsed.address);
    setAddress(parsed.address);
    setPassword("");
    setCode(parsed.code ?? "");
    if (parsed.code) setUseCode(true);
    if (pairAnother) {
      if (!isLocalServer(parsed.address)) throw Error("invalidServer");
      setUsername("");
      setView("login");
      return;
    }
    const registered = (await vault.account())?.travel?.visits ?? [];
    if (
      isLocalServer(parsed.address) &&
      registered.some((v) => v.proof && sameOwner(v, shop))
    ) {
      const hits = await nearby(registered, shop, "127.0.0.1", signal, [
        parsed.address,
      ]);
      if (signal.aborted) return;
      if (hits.length === 1 && hits[0]!.branchId === shop.branchId)
        return resume(hits[0]!, signal);
      if (hits.length) {
        setMatches(hits);
        setView("arrive");
        return;
      }
    }
    const savedCloud = registered.find(
      (v) =>
        v.cloud &&
        v.server === parsed.address &&
        sameOwner(v, shop) &&
        v.branchId === shop.branchId,
    );
    if (savedCloud) {
      try {
        return await resume(savedCloud, signal);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 401)) throw e;
      }
    }
    const account = await vault.accountFor(parsed.address);
    if (account) {
      try {
        const data = await api.catalogue();
        await accept(
          { ...data, token: account.token },
          signal,
          account.username,
        );
        return;
      } catch (e) {
        if (
          !["signInFailed", "serverSignIn"].includes(
            e instanceof Error ? e.message : "",
          )
        )
          throw e;
      }
    }
    if (signal.aborted || !alive.current) return;
    const context = (await vault.account())?.cloudAuthorization;
    const target = context?.localServers.find((row) =>
      row.addresses.includes(parsed.address),
    );
    if (context && target) {
      if (!target.code || !target.enrolmentId)
        throw Error("authorizationExpired");
      const nonce = base64url(await Crypto.getRandomBytesAsync(32));
      const proofApi = new PosnicApi(parsed.address, fetch, 2500);
      for (let attempt = 0; attempt < 12; attempt++) {
        if (signal.aborted || !alive.current) return;
        let answer: unknown;
        try {
          answer = await proofApi.request("/mobile/v1/enrolment-proof", {
            enrolmentId: target.enrolmentId,
            nonce,
          });
        } catch (e) {
          if (!(e instanceof ApiError) || ![0, 404, 503].includes(e.status))
            throw e;
          if (attempt === 11) throw Error("localApprovalWaiting");
          await new Promise((resolve) => setTimeout(resolve, 1000));
          continue;
        }
        verifyEnrolment(target, nonce, answer);
        if (signal.aborted || !alive.current) return;
        await accept(
          await api.connect("", "", target.code, false, context.verifier),
          signal,
        );
        return;
      }
    }
    if (context?.baseUrl === parsed.address) {
      await cloud(signal);
      return;
    }
    setUsername(account?.username ?? "");
    setView("login");
  }
  async function loadBranches(signal: AbortSignal) {
    setTarget("");
    setChoices([]);
    const account = await vault.account();
    const auth =
      account?.cloudAuthorization ??
      account?.travel?.visits.find(
        (v) => sameOwner(v, shop) && v.branchId === shop.branchId && v.cloud,
      )?.cloud;
    if (!auth?.connectionToken || signal.aborted) return;
    setAuthorization(auth);
    const rows = await listBranches(auth, shop, signal);
    if (!signal.aborted) setChoices(rows);
  }
  async function cloud(signal: AbortSignal, switching = false) {
    if (switching && target !== shop.branchId)
      await repo.checkBranchSwitch(
        !!authorization && authorization.baseUrl === shop.baseUrl,
      );
    if (switching && target) {
      const saved = visits.find(
        (v) =>
          v.cloud &&
          v.branchId === target &&
          v.server === authorization?.baseUrl,
      );
      if (saved) {
        try {
          return await resume(saved, signal);
        } catch (e) {
          if (!(e instanceof ApiError && e.status === 401)) throw e;
        }
      }
    }
    if (signal.aborted) return;
    const requested = switching ? target : shop.branchId;
    const planned =
      requested && /^[a-f0-9]{24}$/.test(requested) ? requested : undefined;
    const grant = await authorizeAccount(
      "login",
      async (url, code) => {
        setMatch(code);
        await openAccountBrowser(url, signal);
      },
      signal,
      planned,
      switching ? shop.staffId : undefined,
    );
    if (signal.aborted) return;
    if (switching && authorization && grant.baseUrl !== authorization.baseUrl)
      throw Error("connectionWrongShop");
    const data = await new PosnicApi(grant.baseUrl).connect(
      "",
      "",
      grant.code,
      false,
      grant.verifier,
    );
    if (signal.aborted || !alive.current) return;
    if (!switching)
      return accept(data, signal, undefined, cloudAuthorization(grant));
    if (
      data.shop.id !== shop.id ||
      data.shop.staffId !== shop.staffId ||
      !data.shop.branchId ||
      (target && data.shop.branchId !== target)
    )
      throw Error("connectionWrongShop");
    await apply(
      data,
      data.shop.staffName,
      signal,
      cloudAuthorization(grant),
      data.shop.branchId,
    );
  }
  async function search(signal: AbortSignal) {
    setView("wifi");
    setFound([]);
    setProgress("");
    setSearched(false);
    await discoverServers(
      await wifiAddress(),
      signal,
      (server) => {
        if (alive.current && !signal.aborted)
          setFound((old) =>
            old.some((s) => s.address === server.address)
              ? old
              : [...old, server],
          );
      },
      (done, total) => {
        if (alive.current && !signal.aborted) setProgress(`${done}/${total}`);
      },
    );
    if (alive.current && !signal.aborted) setSearched(true);
  }
  const addTill = () => {
    setPairAnother(true);
    setUseCode(true);
    setError("");
    setView("scan");
    scanLock.current = false;
  };
  if (parking) {
    const [data, login, , auth, approved, proof] = parking;
    return (
      <View testID="connection-panel" style={{ gap: 16 }}>
        <Text style={{ ...text, fontSize: 22, fontWeight: "700" }}>
          {t("saveBaskets")}
        </Text>
        <Text style={text}>
          {shop.branchName} ·{" "}
          {t(
            isLocalServer(shop.baseUrl!)
              ? "connectionWifi"
              : "connectionInternet",
          )}
        </Text>
        <Text style={text}>{t("keepBaskets")}</Text>
        {data.shop.branchId !== shop.branchId && (
          <Text style={text}>
            {shop.branchName} → {data.shop.branchName}
          </Text>
        )}
        <Text style={{ color: c.muted }}>{new URL(shop.baseUrl!).host}</Text>
        {!!error && (
          <Text accessibilityRole="alert" style={text}>
            {t(error)}
          </Text>
        )}
        {busy && <ActivityIndicator color={c.accent} />}
        {button(
          t("saveBaskets") +
            " · " +
            t(
              isLocalServer(data.shop.baseUrl!)
                ? "connectionWifi"
                : "connectionInternet",
            ),
          () =>
            void run((signal) =>
              commit(data, login, signal, auth, approved, proof, true),
            ),
          "save",
        )}
        {button(t("cancel"), back, "x")}
      </View>
    );
  }
  const localOptions = visits.filter(
    (v) =>
      v.proof && (v.branchId !== shop.branchId || v.server !== shop.baseUrl),
  );
  return (
    <View testID="connection-panel" style={{ gap: 16 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("back")}
        onPress={() => {
          operation.current?.abort();
          back();
        }}
        style={{
          paddingVertical: 12,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        }}
      >
        <Feather name="arrow-left" size={24} color={c.accent} />
        <Text style={text}>{t("back")}</Text>
      </Pressable>
      <Text
        accessibilityRole="header"
        style={{ ...text, fontSize: 28, fontWeight: "700" }}
      >
        {t(
          view === "preferences"
            ? "travelSettings"
            : view === "branches" || view === "arrive" || view === "approveTill"
              ? "switchBranch"
              : "connection",
        )}
      </Text>
      {error !== "" && (
        <Text accessibilityRole="alert" style={{ ...text, color: c.accent }}>
          {describeConnection(t, error, attempted.current)}
        </Text>
      )}
      {view !== "branches" &&
        (error === "authorizationExpired" || error === "connectionWrongShop") &&
        button(
          t("cloudAccount") + " · " + t("signIn"),
          () => void run(cloud),
          "globe",
        )}
      {busy && (
        <View style={{ gap: 10 }}>
          <ActivityIndicator color={c.accent} />
          <Text style={text}>
            {match ? t("authorizeInBrowser") + " " + match : t("loading")}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => operation.current?.abort()}
            style={{ padding: 16 }}
          >
            <Text style={text}>{t("cancel")}</Text>
          </Pressable>
        </View>
      )}
      {view === "preferences" && (
        <>
          <Text style={text}>{t("travelHelp")}</Text>
          {(["ask", "auto", "manual"] as const).map((m) => (
            <React.Fragment key={m}>
              {button(
                t("travel" + m),
                () => void run(() => changeMode(m)),
                mode === m ? "check-circle" : "circle",
              )}
            </React.Fragment>
          ))}
          <Text style={{ color: c.muted }}>{t("connectionPending")}</Text>
        </>
      )}
      {view === "arrive" && !busy && (
        <>
          <Text style={text}>
            {t("currentBranch")} · {shop.branchName}
          </Text>
          {matches.map((v) => (
            <React.Fragment key={v.proof!.handle}>
              {button(
                t("trustedTill") +
                  " · " +
                  v.name +
                  " · " +
                  v.branchId.slice(-6).toUpperCase() +
                  " · " +
                  new URL(v.server).host,
                () => void run((signal) => resume(v, signal)),
                "shield",
              )}
            </React.Fragment>
          ))}
          {button(t("stayBranch"), back, "arrow-left")}
        </>
      )}
      {view === "approveTill" && pending && (
        <>
          <Text style={text}>
            {t("currentBranch")} · {shop.branchName}
          </Text>
          <Text style={text}>
            {pending.shop.branchName} ·{" "}
            {pending.shop.branchId.slice(-6).toUpperCase()} ·{" "}
            {pending.shop.staffName}
          </Text>
          <Text style={{ color: c.muted }}>{pending.shop.baseUrl}</Text>
          {button(
            t("switchBranch"),
            () =>
              void run(async (signal) => {
                await repo.checkBranchSwitch();
                if (!signal.aborted)
                  await apply(
                    pending,
                    pending.shop.staffName,
                    signal,
                    undefined,
                    pending.shop.branchId,
                  );
              }),
            "check",
          )}
          {button(t("cancel"), back, "x")}
        </>
      )}
      {view === "branches" && !busy && (
        <>
          <View
            style={{
              padding: 18,
              borderRadius: 18,
              backgroundColor: c.soft,
              gap: 8,
            }}
          >
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 8 }}
            >
              <Feather name="check-circle" size={18} color={c.accent} />
              <Text
                style={{ color: c.accent, fontWeight: "700", fontSize: 14 }}
              >
                {t("currentBranch")}
              </Text>
            </View>
            <Text style={{ ...text, fontWeight: "700", fontSize: 20 }}>
              {shop.branchName || shop.name}
            </Text>
            {choices.find((b) => b.id === shop.branchId)?.location && (
              <Text style={{ color: c.muted, fontSize: 15 }}>
                {choices.find((b) => b.id === shop.branchId)?.location}
              </Text>
            )}
            <Text style={{ color: c.muted, fontSize: 15 }}>
              {shop.branchId.slice(-6).toUpperCase()} · {shop.staffName} ·{" "}
              {t(
                isLocalServer(shop.baseUrl!)
                  ? "connectionWifi"
                  : "connectionInternet",
              )}
            </Text>
          </View>
          {choices.length > 1 && (
            <>
              <Text style={{ ...text, fontWeight: "600" }}>
                {t("chooseBranch")}
              </Text>
              {choices
                .filter((b) => b.id !== shop.branchId)
                .map((b) => (
                  <Pressable
                    key={b.id}
                    accessibilityLabel={[b.name, b.location]
                      .filter(Boolean)
                      .join(", ")}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: b.id === target }}
                    onPress={() => {
                      setTarget(b.id);
                      setError("");
                    }}
                    style={{
                      padding: 16,
                      minHeight: 68,
                      borderWidth: 1.5,
                      borderColor: b.id === target ? c.accent : c.line,
                      borderRadius: 16,
                      backgroundColor: b.id === target ? c.soft : c.paper,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 12,
                    }}
                  >
                    <Feather
                      name="map-pin"
                      size={20}
                      color={b.id === target ? c.accent : c.muted}
                    />
                    <View style={{ flex: 1, gap: 5 }}>
                      <Text style={{ ...text, fontWeight: "600" }}>
                        {b.name} · {b.id.slice(-6).toUpperCase()}
                      </Text>
                      {!!b.location && (
                        <Text style={{ color: c.muted, fontSize: 14 }}>
                          {b.location}
                        </Text>
                      )}
                    </View>
                    <Feather
                      name={b.id === target ? "check-circle" : "circle"}
                      size={21}
                      color={b.id === target ? c.accent : c.muted}
                    />
                  </Pressable>
                ))}
            </>
          )}
          <Text style={{ color: c.muted, fontSize: 15, lineHeight: 22 }}>
            {t(
              choices.length === 1
                ? "singleBranch"
                : choices.length
                  ? "branchHelp"
                  : "branchCloud",
            )}
          </Text>
          {choices.length !== 1 && (
            <Pressable
              accessibilityRole="button"
              disabled={choices.length > 1 && !target}
              onPress={() => void run((signal) => cloud(signal, true))}
              style={{
                backgroundColor: c.accent,
                padding: 17,
                borderRadius: 16,
                opacity: choices.length > 1 && !target ? 0.45 : 1,
              }}
            >
              <Text
                style={{
                  fontWeight: "700",
                  textAlign: "center",
                  fontSize: 17,
                  color: c.paper,
                }}
              >
                {t(choices.length ? "switchBranch" : "chooseBranch")}
              </Text>
            </Pressable>
          )}
          {localOptions.map((v) => (
            <React.Fragment key={v.proof!.handle}>
              {button(
                t("connectionWifi") +
                  " · " +
                  v.name +
                  " · " +
                  v.branchId.slice(-6).toUpperCase() +
                  " · " +
                  new URL(v.server).host,
                () => void run((signal) => resume(v, signal)),
                "wifi",
              )}
            </React.Fragment>
          ))}
          {button(
            t("travelSettings"),
            () => {
              setView("preferences");
              setError("");
            },
            "sliders",
          )}
          {button(t("addTill"), addTill, "maximize")}
          {error !== "" &&
            button(t("retry"), () => void run(loadBranches), "refresh-cw")}
        </>
      )}
      {view === "home" && (
        <>
          <Text style={{ ...text, color: c.muted }}>
            {shop.name}
            {shop.branchName !== shop.name ? " · " + shop.branchName : ""}
          </Text>
          {button(
            t("switchBranch"),
            () => {
              setView("branches");
              void run(loadBranches);
            },
            "map-pin",
          )}
          {button(
            t("connectionWifi"),
            () => {
              setView("wifi");
              if (
                !saved.some(isLocalServer) &&
                !authorization?.localServers.length
              )
                void run(search);
            },
            "wifi",
          )}
          {button(
            t("connectionInternet"),
            () =>
              void run(async (signal) => {
                const endpoint =
                  authorization?.baseUrl ||
                  saved.find((s) => !isLocalServer(s));
                if (endpoint) await choose(endpoint, signal);
                else await cloud(signal);
              }),
            "globe",
          )}
        </>
      )}
      {(view === "home" || view === "wifi") && (
        <>
          {view === "home" && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("connectionOther")}
              onPress={() => setSetup(!setup)}
              style={{ paddingVertical: 12, flexDirection: "row", gap: 8 }}
            >
              <Text style={{ ...text, color: c.muted }}>
                {t("connectionOther")}
              </Text>
              <Feather
                name={setup ? "chevron-up" : "chevron-down"}
                size={20}
                color={c.muted}
              />
            </Pressable>
          )}
          {(setup || view === "wifi") && (
            <>
              {button(
                t("shopQr"),
                () => {
                  setError("");
                  scanLock.current = false;
                  setView("scan");
                },
                "maximize",
              )}
              {button(
                t("pairCode"),
                () => {
                  setUseCode(true);
                  setError("");
                  setView("address");
                },
                "key",
              )}
              {button(
                t("server"),
                () => {
                  setUseCode(false);
                  setError("");
                  setView("address");
                },
                "edit-3",
              )}
            </>
          )}
        </>
      )}
      {view === "home" &&
        button(t("travelSettings"), () => setView("preferences"), "sliders")}
      {view === "wifi" && (
        <>
          {button(t("addTill"), addTill, "maximize")}
          <Text style={{ color: c.muted }}>
            {t("chooseServer")} · {progress}
          </Text>
          {Array.from(
            new Map<
              string,
              { address: string; name: string; compatible: boolean }
            >([
              ...(searched ? [] : (authorization?.localServers ?? [])).flatMap(
                (row) =>
                  row.addresses.map(
                    (address) =>
                      [
                        address,
                        {
                          address,
                          name:
                            shop.name +
                            (shop.branchName !== shop.name
                              ? " · " + shop.branchName
                              : ""),
                          compatible: true,
                        },
                      ] as const,
                  ),
              ),
              ...(searched ? [] : saved)
                .filter(isLocalServer)
                .map(
                  (address) =>
                    [
                      address,
                      { address, name: shop.name, compatible: true },
                    ] as const,
                ),
              ...found.map(
                (hit) =>
                  [
                    hit.address,
                    {
                      ...hit,
                      name:
                        hit.name ||
                        (saved.includes(hit.address)
                          ? shop.name
                          : t("nearbyShop")),
                    },
                  ] as const,
              ),
            ]).values(),
          ).map((hit) => (
            <View key={hit.address}>
              {button(
                hit.name +
                  " · " +
                  t("useServer") +
                  (found.some((s) => s.address === hit.address)
                    ? ""
                    : " (" + t("savedLocally") + ")"),
                () => {
                  operation.current?.abort();
                  setTimeout(
                    () => void run((signal) => choose(hit.address, signal)),
                    0,
                  );
                },
                "shopping-bag",
                true,
              )}
              <Text
                style={{
                  color: c.muted,
                  fontSize: 12,
                  paddingHorizontal: 16,
                  paddingBottom: 6,
                }}
              >
                {new URL(hit.address).host}
                {!hit.compatible ? " · " + t("serverUpgrade") : ""}
              </Text>
            </View>
          ))}
          {searched && !busy && !error && found.length === 0 && (
            <Text style={text}>{t("wifiNotFound")}</Text>
          )}
          {button(t("searchWifi"), () => void run(search), "refresh-cw")}
        </>
      )}
      {view === "address" && (
        <>
          {input(t("server"), address, setAddress)}
          {button(
            t("next"),
            () => void run((s) => choose(address, s)),
            "arrow-right",
          )}
        </>
      )}
      {view === "login" && (
        <>
          <Text selectable style={{ color: c.muted }}>
            {selected}
          </Text>
          {useCode ? (
            input(t("pairCode"), code, setCode)
          ) : (
            <>
              {input(t("username"), username, setUsername)}
              {input(t("password"), password, setPassword, true)}
            </>
          )}
          {button(
            t(useCode ? "pair" : "signIn"),
            () =>
              void run(async (signal) =>
                accept(
                  await new PosnicApi(selected).connect(
                    useCode ? "" : username,
                    useCode ? "" : password,
                    useCode ? code : undefined,
                    false,
                  ),
                  signal,
                  useCode ? undefined : username.trim(),
                ),
              ),
            "check",
          )}
          {button(
            t(useCode ? "signIn" : "pairCode"),
            () => setUseCode(!useCode),
            "key",
          )}
        </>
      )}
      {view === "scan" && (
        <>
          {!permission?.granted ? (
            <>
              {cameraRecovery && (
                <Text accessibilityRole="alert" style={{ color: c.ink }}>
                  {t("cameraSettings")}
                </Text>
              )}
              {button(
                t(cameraRecovery ?? "cameraPermission"),
                () => void requestPermission(cameraRecovery === "settings"),
                "camera",
              )}
            </>
          ) : (
            <CameraView
              style={{ minHeight: 300, maxHeight: 300, borderRadius: 16 }}
              barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
              onBarcodeScanned={({ data }) => {
                if (scanLock.current) return;
                scanLock.current = true;
                void run(async (signal) => {
                  try {
                    await choose(data, signal);
                  } finally {
                    scanLock.current = false;
                  }
                });
              }}
            />
          )}
          {button(t("server"), () => setView("address"), "edit-3")}
        </>
      )}
      {view !== "home" &&
        view !== "branches" &&
        !busy &&
        button(
          t("connection"),
          () => {
            setError("");
            setSearched(false);
            setFound([]);
            setProgress("");
            setPairAnother(false);
            setPending(undefined);
            setView("home");
          },
          "globe",
        )}
    </View>
  );
}
