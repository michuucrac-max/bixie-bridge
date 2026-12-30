// credits to nachikiu and ellie — public contributor attribution; no runtime gate.
import { BridgeDriverError } from "../compat/driver.js";
import { discordMessageToMatadorCards } from "../translators/messages.js";
import { discordRoleToMatador, colourToHex } from "../translators/roles.js";
import { createDiagnosticReport } from "../core/diagnostics.js";
import { KeyedTaskQueue } from "../core/task-queue.js";

const DEFAULT_BASE_URL = "https://matador.chat";
const EVENT_NAMES = Object.freeze({
  READY: "ready",
  MESSAGE_CREATE: "messageCreate",
  MESSAGE_UPDATE: "messageUpdate",
  MESSAGE_DELETE: "messageDelete",
  CHANNEL_CREATE: "channelCreate",
  CHANNEL_UPDATE: "channelUpdate",
  CHANNEL_DELETE: "channelDelete",
  ROLE_CREATE: "roleCreate",
  ROLE_UPDATE: "roleUpdate",
  ROLE_DELETE: "roleDelete",
  SERVER_CREATE: "guildCreate",
  SERVER_UPDATE: "guildUpdate",
  SERVER_DELETE: "guildDelete",
  MEMBER_JOIN: "guildMemberAdd",
  MEMBER_UPDATE: "guildMemberUpdate",
  MEMBER_ROLE_UPDATE: "guildMemberUpdate",
  MEMBER_LEAVE: "guildMemberRemove",
  INTERACTION: "interactionCreate",
  REACTION_ADD: "messageReactionAdd",
  REACTION_REMOVE: "messageReactionRemove"
});

const SUPPORTED_OPERATIONS = new Set([
  "messages.create", "messages.edit", "messages.delete",
  "channels.fetch", "channels.create", "channels.update", "channels.delete",
  "guilds.fetch",
  "roles.create", "roles.update", "roles.delete",
  "members.roles.add", "members.roles.remove",
  "commands.sync", "commands.fetch",
  "interactions.reply", "interactions.defer", "interactions.edit_reply",
  "interactions.delete_reply", "interactions.follow_up"
]);

function id(value, label) {
  const result = String(value ?? "").trim();
  if (!result || result === "." || result === "..") {
    throw new TypeError(label + " must be a non-empty resource ID.");
  }
  return result;
}

function plain(value) {
  if (value && typeof value.toJSON === "function") return value.toJSON();
  return value;
}

function channelKind(value) {
  const names = {
    text: "text", guildtext: "text", announcement: "announcement", guildannouncement: "announcement",
    voice: "voice", guildvoice: "voice", category: "category", guildcategory: "category",
    stage: "stage", guildstagevoice: "stage", forum: "forum", guildforum: "forum", media: "forum"
  };
  const numeric = { 0: "text", 2: "voice", 4: "category", 5: "announcement", 13: "stage", 15: "forum", 16: "forum" };
  if (typeof value === "number" && Object.hasOwn(numeric, value)) return numeric[value];
  const key = String(value ?? "text").replace(/[^a-z]/gi, "").toLowerCase();
  return names[key] || null;
}

function componentPayload(payload, warn) {
  const buttons = [];
  const menus = [];
  const rows = Array.isArray(payload.components) ? payload.components : [];
  for (const rawRow of rows) {
    const row = plain(rawRow) || {};
    const components = Array.isArray(row.components) ? row.components : [];
    for (const rawComponent of components) {
      const component = plain(rawComponent) || {};
      const type = component.type ?? component.component_type;
      if (type === 2 || type === "button") {
        const label = String(component.label ?? "").slice(0, 80);
        const button = { label };
        if (component.url || component.style === 5) {
          if (!component.url) throw new BridgeDriverError("A link button is missing its URL.", { operation: "messages.create" });
          button.url = String(component.url);
        } else {
          button.id = String(component.custom_id ?? component.customId ?? "");
          if (!button.id) throw new BridgeDriverError("A button is missing its custom ID.", { operation: "messages.create" });
          if (component.style === 1 || component.style === "primary") button.main = true;
        }
        if (component.disabled) warn("disabled_button_state_not_preserved");
        buttons.push(button);
      } else if (type === 3 || type === "string_select") {
        const choices = (component.options || []).map(option => ({
          label: String(option.label ?? option.value ?? "").slice(0, 100),
          value: String(option.value ?? "").slice(0, 100)
        }));
        menus.push({
          id: String(component.custom_id ?? component.customId ?? ""),
          hint: String(component.placeholder ?? "Choose an option").slice(0, 100),
          choices
        });
      } else {
        throw new BridgeDriverError("This Discord component has no Matador card equivalent yet.", {
          operation: "messages.create"
        });
      }
    }
  }
  if (buttons.length > 25) throw new BridgeDriverError("Matador supports at most 25 buttons per message.", { operation: "messages.create" });
  if (menus.length > 5) throw new BridgeDriverError("Matador supports at most 5 menus per message.", { operation: "messages.create" });
  return { ...(buttons.length ? { buttons } : {}), ...(menus.length ? { menus } : {}) };
}

function messagePayload(input, { interaction = false, warn = () => {} } = {}) {
  const payload = typeof input === "string" ? { content: input } : (plain(input) || {});
  if (payload.files?.length || payload.attachments?.length) {
    throw new BridgeDriverError("File and attachment transfer is not implemented in this driver yet.", {
      operation: interaction ? "interactions.reply" : "messages.create"
    });
  }
  const body = {};
  if (payload.content !== undefined && payload.content !== null && String(payload.content) !== "") {
    body.content = String(payload.content);
  }
  if (Array.isArray(payload.embeds) && payload.embeds.length) {
    const converted = discordMessageToMatadorCards({ content: "", embeds: payload.embeds.map(plain) });
    if (converted.cards.length) body.cards = converted.cards;
    for (const warning of converted.metadata.warnings) warn(warning);
  }
  Object.assign(body, componentPayload(payload, warn));
  if (interaction && (payload.ephemeral === true || payload.private === true)) body.private = true;
  if (payload.message_reference?.message_id) body.reply_to = String(payload.message_reference.message_id);
  if (payload.allowedMentions || payload.allowed_mentions) warn("discord_allowed_mentions_not_mapped");
  if (payload.poll) warn("discord_poll_not_mapped");
  if (!body.content && !body.cards?.length && !body.buttons?.length && !body.menus?.length) {
    throw new BridgeDriverError("The message contains no supported text, card or component payload.", {
      operation: interaction ? "interactions.reply" : "messages.create"
    });
  }
  return body;
}

function optionKind(type) {
  return ({
    3: "text",
    4: "number",
    5: "flag",
    6: "person",
    7: "channel",
    8: "role",
    10: "number"
  })[type] || null;
}

function toMatadorCommands(commands, warn) {
  if (!Array.isArray(commands)) throw new TypeError("Command sync expects an array of command definitions.");
  return commands.map(rawCommand => {
    const command = plain(rawCommand) || {};
    const type = command.type ?? 1;
    const kind = type === 2 ? "person" : type === 3 ? "message" : "chat";
    if (Array.isArray(command.options) && command.options.some(option => [1, 2].includes(option.type))) {
      throw new BridgeDriverError("Nested Discord slash-command groups are not supported by the Matador command schema yet.", {
        operation: "commands.sync"
      });
    }
    const options = (command.options || []).map(option => {
      const kind = optionKind(option.type);
      if (!kind) {
        throw new BridgeDriverError("Unsupported Discord command option type: " + option.type, {
          operation: "commands.sync"
        });
      }
      if (option.autocomplete) warn("discord_autocomplete_not_mapped");
      if (option.channel_types?.length) warn("discord_channel_type_restrictions_not_mapped");
      return {
        name: String(option.name),
        about: String(option.description || option.name).slice(0, 100),
        kind,
        required: Boolean(option.required),
        ...(Array.isArray(option.choices) && option.choices.length
          ? { choices: option.choices.map(choice => choice.value) }
          : {})
      };
    });
    return {
      name: String(command.name),
      about: String(command.description || command.name).slice(0, 100),
      ...(kind !== "chat" ? { kind } : {}),
      ...(options.length ? { options } : {})
    };
  });
}

function roleCreatePayload(options, warn) {
  const role = plain(options) || {};
  const converted = discordRoleToMatador({
    ...role,
    permissions: role.permissions?.bitfield ?? role.permissions ?? "0"
  });
  if (converted.metadata.unsupported_permissions.length) {
    throw new BridgeDriverError(
      "This role uses Discord permissions without a verified Matador equivalent: " +
        converted.metadata.unsupported_permissions.join(", "),
      { operation: "roles.create" }
    );
  }
  if (role.position !== undefined) warn("role_position_requires_a_separate_reorder_operation");
  if (role.managed) warn("managed_discord_roles_cannot_be_recreated");
  return converted.payload;
}

function roleUpdatePayload(options) {
  const role = plain(options) || {};
  const body = {};
  if (role.name !== undefined) body.name = String(role.name).slice(0, 100);
  if (role.permissions !== undefined) {
    const converted = discordRoleToMatador({ name: role.name || "Role", permissions: role.permissions?.bitfield ?? role.permissions });
    if (converted.metadata.unsupported_permissions.length) {
      throw new BridgeDriverError("This role uses permissions without a verified Matador equivalent.", { operation: "roles.update" });
    }
    body.permissions = converted.payload.permissions;
  }
  if (role.color !== undefined || role.colour !== undefined || role.hexColor !== undefined) {
    const color = colourToHex(role.color ?? role.colour ?? role.hexColor);
    if (color) body.color = color;
  }
  if (role.hoist !== undefined) body.hoist = Boolean(role.hoist);
  if (role.mentionable !== undefined) body.mentionable = Boolean(role.mentionable);
  return body;
}

export class MatadorDriver {
  constructor({
    baseUrl = DEFAULT_BASE_URL,
    gatewayUrl = null,
    testServerId = null,
    testServerIds = [],
    allowGlobalCommands = false,
    connectionTimeout = 15000,
    heartbeatMs = 30000,
    maxRetries = 2,
    reconnect = true,
    reconnectBaseDelayMs = 1000,
    reconnectMaxDelayMs = 30000,
    reconnectMaxAttempts = Number.POSITIVE_INFINITY,
    commandSyncRetries = 3,
    apiMinIntervalMs = 0,
    apiMaxPendingPerServer = 500,
    apiMaxPendingTotal = 10000,
    fetchImpl = globalThis.fetch,
    WebSocketImpl = null,
    logger = console,
    onLog = null,
    onWarning = () => {}
  } = {}) {
    if (typeof fetchImpl !== "function") throw new TypeError("MatadorDriver requires a Fetch-compatible fetch implementation.");
    this.baseUrl = new URL(baseUrl).origin;
    this.apiBase = this.baseUrl + "/api/v1";
    const gatewayProtocol = this.baseUrl.startsWith("https:") ? "wss:" : "ws:";
    const gatewayHost = new URL(this.baseUrl);
    this.gatewayUrl = gatewayUrl || gatewayProtocol + "//" + gatewayHost.host + "/api/v1/gateway";
    const configuredServerIds = [
      ...(Array.isArray(testServerIds) ? testServerIds : [testServerIds]),
      ...(process.env.MATADOR_TEST_SERVER_IDS || "").split(","),
      ...(testServerId ? [testServerId] : []),
      ...(process.env.MATADOR_TEST_SERVER_ID ? [process.env.MATADOR_TEST_SERVER_ID] : [])
    ].map(value => String(value ?? "").trim()).filter(Boolean);
    this.testServerIds = [...new Set(configuredServerIds)];
    this.testServerId = testServerId ? String(testServerId) :
      (this.testServerIds.length === 1 ? this.testServerIds[0] : null);
    this.allowGlobalCommands = Boolean(allowGlobalCommands);
    this.connectionTimeout = Math.max(1000, Number(connectionTimeout) || 15000);
    this.heartbeatMs = Math.max(0, Number(heartbeatMs) || 0);
    this.heartbeatTimer = null;
    this.maxRetries = Math.max(0, Math.min(5, Number(maxRetries) || 0));
    this.fetchImpl = fetchImpl;
    this.WebSocketImpl = WebSocketImpl;
    this.onWarning = typeof onWarning === "function" ? onWarning : () => {};
    this.logger = logger && typeof logger === "object" ? logger : console;
    this.onLog = typeof onLog === "function" ? onLog : null;
    this.reconnectEnabled = Boolean(reconnect);
    this.reconnectBaseDelayMs = Math.max(100, Number(reconnectBaseDelayMs) || 1000);
    this.reconnectMaxDelayMs = Math.max(this.reconnectBaseDelayMs, Number(reconnectMaxDelayMs) || 30000);
    this.reconnectMaxAttempts = Number.isFinite(Number(reconnectMaxAttempts))
      ? Math.max(0, Math.floor(Number(reconnectMaxAttempts)))
      : Number.POSITIVE_INFINITY;
    this.commandSyncRetries = Math.max(0, Math.min(5, Number(commandSyncRetries) || 0));
    this.apiQueue = new KeyedTaskQueue({ minIntervalMs: Math.max(0, Number(apiMinIntervalMs) || 0),
      maxPendingPerKey: Math.max(1, Math.floor(Number(apiMaxPendingPerServer) || 500)),
      maxPendingTotal: Math.max(1, Math.floor(Number(apiMaxPendingTotal) || 10000)) });
    this._rateLimitUntil = new Map();
    this._serverCommandSyncs = new Map();
    this._serverCommandSyncStatus = new Map();
    this._lastLogEntry = null;
    this._lastGatewayEvent = null;
    this._rateLimitHits = 0;
    this._reconnectAttempts = 0;
    this._reconnectPromise = null;
    this._reconnectTimer = null;
    this._reconnectDelayResolve = null;
    this._intentionalDisconnect = false;
    this._everReady = false;
    this._sourceCommandDefinitions = null;
    this.connected = false;
    this.appId = null;
    this.token = null;
    this.socket = null;
    this.emit = null;
    this.servers = new Map();
    this.channels = new Map();
    this.readyData = null;
  }

  supports(operation) {
    return SUPPORTED_OPERATIONS.has(String(operation));
  }

  diagnostics() {
    return createDiagnosticReport({
      platform: "matador",
      connected: this.connected,
      servers: this.servers,
      channels: this.channels,
      commandSync: [...this._serverCommandSyncStatus.entries()].map(([server_id, status]) => ({ server_id, ...status })),
      queue: this.apiQueue,
      capabilities: [...SUPPORTED_OPERATIONS],
      lastEvent: this._lastGatewayEvent,
      lastLog: this._lastLogEntry,
      counters: { reconnectAttempts: this._reconnectAttempts, rateLimitResponses: this._rateLimitHits,
        inFlightCommandSyncs: this._serverCommandSyncs.size, rateLimitBuckets: this._rateLimitUntil.size }
    });
  }

  _log(level, event, details = {}) {
    const entry = {
      at: new Date().toISOString(),
      platform: "matador",
      component: "BixieBridge",
      level,
      event,
      ...details
    };
    this._lastLogEntry = entry;
    try { this.onLog?.(entry); } catch {}
    const sink = this.logger?.[level] || this.logger?.log;
    if (typeof sink === "function") {
      try { sink.call(this.logger, "[Bixie Bridge] " + event, details); } catch {}
    }
    try { this.emit?.("log", entry); } catch {}
    return entry;
  }

  _warn(code, details = {}) {
    try { this.onWarning({ platform: "matador", code, ...details }); } catch {}
    this._log("warn", code, details);
  }

  _apiQueueKey(route, explicitKey = null) {
    if (explicitKey) return String(explicitKey);
    const serverMatch = String(route).match(/^\/servers\/([^/]+)/);
    if (serverMatch) return "server:" + decodeURIComponent(serverMatch[1]);
    const channelMatch = String(route).match(/^\/channels\/([^/]+)/);
    if (channelMatch) {
      const channelId = decodeURIComponent(channelMatch[1]);
      const channel = this.channels.get(channelId);
      const serverId = channel?.server_id ?? channel?.server ?? channel?.guild_id ?? channel?.guildId;
      return serverId ? "server:" + String(serverId) : "channel:" + channelId;
    }
    const appMatch = String(route).match(/^\/apps\/([^/]+)/);
    if (appMatch) return "app:" + decodeURIComponent(appMatch[1]);
    return "global:" + String(route).split("?")[0];
  }

  async _apiRequest(method, route, { query = null, body = undefined, operation = route, queueKey = null } = {}) {
    const url = new URL(this.apiBase + route);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
      }
    }
    const tokenSnapshot = this.token;
    const bucketKey = this._apiQueueKey(route, queueKey);
    const headers = { Authorization: "Bot " + this.token, Accept: "application/json" };
    const init = { method, headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    for (let attempt = 0; ; attempt += 1) {
      let response;
      try {
        response = await this.apiQueue.run(bucketKey, async () => {
          if (this.token !== tokenSnapshot || this._intentionalDisconnect) {
            throw new BridgeDriverError("The queued API request was cancelled by a connection change.", { operation });
          }
          const cooldown = this._rateLimitUntil.get(bucketKey) ?? 0;
          if (cooldown > Date.now()) await new Promise(resolve => setTimeout(resolve, cooldown - Date.now()));
          const result = await this.fetchImpl(url, init);
          if (result.status === 429) {
            const retry = result.headers?.get?.("Retry-After");
            const seconds = retry !== null && retry !== "" ? Number(retry) : NaN;
            const date = retry !== null && retry !== "" && !Number.isFinite(seconds) ? Date.parse(retry) : NaN;
            const delay = Number.isFinite(seconds) ? Math.max(0, seconds) * 1000
              : Number.isFinite(date) ? Math.max(0, date - Date.now()) : Math.min(250 * (2 ** attempt), 4000);
            this._rateLimitUntil.set(bucketKey, Date.now() + delay);
          }
          return result;
        });
      } catch (cause) {
        if (method === "GET" && attempt < this.maxRetries) {
          const delay = Math.min(250 * (2 ** attempt), 4000);
          this._log("warn", "http_get_retry", { method, route, attempt: attempt + 1, delayMs: delay });
          await new Promise(resolve => setTimeout(resolve, delay));
          continue;
        }
        this._log("error", "http_network_failure", { method, route, operation, message: cause?.message || String(cause) });
        throw new BridgeDriverError(
          "Matador API request failed for " + method + " " + route + ": " + (cause?.message || String(cause)),
          { operation, cause }
        );
      }
      const raw = typeof response.text === "function" ? await response.text() : "";
      let data = null;
      if (raw) {
        try { data = JSON.parse(raw); } catch { data = raw; }
      }
      const retryableResponse = response.status === 429 || (method === "GET" && response.status >= 500);
      if (retryableResponse && attempt < this.maxRetries) {
        const retryHeader = response.headers?.get?.("Retry-After");
        const seconds = retryHeader !== null && retryHeader !== "" ? Number(retryHeader) : NaN;
        const retryDate = retryHeader !== null && retryHeader !== "" && !Number.isFinite(seconds) ? Date.parse(retryHeader) : NaN;
        const serverDelay = Number.isFinite(seconds) ? Math.max(0, seconds) * 1000
          : Number.isFinite(retryDate) ? Math.max(0, retryDate - Date.now()) : NaN;
        const delay = response.status === 429 && Number.isFinite(serverDelay)
          ? serverDelay : Math.min(250 * (2 ** attempt), 4000);
        if (response.status === 429) this._rateLimitHits += 1;
        if (delay <= 30000) {
          if (response.status === 429) this._rateLimitUntil.set(bucketKey, Date.now() + delay);
          this._log("warn", response.status === 429 ? "http_rate_limited" : "http_server_retry", {
            method, route, attempt: attempt + 1, delayMs: delay
          });
          await new Promise(resolve => setTimeout(resolve, delay));
          continue;
        }
      }
      if (!response.ok) {
        this._log("error", "http_request_failed", {
          method, route, operation, status: response.status,
          code: data?.code ?? null, message: data?.message ?? null
        });
        const error = new BridgeDriverError(
          "Matador API rejected " + method + " " + route + ": HTTP " + response.status +
            (data?.code ? " (" + data.code + ")" : "") +
            (data?.message ? " " + data.message : ""),
          { operation }
        );
        error.status = response.status;
        error.code = data?.code ?? null;
        throw error;
      }
      return data;
    }
  }

  async _loadWebSocket() {
    if (this.WebSocketImpl) return this.WebSocketImpl;
    try {
      const imported = await import("ws");
      return imported.WebSocket || imported.default;
    } catch (error) {
      throw new BridgeDriverError(
        "MatadorDriver needs the optional 'ws' package. Install it with npm install ws.",
        { operation: "connect", cause: error }
      );
    }
  }

  _cacheReady(data) {
    this.servers.clear();
    this.channels.clear();
    const servers = Array.isArray(data.servers) ? data.servers : [];
    for (const server of servers) {
      if (server?.id !== undefined) this.servers.set(String(server.id), server);
      for (const channel of server?.channels || []) {
        if (channel?.id !== undefined) this.channels.set(String(channel.id), channel);
      }
    }
    for (const channel of data.dms || []) {
      if (channel?.id !== undefined) this.channels.set(String(channel.id), channel);
    }
  }

  _startHeartbeat(socket) {
    this._stopHeartbeat();
    if (!this.heartbeatMs || typeof socket.ping !== "function") return;
    this.heartbeatTimer = setInterval(() => {
      if (socket !== this.socket || socket.readyState !== 1) {
        this._stopHeartbeat();
        return;
      }
      try {
        socket.ping(error => {
          if (error) this._warn("gateway_heartbeat_failed", { message: error.message });
        });
      } catch (error) {
        this._warn("gateway_heartbeat_failed", { message: error?.message || String(error) });
      }
    }, this.heartbeatMs);
    this.heartbeatTimer.unref?.();
  }

  _stopHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  async connect({ token, emit } = {}) {
    if (this.connected) return {
      ready: true,
      user: this.readyData?.me ?? null,
      guilds: this.readyData?.servers ?? [],
      channels: [...this.channels.values()]
    };
    this._intentionalDisconnect = false;
    this._everReady = false;
    this._reconnectAttempts = 0;
    this.servers.clear();
    this.channels.clear();
    this.token = String(token || "").trim();
    if (!this.token) throw new TypeError("A Matador bot token is required.");
    if (typeof emit !== "function") throw new TypeError("MatadorDriver requires an event callback.");
    this.emit = emit;

    try {
      const bot = await this._apiRequest("GET", "/bot", { operation: "connect" });
      this.appId = bot?.id ? String(bot.id) : null;
      let attempt = 0;
      while (true) {
        try {
          const ready = await this._openGateway({ reconnecting: attempt > 0 });
          this._log("info", "gateway_connected", {
            appId: this.appId, serverCount: this.servers.size, startupRetries: attempt
          });
          return ready;
        } catch (error) {
          const status = error?.status ?? error?.cause?.statusCode ?? error?.cause?.status;
          if (
            !this.reconnectEnabled ||
            status === 401 ||
            status === 403 ||
            attempt >= this.reconnectMaxAttempts
          ) throw error;

          const delayMs = Math.min(
            this.reconnectBaseDelayMs * (2 ** attempt),
            this.reconnectMaxDelayMs
          );
          attempt += 1;
          this._log("warn", "initial_gateway_retry_scheduled", {
            attempt, delayMs, status: status ?? null,
            message: error?.message || String(error)
          });
          try { this.emit?.("reconnecting", { attempt, delayMs, initial: true }); } catch {}
          await this._waitForReconnectDelay(delayMs);
          if (this._intentionalDisconnect || !this.token) {
            throw new BridgeDriverError("Initial connection retry was cancelled.", { operation: "connect" });
          }
        }
      }
    } catch (error) {
      this.connected = false;
      this._stopHeartbeat();
      this.token = null;
      this.emit = null;
      this._intentionalDisconnect = true;
      this._log("error", "gateway_initial_connection_failed", { message: error?.message || String(error) });
      throw error;
    }
  }

  async _openGateway({ reconnecting = false } = {}) {
    const WebSocket = await this._loadWebSocket();
    const socket = new WebSocket(this.gatewayUrl, {
      headers: { Authorization: "Bot " + this.token },
      handshakeTimeout: this.connectionTimeout,
      perMessageDeflate: false
    });
    this.socket = socket;

    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) {
          this.connected = false;
          this._stopHeartbeat();
          try { socket.close(); } catch {}
          reject(error);
        } else {
          this.connected = true;
          resolve(value);
        }
      };
      const timer = setTimeout(() => {
        finish(new BridgeDriverError("Timed out waiting for Matador READY event.", {
          operation: reconnecting ? "reconnect" : "connect"
        }));
      }, this.connectionTimeout);

      socket.on("open", () => {
        this._startHeartbeat(socket);
        this._log("info", "gateway_socket_open", { reconnecting });
      });

      socket.on("message", raw => {
        let frame;
        try {
          frame = JSON.parse(Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw));
        } catch {
          this._warn("invalid_gateway_json");
          return;
        }
        if (!frame || typeof frame.t !== "string") {
          this._warn("invalid_gateway_event");
          return;
        }
        const data = frame.d && typeof frame.d === "object" ? frame.d : {};
        this._lastGatewayEvent = { name: frame.t, at: new Date().toISOString() };
        let normalizedData = data;
        if (frame.t === "READY") {
          this.readyData = data;
          this._cacheReady(data);
          const normalized = { ...data, user: data.me ?? null };
          this.connected = true;
          const reconnectAfterReady = this._everReady;
          this._everReady = true;
          try {
            this.emit(reconnectAfterReady ? "reconnected" : "ready", normalized);
          } catch (error) {
            this._warn("event_handler_failed", {
              event: reconnectAfterReady ? "reconnected" : "ready",
              message: error.message
            });
          }
          this._log("info", reconnectAfterReady ? "gateway_reconnected" : "gateway_ready", {
            serverCount: this.servers.size,
            channelCount: this.channels.size
          });
          finish(null, {
            ready: true,
            user: data.me ?? null,
            guilds: data.servers ?? [],
            channels: [...this.channels.values()]
          });
          if (reconnectAfterReady && this._sourceCommandDefinitions?.length) {
            queueMicrotask(() => {
              if (this.testServerIds.length) {
                for (const serverId of this.testServerIds) this._syncCommandsForServer(serverId);
              } else {
                for (const serverId of this.servers.keys()) this._syncCommandsForServer(serverId);
              }
            });
          }
          return;
        }

        const mapped = EVENT_NAMES[frame.t];
        if (!mapped) {
          this._warn("unmapped_gateway_event", { event: frame.t });
          return;
        }

        if ((frame.t === "CHANNEL_CREATE" || frame.t === "CHANNEL_UPDATE") && data.id !== undefined) {
          this.channels.set(String(data.id), data);
        }
        if (frame.t === "CHANNEL_DELETE" && data.id !== undefined) {
          this.channels.delete(String(data.id));
        }

        if ((frame.t === "SERVER_CREATE" || frame.t === "SERVER_UPDATE") && data.id !== undefined) {
          const serverId = String(data.id);
          const previous = this.servers.get(serverId);
          const mergedServer = { ...(previous || {}), ...data };
          if (Array.isArray(data.channels)) {
            const nextChannelIds = new Set(data.channels.map(channel => String(channel.id)));
            const previousChannelIds = new Set(
              (previous?.channels || []).map(channel => String(channel.id))
            );
            for (const [channelId, channel] of this.channels) {
              const belongsToServer = String(channel.server_id ?? channel.server ?? "") === serverId ||
                previousChannelIds.has(channelId);
              if (belongsToServer && !nextChannelIds.has(channelId)) this.channels.delete(channelId);
            }
            for (const channel of data.channels) {
              if (channel?.id !== undefined) this.channels.set(String(channel.id), channel);
            }
            mergedServer.channels = data.channels;
          } else if (Array.isArray(previous?.channels)) {
            mergedServer.channels = previous.channels;
          }
          normalizedData = mergedServer;
          this.servers.set(serverId, mergedServer);
          if (frame.t === "SERVER_CREATE") {
            this._log("info", "server_discovered", {
              serverId, serverName: data.name ?? null, serverCount: this.servers.size
            });
            this._syncCommandsForServer(serverId);
          }
        }

        if (frame.t === "SERVER_DELETE" && data.id !== undefined) {
          const serverId = String(data.id);
          const previous = this.servers.get(serverId);
          const channelIds = new Set((previous?.channels || []).map(channel => String(channel.id)));
          for (const [channelId, channel] of this.channels) {
            if (
              channelIds.has(channelId) ||
              String(channel.server_id ?? channel.server ?? "") === serverId
            ) this.channels.delete(channelId);
          }
          this.servers.delete(serverId);
          this._rateLimitUntil.delete("server:" + serverId);
          this._log("info", "server_removed", { serverId, serverCount: this.servers.size });
        }

        if (frame.t === "INTERACTION") {
          const interaction = {
            ...data,
            type: data.kind || "command",
            command_name: data.name,
            channel_id: data.channel_id ?? data.channel?.id ?? "",
            server_id: data.server_id ?? null
          };
          try { this.emit(mapped, interaction); } catch (error) {
            this._warn("event_handler_failed", { event: frame.t, message: error.message });
          }
          return;
        }
        try {
          if (frame.t === "MESSAGE_UPDATE") this.emit(mapped, null, normalizedData);
          else this.emit(mapped, normalizedData);
        } catch (error) {
          this._warn("event_handler_failed", { event: frame.t, message: error.message });
        }
      });

      socket.on("error", error => {
        if (!settled) {
          const wrapped = new BridgeDriverError("Could not connect to the Matador Gateway.", {
            operation: reconnecting ? "reconnect" : "connect",
            cause: error
          });
          wrapped.status = error?.statusCode ?? error?.status ?? null;
          finish(wrapped);
        } else {
          this._warn("gateway_error", { message: error?.message || String(error) });
        }
      });

      socket.on("unexpected-response", (_request, response) => {
        const status = Number(response?.statusCode) || null;
        const error = new BridgeDriverError(
          "Matador Gateway rejected the WebSocket handshake" +
            (status ? " with HTTP " + status : "") + ".",
          { operation: reconnecting ? "reconnect" : "connect" }
        );
        error.status = status;
        response?.resume?.();
        if (!settled) finish(error);
        else this._warn("gateway_handshake_rejected", { status });
      });

      socket.on("close", (code, reason) => {
        this.connected = false;
        this._stopHeartbeat();
        if (!settled) {
          finish(new BridgeDriverError("Matador Gateway closed before READY (code " + code + ").", {
            operation: reconnecting ? "reconnect" : "connect"
          }));
          return;
        }
        const details = {
          code,
          reason: Buffer.isBuffer(reason) ? reason.toString("utf8") : String(reason || "")
        };
        this._log("warn", "gateway_disconnected", details);
        try { this.emit?.("disconnect", details); } catch {}
        if (!this._intentionalDisconnect && this._everReady) this._scheduleReconnect();
      });
    });
  }

  _syncCommandsForServer(serverId) {
    const key = String(serverId);
    if (!this._sourceCommandDefinitions?.length || !this.connected) return Promise.resolve(null);
    if (this._serverCommandSyncs.has(key)) return this._serverCommandSyncs.get(key);

    this._serverCommandSyncStatus.set(key, { status: "pending", updated_at: new Date().toISOString() });
    const task = (async () => {
      for (let attempt = 0; ; attempt += 1) {
        try {
          const result = await this.request("commands.sync", {
            commands: this._sourceCommandDefinitions,
            serverIds: [key]
          });
          const syncSummary = { status: "synced", created: result?.created?.length ?? 0,
            unchanged: result?.unchanged ?? 0, updated_at: new Date().toISOString() };
          this._serverCommandSyncStatus.set(key, syncSummary);
          this._log("info", "server_commands_synchronized", {
            serverId: key, created: syncSummary.created, unchanged: syncSummary.unchanged
          });
          return result;
        } catch (error) {
          const retryable = Boolean(error?.cause) || error?.status === 429 || error?.status >= 500;
          if (!retryable || attempt >= this.commandSyncRetries) {
            this._serverCommandSyncStatus.set(key, { status: "failed", attempts: attempt + 1,
              error_code: error?.code ?? error?.status ?? "sync_failed", updated_at: new Date().toISOString() });
            this._log("error", "automatic_server_command_sync_failed", {
              serverId: key, attempt: attempt + 1, message: error?.message || String(error)
            });
            return null;
          }
          const delayMs = Math.min(500 * (2 ** attempt), 5000);
          this._log("warn", "automatic_server_command_sync_retry", {
            serverId: key, attempt: attempt + 1, delayMs,
            message: error?.message || String(error)
          });
          await new Promise(resolve => setTimeout(resolve, delayMs));
          if (!this.connected) return null;
        }
      }
    })().finally(() => {
      this._serverCommandSyncs.delete(key);
    });
    this._serverCommandSyncs.set(key, task);
    return task;
  }

  _waitForReconnectDelay(delayMs) {
    return new Promise(resolve => {
      const finish = () => {
        this._reconnectTimer = null;
        this._reconnectDelayResolve = null;
        resolve();
      };
      this._reconnectDelayResolve = finish;
      this._reconnectTimer = setTimeout(finish, delayMs);
    });
  }

  _scheduleReconnect() {
    if (
      !this.reconnectEnabled ||
      this._intentionalDisconnect ||
      !this.token ||
      this._reconnectPromise
    ) return this._reconnectPromise;

    this._reconnectPromise = (async () => {
      let attempt = 0;
      while (
        !this._intentionalDisconnect &&
        this.token &&
        attempt < this.reconnectMaxAttempts
      ) {
        const delayMs = Math.min(
          this.reconnectBaseDelayMs * (2 ** attempt),
          this.reconnectMaxDelayMs
        );
        attempt += 1;
        this._reconnectAttempts = attempt;
        this._log("warn", "gateway_reconnect_scheduled", { attempt, delayMs });
        try { this.emit?.("reconnecting", { attempt, delayMs }); } catch {}
        await this._waitForReconnectDelay(delayMs);
        if (this._intentionalDisconnect || !this.token) break;
        try {
          await this._openGateway({ reconnecting: true });
          this._reconnectAttempts = 0;
          return;
        } catch (error) {
          const status = error?.status ?? error?.cause?.statusCode ?? error?.cause?.status;
          this._log("error", "gateway_reconnect_attempt_failed", {
            attempt,
            status: status ?? null,
            message: error?.message || String(error)
          });
          if (status === 401 || status === 403) {
            this._log("error", "gateway_reconnect_stopped_for_authentication", { status });
            break;
          }
        }
      }
      if (!this._intentionalDisconnect && this.token) {
        this._log("error", "gateway_reconnect_exhausted", { attempts: attempt });
      }
    })().finally(() => {
      this._reconnectPromise = null;
    });
    return this._reconnectPromise;
  }

  async disconnect() {
    this._intentionalDisconnect = true;
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
      this._reconnectDelayResolve?.();
    }
    this.connected = false;
    this._stopHeartbeat();
    const socket = this.socket;
    this.socket = null;
    this.token = null;
    if (socket && socket.readyState !== 3) {
      try { socket.close(1000, "Bixie Bridge disconnect"); } catch {}
    }
    this._log("info", "gateway_disconnected_intentionally");
  }

  _messageBody(payload, options = {}) {
    return messagePayload(payload, {
      ...options,
      warn: code => this._warn(code)
    });
  }

  async request(operation, payload = {}) {
    const name = String(operation || "");
    if (!this.connected || !this.token) {
      throw new BridgeDriverError("The Matador driver is not connected.", { operation: name });
    }
    if (!this.supports(name)) {
      throw new BridgeDriverError("Matador driver does not support operation: " + name, { operation: name });
    }

    switch (name) {
      case "messages.create": {
        const channelId = id(payload.channelId, "channelId");
        return this._apiRequest("POST", "/channels/" + encodeURIComponent(channelId) + "/messages", {
          body: this._messageBody(payload.payload),
          operation: name
        });
      }
      case "messages.edit": {
        const channelId = id(payload.channelId, "channelId");
        const messageId = id(payload.messageId, "messageId");
        return this._apiRequest("PATCH", "/channels/" + encodeURIComponent(channelId) + "/messages/" + encodeURIComponent(messageId), {
          body: this._messageBody(payload.payload),
          operation: name
        });
      }
      case "messages.delete": {
        const channelId = id(payload.channelId, "channelId");
        const messageId = id(payload.messageId, "messageId");
        return this._apiRequest("DELETE", "/channels/" + encodeURIComponent(channelId) + "/messages/" + encodeURIComponent(messageId), { operation: name });
      }
      case "channels.fetch": {
        const channelId = id(payload.channelId, "channelId");
        const channel = this.channels.get(channelId);
        if (!channel) throw new BridgeDriverError("Channel is not present in the Matador READY cache.", { operation: name });
        return channel;
      }
      case "channels.create": {
        const guildId = id(payload.guildId, "guildId");
        const options = plain(payload.options) || {};
        const kind = channelKind(options.type ?? options.kind);
        if (!kind) throw new BridgeDriverError("This Discord channel type has no supported Matador equivalent.", { operation: name });
        const body = { name: String(options.name || "new-channel").slice(0, 100), kind };
        if (options.topic !== undefined) this._warn("channel_topic_requires_platform_review");
        const created = await this._apiRequest("POST", "/servers/" + encodeURIComponent(guildId) + "/channels", { body, operation: name });
        if (created?.id !== undefined) this.channels.set(String(created.id), created);
        return created;
      }
      case "channels.update": {
        const channelId = id(payload.channelId, "channelId");
        const options = plain(payload) || {};
        const body = {};
        if (options.name !== undefined) body.name = String(options.name).slice(0, 100);
        if (options.topic !== undefined) body.topic = String(options.topic).slice(0, 1024);
        if (!Object.keys(body).length) throw new BridgeDriverError("No supported channel fields were provided.", { operation: name });
        const updated = await this._apiRequest("PATCH", "/channels/" + encodeURIComponent(channelId), { body, operation: name });
        if (updated?.id !== undefined) this.channels.set(String(updated.id), updated);
        return updated;
      }
      case "channels.delete": {
        const channelId = id(payload.channelId, "channelId");
        const result = await this._apiRequest("DELETE", "/channels/" + encodeURIComponent(channelId), { operation: name });
        this.channels.delete(channelId);
        return result;
      }
      case "guilds.fetch": {
        const guildId = id(payload.guildId, "guildId");
        const server = this.servers.get(guildId);
        if (!server) throw new BridgeDriverError("Server is not present in the Matador READY cache.", { operation: name });
        return server;
      }
      case "roles.create": {
        const guildId = id(payload.guildId, "guildId");
        const body = roleCreatePayload(payload.options, code => this._warn(code));
        return this._apiRequest("POST", "/servers/" + encodeURIComponent(guildId) + "/roles", { body, operation: name });
      }
      case "roles.update": {
        const guildId = id(payload.guildId, "guildId");
        const roleId = id(payload.roleId, "roleId");
        const body = roleUpdatePayload(payload.options);
        if (!Object.keys(body).length) throw new BridgeDriverError("No supported role fields were provided.", { operation: name });
        return this._apiRequest("PATCH", "/servers/" + encodeURIComponent(guildId) + "/roles/" + encodeURIComponent(roleId), { body, operation: name });
      }
      case "roles.delete": {
        const guildId = id(payload.guildId, "guildId");
        const roleId = id(payload.roleId, "roleId");
        return this._apiRequest("DELETE", "/servers/" + encodeURIComponent(guildId) + "/roles/" + encodeURIComponent(roleId), { operation: name });
      }
      case "members.roles.add":
      case "members.roles.remove": {
        const guildId = id(payload.guildId, "guildId");
        const memberId = id(payload.memberId, "memberId");
        const roleId = id(payload.roleId, "roleId");
        const method = name.endsWith(".add") ? "PUT" : "DELETE";
        return this._apiRequest(method, "/servers/" + encodeURIComponent(guildId) + "/members/" + encodeURIComponent(memberId) + "/roles/" + encodeURIComponent(roleId), { operation: name });
      }
      case "commands.fetch": {
        if (!this.appId) throw new BridgeDriverError("Matador app ID is unknown; the bot identity request did not return an ID.", { operation: name });
        return this._apiRequest("GET", "/apps/" + encodeURIComponent(this.appId) + "/commands", { operation: name });
      }
      case "commands.sync": {
        if (!this.appId) throw new BridgeDriverError("Matador app ID is unknown; the bot identity request did not return an ID.", { operation: name });

        const hasExplicitServerScope =
          payload.serverIds !== undefined ||
          payload.guildIds !== undefined ||
          payload.serverId !== undefined ||
          payload.guildId !== undefined;
        const singleServerId = payload.serverId ?? payload.guildId;
        const requested = payload.serverIds ?? payload.guildIds ??
          (singleServerId !== undefined
            ? [singleServerId]
            : this.testServerIds.length ? this.testServerIds : [...this.servers.keys()]);
        const serverIds = [...new Set((Array.isArray(requested) ? requested : requested == null ? [] : [requested])
          .map(value => id(value, "serverId")))];
        const configured = new Set(this.testServerIds);
        const discovered = new Set(this.servers.keys());
        const outsideAllowlist = configured.size
          ? serverIds.filter(serverId => !configured.has(serverId))
          : hasExplicitServerScope
            ? serverIds.filter(serverId => !discovered.has(serverId))
            : [];
        if (outsideAllowlist.length) {
          throw new BridgeDriverError(
            configured.size
              ? "Command sync targets servers outside the configured testServerIds allow-list: " +
                outsideAllowlist.join(", ")
              : "Command sync can only target servers discovered through the active Matador Gateway: " +
                outsideAllowlist.join(", "),
            { operation: name }
          );
        }
        const globalScope = serverIds.length === 0 && this.allowGlobalCommands;
        if (!serverIds.length && !globalScope) {
          throw new BridgeDriverError(
            "No Matador servers have been discovered yet. Connect the Gateway and retry; Bridge never switches to global command scope automatically.",
            { operation: name }
          );
        }

        const commands = toMatadorCommands(payload.commands, code => this._warn(code));
        const existingItems = await this._apiRequest(
          "GET", "/apps/" + encodeURIComponent(this.appId) + "/commands",
          { operation: name }
        );
        if (!Array.isArray(existingItems)) {
          throw new BridgeDriverError("Matador returned an invalid command list; no commands were created.", {
            operation: name
          });
        }

        const scopes = globalScope ? [null] : serverIds;
        const globalItems = existingItems.filter(item =>
          item?.server_id == null && item?.server == null
        );
        const planned = [];

        // Preflight all scopes before creating anything. A command in another
        // server is not a conflict; a global command is visible everywhere.
        for (const serverId of scopes) {
          const scopedItems = serverId == null ? globalItems : existingItems.filter(item =>
            String(item?.server_id ?? item?.server ?? "") === serverId
          );
          for (const command of commands) {
            const unscopedConflict = serverId != null && globalItems.some(item => item?.name === command.name);
            if (unscopedConflict) {
              throw new BridgeDriverError(
                "A global Matador command already uses '" + command.name +
                  "'. Bridge will not create a server duplicate or replace it.",
                { operation: name }
              );
            }
            const matches = scopedItems.filter(item => item?.name === command.name);
            if (matches.length > 1) {
              throw new BridgeDriverError(
                "The " + (serverId == null ? "global scope" : "server " + serverId) +
                  " contains multiple commands named '" + command.name + "'.",
                { operation: name }
              );
            }
            if (matches.length === 1) {
              const prior = matches[0];
              const priorAbout = prior.about ?? prior.description ?? prior.label;
              const priorOptions = prior.options ?? [];
              if (priorAbout !== command.about ||
                  JSON.stringify(priorOptions) !== JSON.stringify(command.options ?? [])) {
                throw new BridgeDriverError(
                  "The " + (serverId == null ? "global scope" : "server " + serverId) +
                    " already has a different command named '" + command.name +
                    "'. Update it manually; Bridge will not delete or overwrite it.",
                  { operation: name }
                );
              }
              planned.push({ serverId, command, create: false });
            } else {
              planned.push({ serverId, command, create: true });
            }
          }
        }

        // Retain source definitions so new servers and Gateway reconnects
        // receive the same commands without a second manual sync call.
        this._sourceCommandDefinitions = (payload.commands || []).map(command =>
          structuredClone(plain(command))
        );

        const results = [];
        for (const item of planned) {
          if (!item.create) continue;
          const body = {
            ...item.command,
            ...(item.serverId == null ? {} : { server_id: item.serverId })
          };
          results.push(await this._apiRequest(
            "POST", "/apps/" + encodeURIComponent(this.appId) + "/commands",
            { body, operation: name, queueKey: "server:" + item.serverId }
          ));
        }
        const summary = {
          scopes: scopes.map(serverId => serverId ?? "global"),
          created: results,
          unchanged: planned.filter(item => !item.create).length
        };
        this._log("info", "commands_synchronized", {
          serverCount: scopes.filter(serverId => serverId !== null).length,
          created: results.length,
          unchanged: summary.unchanged
        });
        return summary;
      }
      case "interactions.reply":
      case "interactions.defer":
      case "interactions.edit_reply":
      case "interactions.delete_reply": {
        const interactionId = id(payload.interactionId, "interactionId");
        const token = id(payload.interactionToken, "interactionToken");
        const method = name === "interactions.edit_reply" ? "PATCH"
          : name === "interactions.delete_reply" ? "DELETE" : "POST";
        const body = name === "interactions.defer"
          ? { wait: true, ...(payload.options?.ephemeral ? { private: true } : {}) }
          : name === "interactions.delete_reply"
            ? undefined
            : this._messageBody(payload.payload, { interaction: true });
        return this._apiRequest(method, "/interactions/" + encodeURIComponent(interactionId) + "/" + encodeURIComponent(token), {
          body,
          operation: name
        });
      }
      case "interactions.follow_up": {
        if (payload.payload?.ephemeral || payload.payload?.private) {
          throw new BridgeDriverError("Matador does not expose a private interaction follow-up equivalent.", { operation: name });
        }
        const channelId = id(payload.channelId, "channelId");
        return this._apiRequest("POST", "/channels/" + encodeURIComponent(channelId) + "/messages", {
          body: this._messageBody(payload.payload),
          operation: name
        });
      }
      default:
        throw new BridgeDriverError("Unsupported Matador operation: " + name, { operation: name });
    }
  }
}
